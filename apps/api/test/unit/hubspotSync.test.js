const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

// HubSpot CRM (Feature 9), end to end against a fake HubSpot (fetchImpl) and an
// in-memory Prisma: the company's OWN Private App token (checked, sealed, never
// shown), the connect/disconnect service and its one-CRM-per-tenant rule, the outbound
// lead sync (upsert + note, retries, a rejected token refreshed once, every
// failure audited and never thrown), the inbound status mapping, and the
// dispatcher that routes a lead to Zoho or HubSpot. Nothing reaches the network.

// Instant retries; set before the modules load.
process.env.CRM_SYNC_RETRY_DELAYS_MS = '0,0,0';
process.env.DASHBOARD_URL = 'https://app.kgt.test';
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'unit-test-master-secret-hubspot';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-jwt-secret-hubspot';

const { encrypt, decrypt } = require('../../src/utils/encryption');
const auth = require('../../src/services/crm/hubspotAuth');
const sync = require('../../src/services/crm/hubspotSync');
const settings = require('../../src/services/crm/hubspotSettings');
const { syncLeadToCrm: dispatch } = require('../../src/services/crm/crmSync');

const ENV_KEYS = ['CRM_SYNC_ENABLED'];
let saved;
beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  delete process.env.CRM_SYNC_ENABLED; // on by default
});
afterEach(() => {
  for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

// ── Fakes ────────────────────────────────────────────────────────────────────

const json = (status, data) => ({ status, ok: status >= 200 && status < 300, json: async () => data });

/** A fake HubSpot: handlers are [predicate(method, url, body), respond(body)] pairs; calls[] records every request. */
function hubspot(handlers) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    const method = opts.method || 'GET';
    let body = null;
    if (typeof opts.body === 'string') {
      try { body = JSON.parse(opts.body); } catch { body = Object.fromEntries(new URLSearchParams(opts.body)); }
    }
    calls.push({ method, url: String(url), headers: opts.headers || {}, body });
    for (const [match, respond] of handlers) if (match(method, String(url), body)) return respond(body);
    throw new Error(`unexpected HubSpot call: ${method} ${url}`);
  };
  return { calls, fetchImpl };
}
const isUpsert = (m, u) => m === 'POST' && u.endsWith('/crm/v3/objects/contacts/batch/upsert');
const isNote = (m, u) => m === 'POST' && u.endsWith('/crm/v3/objects/notes');
const isToken = (m, u) => m === 'POST' && u.endsWith('/oauth/v1/token');

/** A minimal Prisma for the CRM tables, keeping rows in arrays. */
function memoryPrisma({ integration = null, leads = [] } = {}) {
  const db = { integration, leads: leads.map((l) => ({ ...l })), logs: [] };
  let seq = 0;
  const p = {
    db,
    tenantCRMIntegration: {
      findUnique: async ({ where }) => (db.integration && db.integration.tenantId === where.tenantId ? { ...db.integration } : null),
      findFirst: async ({ where }) => (db.integration && db.integration.provider === where.provider && db.integration.portalId === where.portalId
        ? { tenantId: db.integration.tenantId } : null),
      update: async ({ data }) => { Object.assign(db.integration, data); return db.integration; },
      updateMany: async ({ data }) => { if (db.integration) Object.assign(db.integration, data); return { count: db.integration ? 1 : 0 }; },
      upsert: async ({ where, update, create }) => {
        if (db.integration && db.integration.tenantId === where.tenantId) Object.assign(db.integration, update);
        else db.integration = { id: 'int-1', ...create };
        return db.integration;
      },
      deleteMany: async ({ where }) => {
        if (db.integration && db.integration.tenantId === where.tenantId && db.integration.provider === where.provider) {
          db.integration = null; return { count: 1 };
        }
        return { count: 0 };
      }
    },
    lead: {
      update: async ({ where, data }) => { const l = db.leads.find((x) => x.id === where.id); Object.assign(l, data); return l; },
      findFirst: async ({ where }) => db.leads.find((l) => Object.entries(where).every(([k, v]) => l[k] === v)) || null
    },
    cRMSyncLog: {
      create: async ({ data }) => { const row = { id: `log-${++seq}`, ...data }; db.logs.push(row); return row; },
      update: async ({ where, data }) => { Object.assign(db.logs.find((l) => l.id === where.id), data); },
      findMany: async () => db.logs.slice()
    }
  };
  return p;
}

const TENANT = { id: 't1', slug: 'northwind' };
const LEAD = { id: 'lead-1', tenantId: 't1', email: 'ana@example.com', sessionId: 'sess-1', status: 'NEW' };
const hubIntegration = (over = {}) => ({
  id: 'int-1', tenantId: 't1', provider: 'HUBSPOT', authMode: 'token', isEnabled: true, portalId: '4242', fieldMapping: {},
  accessToken: encrypt('stored-access'), refreshToken: null, tokenExpiry: null, ...over
});
const fixedToken = async () => ({ accessToken: 'at-1', apiDomain: 'https://api.hubapi.com' });

// ── Status mapping and payloads ──────────────────────────────────────────────

describe('hubspotSync: status mapping', () => {
  test('lifecycle stages: lead/subscriber are NEW, engaged stages are CONTACTED, unknown is left alone', () => {
    assert.equal(sync.mapHubspotStatus('lifecyclestage', 'lead'), 'NEW');
    assert.equal(sync.mapHubspotStatus('lifecyclestage', 'subscriber'), 'NEW');
    for (const v of ['marketingqualifiedlead', 'salesqualifiedlead', 'opportunity', 'customer', 'evangelist']) {
      assert.equal(sync.mapHubspotStatus('lifecyclestage', v), 'CONTACTED', v);
    }
    assert.equal(sync.mapHubspotStatus('lifecyclestage', 'other'), null);
  });

  test('hs_lead_status: NEW/OPEN are NEW, rep activity is CONTACTED, case does not matter', () => {
    assert.equal(sync.mapHubspotStatus('hs_lead_status', 'NEW'), 'NEW');
    assert.equal(sync.mapHubspotStatus('hs_lead_status', 'open'), 'NEW');
    assert.equal(sync.mapHubspotStatus('hs_lead_status', 'IN_PROGRESS'), 'CONTACTED');
    assert.equal(sync.mapHubspotStatus('hs_lead_status', 'attempted_to_contact'), 'CONTACTED');
    assert.equal(sync.mapHubspotStatus('hs_lead_status', 'custom_value'), null);
    assert.equal(sync.mapHubspotStatus('hs_lead_status', ''), null);
  });

  test('contact properties honour the field mapping and fall back to the email name', () => {
    assert.deepEqual(sync.contactProperties({ lead: LEAD }), { email: 'ana@example.com', firstname: 'ana', lifecyclestage: 'lead' });
    assert.deepEqual(
      sync.contactProperties({ lead: LEAD, fieldMapping: { phone: 'mobilephone' }, extra: { name: 'Ana P', phone: '+91 98' } }),
      { email: 'ana@example.com', mobilephone: '+91 98', firstname: 'Ana P', lifecyclestage: 'lead' }
    );
  });
});

// ── HTTP error mapping ───────────────────────────────────────────────────────

describe('hubspotSync: request errors', () => {
  const call = (status, data) => sync.hubRequest({
    method: 'GET', apiDomain: 'https://api.hubapi.com', token: 't', path: '/x',
    fetchImpl: async () => json(status, data)
  });

  test('429 and 5xx are retryable', async () => {
    await assert.rejects(call(429, {}), (e) => e.retryable === true && !e.authFailure);
    await assert.rejects(call(503, {}), (e) => e.retryable === true);
  });

  test('401 or an auth category is an auth failure, not retryable', async () => {
    await assert.rejects(call(401, {}), (e) => e.authFailure === true && !e.retryable);
    await assert.rejects(call(400, { category: 'EXPIRED_AUTHENTICATION' }), (e) => e.authFailure === true);
  });

  test('a 400 names HubSpot\'s category but never echoes the body', async () => {
    await assert.rejects(call(400, { category: 'VALIDATION_ERROR', message: 'secret visitor data' }), (e) =>
      /VALIDATION_ERROR/.test(e.message) && !/secret visitor data/.test(e.message));
  });

  test('a network failure is retryable', async () => {
    await assert.rejects(
      sync.hubRequest({ method: 'GET', apiDomain: 'https://api.hubapi.com', token: 't', path: '/x', fetchImpl: async () => { throw new Error('ECONNRESET'); } }),
      (e) => e.retryable === true
    );
  });
});

// ── Outbound lead sync ───────────────────────────────────────────────────────

describe('hubspotSync: syncLeadToCrm', () => {
  test('creates the contact, attaches the summary note, mirrors the id and logs SUCCESS', async () => {
    const hub = hubspot([
      [isUpsert, () => json(200, { results: [{ id: '901', new: true }] })],
      [isNote, () => json(201, { id: 'n1' })]
    ]);
    const prisma = memoryPrisma({ integration: hubIntegration(), leads: [LEAD] });
    const r = await sync.syncLeadToCrm({ tenant: TENANT, lead: LEAD, summary: 'Wants 20 seats' }, { prisma, fetchImpl: hub.fetchImpl, getToken: fixedToken });

    assert.deepEqual(r, { synced: true, crmRecordId: '901', created: true });
    const upsert = hub.calls.find((c) => isUpsert(c.method, c.url));
    assert.equal(upsert.headers.authorization, 'Bearer at-1');
    assert.deepEqual(upsert.body.inputs[0], { idProperty: 'email', id: 'ana@example.com', properties: { email: 'ana@example.com', firstname: 'ana', lifecyclestage: 'lead' } });
    const note = hub.calls.find((c) => isNote(c.method, c.url));
    assert.match(note.body.properties.hs_note_body, /Wants 20 seats/);
    assert.match(note.body.properties.hs_note_body, /https:\/\/app\.kgt\.test\/.*sess-1/);
    assert.equal(note.body.associations[0].to.id, '901');

    assert.equal(prisma.db.leads[0].crmProvider, 'HUBSPOT');
    assert.equal(prisma.db.leads[0].crmRecordId, '901');
    assert.equal(prisma.db.logs.length, 1);
    assert.equal(prisma.db.logs[0].status, 'SUCCESS');
    assert.equal(prisma.db.logs[0].provider, 'HUBSPOT');
  });

  test('a note failure does not fail the sync', async () => {
    const hub = hubspot([
      [isUpsert, () => json(200, { results: [{ id: '902', new: false }] })],
      [isNote, () => json(403, { category: 'MISSING_SCOPES' })]
    ]);
    const prisma = memoryPrisma({ integration: hubIntegration(), leads: [LEAD] });
    const r = await sync.syncLeadToCrm({ tenant: TENANT, lead: LEAD }, { prisma, fetchImpl: hub.fetchImpl, getToken: fixedToken });
    assert.deepEqual(r, { synced: true, crmRecordId: '902', created: false });
  });

  test('retries a 5xx and then succeeds', async () => {
    let n = 0;
    const hub = hubspot([
      [isUpsert, () => (++n < 3 ? json(502, {}) : json(200, { results: [{ id: '903' }] }))],
      [isNote, () => json(201, {})]
    ]);
    const prisma = memoryPrisma({ integration: hubIntegration(), leads: [LEAD] });
    const r = await sync.syncLeadToCrm({ tenant: TENANT, lead: LEAD }, { prisma, fetchImpl: hub.fetchImpl, getToken: fixedToken });
    assert.equal(r.synced, true);
    assert.equal(n, 3);
    assert.equal(prisma.db.logs[0].attempts, 2);
  });

  test('a rejected token is refreshed once (force) and the upsert retried', async () => {
    const tokens = [];
    const getToken = async ({ force }) => { tokens.push(!!force); return { accessToken: force ? 'fresh' : 'stale', apiDomain: 'https://api.hubapi.com' }; };
    const hub = hubspot([
      [(m, u) => isUpsert(m, u), () => json(200, { results: [{ id: '904' }] })],
      [isNote, () => json(201, {})]
    ]);
    const original = hub.fetchImpl;
    const fetchImpl = async (url, opts) => (opts.headers.authorization === 'Bearer stale' ? json(401, {}) : original(url, opts));
    const prisma = memoryPrisma({ integration: hubIntegration(), leads: [LEAD] });
    const r = await sync.syncLeadToCrm({ tenant: TENANT, lead: LEAD }, { prisma, fetchImpl, getToken });
    assert.equal(r.synced, true);
    assert.deepEqual(tokens, [false, true]);
  });

  test('a hard failure is logged FAILED and returned, never thrown; one bad record does not mark the key', async () => {
    const hub = hubspot([[isUpsert, () => json(400, { category: 'VALIDATION_ERROR' })]]);
    const prisma = memoryPrisma({ integration: hubIntegration(), leads: [LEAD] });
    const r = await sync.syncLeadToCrm({ tenant: TENANT, lead: LEAD }, { prisma, fetchImpl: hub.fetchImpl, getToken: fixedToken });
    assert.equal(r.synced, false);
    assert.match(r.error, /rejected \(400, VALIDATION_ERROR\)/);
    assert.equal(prisma.db.logs[0].status, 'FAILED');
    assert.equal(prisma.db.leads[0].crmRecordId, undefined);
    assert.equal(prisma.db.integration.lastError, undefined);
  });

  test('a token HubSpot no longer accepts marks the connection as needing attention', async () => {
    const prisma = memoryPrisma({ integration: hubIntegration(), leads: [LEAD] });
    const r = await sync.syncLeadToCrm({ tenant: TENANT, lead: LEAD }, { prisma, fetchImpl: async () => json(401, {}) });
    assert.equal(r.synced, false);
    assert.match(prisma.db.integration.lastError.message, /Paste the current token/);
  });

  test('a success records when the key last worked', async () => {
    const hub = hubspot([[isUpsert, () => json(200, { results: [{ id: '905' }] })], [isNote, () => json(201, {})]]);
    const prisma = memoryPrisma({ integration: hubIntegration(), leads: [LEAD] });
    await sync.syncLeadToCrm({ tenant: TENANT, lead: LEAD }, { prisma, fetchImpl: hub.fetchImpl });
    assert.ok(prisma.db.integration.lastVerifiedAt instanceof Date);
    assert.equal(hub.calls[0].headers.authorization, 'Bearer stored-access');
  });

  test('does nothing when sync is switched off, the row is an old KGT-app one, or the tenant has no enabled HubSpot link', async () => {
    const deps = { fetchImpl: async () => { throw new Error('must not call HubSpot'); }, getToken: fixedToken };
    process.env.CRM_SYNC_ENABLED = 'false';
    assert.deepEqual(await sync.syncLeadToCrm({ tenant: TENANT, lead: LEAD }, { ...deps, prisma: memoryPrisma({ integration: hubIntegration() }) }), { skipped: 'disabled' });
    delete process.env.CRM_SYNC_ENABLED;
    assert.deepEqual(await sync.syncLeadToCrm({ tenant: TENANT, lead: LEAD }, { ...deps, prisma: memoryPrisma({ integration: hubIntegration({ authMode: 'oauth', refreshToken: 'x' }) }) }), { skipped: 'needs_reconnect' });
    assert.deepEqual(await sync.syncLeadToCrm({ tenant: TENANT, lead: LEAD }, { ...deps, prisma: memoryPrisma() }), { skipped: 'no-integration' });
    assert.deepEqual(await sync.syncLeadToCrm({ tenant: TENANT, lead: LEAD }, { ...deps, prisma: memoryPrisma({ integration: hubIntegration({ isEnabled: false }) }) }), { skipped: 'no-integration' });
    assert.deepEqual(await sync.syncLeadToCrm({ tenant: TENANT, lead: LEAD }, { ...deps, prisma: memoryPrisma({ integration: hubIntegration({ provider: 'ZOHO' }) }) }), { skipped: 'provider-ZOHO' });
  });
});

// ── Inbound status ───────────────────────────────────────────────────────────

describe('hubspotSync: applyInboundStatus', () => {
  const synced = { ...LEAD, crmProvider: 'HUBSPOT', crmRecordId: '901' };

  test('finds the lead by its HubSpot id within the tenant and updates it', async () => {
    const prisma = memoryPrisma({ leads: [synced] });
    const r = await sync.applyInboundStatus({ recordId: '901', propertyName: 'hs_lead_status', value: 'IN_PROGRESS', tenantId: 't1' }, { prisma });
    assert.deepEqual(r, { updated: true, leadId: 'lead-1', status: 'CONTACTED', tenantId: 't1' });
    assert.equal(prisma.db.leads[0].status, 'CONTACTED');
    assert.equal(prisma.db.logs[0].direction, 'inbound');
  });

  test('another tenant\'s lead with the same record id is never touched', async () => {
    const prisma = memoryPrisma({ leads: [synced] });
    const r = await sync.applyInboundStatus({ recordId: '901', propertyName: 'hs_lead_status', value: 'IN_PROGRESS', tenantId: 'other' }, { prisma });
    assert.deepEqual(r, { updated: false, reason: 'unmapped-record' });
    assert.equal(prisma.db.leads[0].status, 'NEW');
  });

  test('nothing is matched without a company; an unknown value changes nothing', async () => {
    const prisma = memoryPrisma({ leads: [synced] });
    assert.deepEqual(await sync.applyInboundStatus({ email: 'ana@example.com', propertyName: 'hs_lead_status', value: 'connected' }, { prisma }),
      { updated: false, reason: 'tenant-required' });
    assert.deepEqual(await sync.applyInboundStatus({ recordId: '901', propertyName: 'hs_lead_status', value: 'IN_PROGRESS' }, { prisma }),
      { updated: false, reason: 'tenant-required' });
    assert.equal(prisma.db.leads[0].status, 'NEW');
    assert.deepEqual(await sync.applyInboundStatus({ recordId: '901', propertyName: 'hs_lead_status', value: 'my_custom', tenantId: 't1' }, { prisma }),
      { updated: false, reason: 'unmapped-status' });
  });
});

// ── The company's own Private App token ─────────────────────────────────────

const TOKEN = ['pat', 'na1', '11111111-2222-3333-4444-555555555555'].join('-'); // fake; split so secret scanners skip it
const isInfo = (m, u) => m === 'GET' && u.endsWith('/account-info/v3/details');
const isContacts = (m, u) => m === 'GET' && u.includes('/crm/v3/objects/contacts?limit=1');
const isScopes = (m, u) => m === 'POST' && u.endsWith('/oauth/v2/private-apps/get/access-token-info');
const resp = (status, data) => new Response(JSON.stringify(data), { status });
const goodHub = (scopes = ['crm.objects.contacts.read', 'crm.objects.contacts.write']) => hubspot([
  [isInfo, () => resp(200, { portalId: 4242, uiDomain: 'app.hubspot.com' })],
  [isContacts, () => resp(200, { results: [] })],
  [isScopes, () => resp(200, { scopes })]
]);

describe('hubspotAuth (bring your own key)', () => {
  test('a pasted token is checked with HubSpot: live, which account, can read contacts', async () => {
    const hub = goodHub();
    const out = await auth.verifyPrivateAppToken({ token: `  ${TOKEN} `, fetchImpl: hub.fetchImpl });
    assert.equal(out.portalId, '4242');
    assert.equal(out.token, TOKEN);
    assert.equal(hub.calls[0].headers.authorization, `Bearer ${TOKEN}`);
  });

  test('a typo never reaches HubSpot; a dead token is rejected in plain words', async () => {
    await assert.rejects(auth.verifyPrivateAppToken({ token: 'pat-xx', fetchImpl: async () => { throw new Error('no call'); } }), (e) => e.code === 'invalid_format');
    await assert.rejects(
      auth.verifyPrivateAppToken({ token: TOKEN, fetchImpl: hubspot([[isInfo, () => resp(401, { message: 'RAW' })]]).fetchImpl }),
      (e) => e.code === 'rejected' && !e.message.includes(TOKEN) && !e.message.includes('RAW')
    );
  });

  test('a token that cannot read contacts, or lacks the write scope, is missing_scope', async () => {
    const noRead = hubspot([[isInfo, () => resp(200, { portalId: 1 })], [isContacts, () => resp(403, {})]]);
    await assert.rejects(auth.verifyPrivateAppToken({ token: TOKEN, fetchImpl: noRead.fetchImpl }), (e) => e.code === 'missing_scope');
    await assert.rejects(auth.verifyPrivateAppToken({ token: TOKEN, fetchImpl: goodHub(['crm.objects.contacts.read']).fetchImpl }),
      (e) => e.code === 'missing_scope' && /contacts\.write/.test(e.message));
  });

  test('an unanswered scopes lookup is not a failure', async () => {
    const hub = hubspot([[isInfo, () => resp(200, { portalId: 7 })], [isContacts, () => resp(200, {})], [isScopes, () => resp(404, {})]]);
    assert.equal((await auth.verifyPrivateAppToken({ token: TOKEN, fetchImpl: hub.fetchImpl })).portalId, '7');
  });

  test('getAccessToken returns the sealed token; an old KGT-app row and a rejected token ask for a reconnect', async () => {
    assert.equal((await auth.getAccessToken({ integration: hubIntegration() })).accessToken, 'stored-access');
    await assert.rejects(auth.getAccessToken({ integration: hubIntegration({ authMode: 'oauth' }) }), (e) => e.authFailure && /old KGT sign-in/.test(e.message));
    await assert.rejects(auth.getAccessToken({ integration: hubIntegration(), force: true }), (e) => e.authFailure && /Paste the current token/.test(e.message));
    await assert.rejects(auth.getAccessToken({ integration: hubIntegration({ accessToken: 'garbage' }) }), (e) => e.authFailure && /can no longer be read/.test(e.message));
  });

  test('KGT has no HubSpot app: no consent URL, no code exchange', () => {
    assert.equal(auth.authorizeUrl, undefined);
    assert.equal(auth.exchangeCode, undefined);
  });
});

describe('hubspotSettings', () => {
  test('connectWithToken stores the token sealed with the portal; status shows only its last 4', async () => {
    const prisma = memoryPrisma();
    const s = await settings.connectWithToken({ tenantId: 't1', token: TOKEN }, { prisma, fetchImpl: goodHub().fetchImpl });
    assert.equal(prisma.db.integration.authMode, 'token');
    assert.equal(prisma.db.integration.portalId, '4242');
    assert.equal(decrypt(prisma.db.integration.accessToken), TOKEN);
    assert.equal(s.status, 'connected');
    assert.equal(s.credentialHint, TOKEN.slice(-4));
    assert.ok(!JSON.stringify(s).includes(TOKEN));
  });

  test('one CRM per tenant: HubSpot is refused while Zoho holds the slot (409 crm_slot_taken)', async () => {
    const prisma = memoryPrisma({ integration: { id: 'z', tenantId: 't1', provider: 'ZOHO', authMode: 'self_client' } });
    await assert.rejects(settings.connectWithToken({ tenantId: 't1', token: TOKEN }, { prisma, fetchImpl: goodHub().fetchImpl }),
      (e) => e.statusCode === 409 && e.code === 'crm_slot_taken');
    assert.equal(prisma.db.integration.provider, 'ZOHO');
  });

  test('a rejected token stores nothing', async () => {
    const prisma = memoryPrisma();
    await assert.rejects(settings.connectWithToken({ tenantId: 't1', token: TOKEN }, { prisma, fetchImpl: hubspot([[isInfo, () => resp(401, {})]]).fetchImpl }));
    assert.equal(prisma.db.integration, null);
  });

  test('an old KGT-app row reads as needing a reconnect; Zoho in the slot is blockedBy', async () => {
    let s = await settings.getHubspotStatus('t1', { prisma: memoryPrisma({ integration: hubIntegration({ authMode: 'oauth', accessToken: null, refreshToken: 'x' }) }) });
    assert.equal(s.needsReconnect, true);
    s = await settings.getHubspotStatus('t1', { prisma: memoryPrisma({ integration: { id: 'z', tenantId: 't1', provider: 'ZOHO' } }) });
    assert.equal(s.blockedBy, 'ZOHO');
  });

  test('disconnect deletes the token and says how to switch it off in HubSpot', async () => {
    const prisma = memoryPrisma({ integration: hubIntegration() });
    const out = await settings.disconnect('t1', { prisma });
    assert.equal(prisma.db.integration, null);
    assert.match(out.note, /rotate it or delete the Private App/);
  });

  test('disconnect never removes a Zoho link', async () => {
    const prisma = memoryPrisma({ integration: { id: 'z', tenantId: 't1', provider: 'ZOHO' } });
    await settings.disconnect('t1', { prisma });
    assert.equal(prisma.db.integration.provider, 'ZOHO');
  });
});

// ── Dispatcher ───────────────────────────────────────────────────────────────

describe('crmSync dispatcher', () => {
  test('a HubSpot tenant\'s lead goes to HubSpot', async () => {
    const hub = hubspot([
      [isUpsert, () => json(200, { results: [{ id: '950' }] })],
      [isNote, () => json(201, {})]
    ]);
    const prisma = memoryPrisma({ integration: hubIntegration(), leads: [LEAD] });
    const r = await dispatch({ tenant: TENANT, lead: LEAD }, { prisma, fetchImpl: hub.fetchImpl, getToken: fixedToken });
    assert.equal(r.crmRecordId, '950');
  });

  test('no integration or sync off: skipped without any call', async () => {
    assert.deepEqual(await dispatch({ tenant: TENANT, lead: LEAD }, { prisma: memoryPrisma() }), { skipped: 'no-integration' });
    process.env.CRM_SYNC_ENABLED = 'false';
    assert.deepEqual(await dispatch({ tenant: TENANT, lead: LEAD }, { prisma: memoryPrisma({ integration: hubIntegration() }) }), { skipped: 'disabled' });
  });
});
