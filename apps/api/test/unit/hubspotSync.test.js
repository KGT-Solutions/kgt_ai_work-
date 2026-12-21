const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

// HubSpot CRM (Feature 9), end to end against a fake HubSpot (fetchImpl) and an
// in-memory Prisma: OAuth (authorize, code exchange, refresh, single-flight),
// the connect/disconnect service and its one-CRM-per-tenant rule, the outbound
// lead sync (upsert + note, retries, a rejected token refreshed once, every
// failure audited and never thrown), the inbound status mapping, and the
// dispatcher that routes a lead to Zoho or HubSpot. Nothing reaches the network.

// Instant retries; set before the modules load.
process.env.CRM_SYNC_RETRY_DELAYS_MS = '0,0,0';
process.env.DASHBOARD_URL = 'https://app.kgt.test';
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'unit-test-master-secret-hubspot';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-jwt-secret-hubspot';

const { encrypt, decrypt } = require('../../src/utils/encryption');
const { signToken } = require('../../src/utils/authTokens');
const auth = require('../../src/services/crm/hubspotAuth');
const sync = require('../../src/services/crm/hubspotSync');
const settings = require('../../src/services/crm/hubspotSettings');
const { syncLeadToCrm: dispatch } = require('../../src/services/crm/crmSync');

const ENV_KEYS = ['CRM_SYNC_ENABLED', 'HUBSPOT_CLIENT_ID', 'HUBSPOT_CLIENT_SECRET', 'HUBSPOT_SCOPE'];
let saved;
beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  process.env.CRM_SYNC_ENABLED = 'true';
  process.env.HUBSPOT_CLIENT_ID = 'hub-client';
  process.env.HUBSPOT_CLIENT_SECRET = 'hub-secret';
  delete process.env.HUBSPOT_SCOPE;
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
  id: 'int-1', tenantId: 't1', provider: 'HUBSPOT', isEnabled: true, portalId: '4242', fieldMapping: {},
  accessToken: encrypt('stored-access'), refreshToken: encrypt('stored-refresh'),
  tokenExpiry: new Date(Date.now() + 60 * 60 * 1000), ...over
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

  test('a hard failure is logged FAILED and returned, never thrown', async () => {
    const hub = hubspot([[isUpsert, () => json(400, { category: 'VALIDATION_ERROR' })]]);
    const prisma = memoryPrisma({ integration: hubIntegration(), leads: [LEAD] });
    const r = await sync.syncLeadToCrm({ tenant: TENANT, lead: LEAD }, { prisma, fetchImpl: hub.fetchImpl, getToken: fixedToken });
    assert.equal(r.synced, false);
    assert.match(r.error, /rejected \(400, VALIDATION_ERROR\)/);
    assert.equal(prisma.db.logs[0].status, 'FAILED');
    assert.equal(prisma.db.leads[0].crmRecordId, undefined);
  });

  test('does nothing when sync is off, the app is unconfigured, or the tenant has no enabled HubSpot link', async () => {
    const deps = { fetchImpl: async () => { throw new Error('must not call HubSpot'); }, getToken: fixedToken };
    process.env.CRM_SYNC_ENABLED = 'false';
    assert.deepEqual(await sync.syncLeadToCrm({ tenant: TENANT, lead: LEAD }, { ...deps, prisma: memoryPrisma({ integration: hubIntegration() }) }), { skipped: 'disabled' });
    process.env.CRM_SYNC_ENABLED = 'true';
    delete process.env.HUBSPOT_CLIENT_SECRET;
    assert.deepEqual(await sync.syncLeadToCrm({ tenant: TENANT, lead: LEAD }, { ...deps, prisma: memoryPrisma({ integration: hubIntegration() }) }), { skipped: 'unconfigured' });
    process.env.HUBSPOT_CLIENT_SECRET = 'hub-secret';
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

  test('an email fallback needs a tenant; an unknown value changes nothing', async () => {
    const prisma = memoryPrisma({ leads: [synced] });
    assert.deepEqual(await sync.applyInboundStatus({ email: 'ana@example.com', propertyName: 'hs_lead_status', value: 'connected' }, { prisma }),
      { updated: false, reason: 'email-match-needs-tenant' });
    assert.deepEqual(await sync.applyInboundStatus({ recordId: '901', propertyName: 'hs_lead_status', value: 'my_custom' }, { prisma }),
      { updated: false, reason: 'unmapped-status' });
  });
});

// ── OAuth ────────────────────────────────────────────────────────────────────

describe('hubspotAuth', () => {
  test('the consent URL carries the client id, redirect, default contact scopes and state', () => {
    const url = new URL(auth.authorizeUrl({ redirectUri: 'https://api.kgt.test/api/v1/public/hubspot/callback', state: 'S' }));
    assert.equal(url.origin + url.pathname, 'https://app.hubspot.com/oauth/authorize');
    assert.equal(url.searchParams.get('client_id'), 'hub-client');
    assert.equal(url.searchParams.get('scope'), auth.DEFAULT_SCOPE);
    assert.equal(url.searchParams.get('state'), 'S');
  });

  test('exchangeCode refuses a response without a refresh token', async () => {
    const hub = hubspot([[isToken, () => json(200, { access_token: 'a', expires_in: 1800 })]]);
    await assert.rejects(auth.exchangeCode({ code: 'c', redirectUri: 'r', fetchImpl: hub.fetchImpl }), /refresh token/);
  });

  test('exchangeCode sends the authorization_code grant and returns the expiry', async () => {
    const hub = hubspot([[isToken, () => json(200, { access_token: 'a', refresh_token: 'r', expires_in: 1800 })]]);
    const out = await auth.exchangeCode({ code: 'c', redirectUri: 'https://x/cb', fetchImpl: hub.fetchImpl, now: 0 });
    assert.deepEqual(out, { accessToken: 'a', refreshToken: 'r', tokenExpiry: new Date(1800 * 1000) });
    assert.equal(hub.calls[0].body.grant_type, 'authorization_code');
    assert.equal(hub.calls[0].body.client_secret, 'hub-secret');
  });

  test('a fresh stored token is reused without a refresh', async () => {
    const out = await auth.getAccessToken({ integration: hubIntegration(), fetchImpl: async () => { throw new Error('no call expected'); } });
    assert.deepEqual(out, { accessToken: 'stored-access', apiDomain: 'https://api.hubapi.com', refreshed: false });
  });

  test('an expired token is refreshed once for concurrent callers and persisted encrypted', async () => {
    let refreshes = 0;
    const hub = hubspot([[isToken, () => { refreshes += 1; return json(200, { access_token: 'new-access', expires_in: 1800 }); }]]);
    const prisma = memoryPrisma({ integration: hubIntegration({ tokenExpiry: new Date(Date.now() - 1000) }) });
    const integration = prisma.db.integration;
    const [a, b] = await Promise.all([
      auth.getAccessToken({ integration, prisma, fetchImpl: hub.fetchImpl }),
      auth.getAccessToken({ integration, prisma, fetchImpl: hub.fetchImpl })
    ]);
    assert.equal(refreshes, 1);
    assert.equal(a.accessToken, 'new-access');
    assert.equal(b.accessToken, 'new-access');
    assert.equal(hub.calls[0].body.refresh_token, 'stored-refresh');
    assert.notEqual(prisma.db.integration.accessToken, 'new-access'); // stored encrypted
    assert.equal(decrypt(prisma.db.integration.accessToken), 'new-access');
  });

  test('a 4xx token error is not retryable; a 5xx is', async () => {
    const integration = hubIntegration({ tokenExpiry: new Date(0), id: 'int-err-1' });
    await assert.rejects(auth.getAccessToken({ integration, fetchImpl: async () => json(400, {}) }), (e) => e.retryable === false);
    await assert.rejects(auth.getAccessToken({ integration: { ...integration, id: 'int-err-2' }, fetchImpl: async () => json(503, {}) }), (e) => e.retryable === true);
  });

  test('fetchAccountInfo reads the portal id', async () => {
    const out = await auth.fetchAccountInfo({ accessToken: 'a/b', fetchImpl: async (url) => {
      assert.match(url, /access-tokens\/a%2Fb$/);
      return json(200, { hub_id: 4242, user: 'u@x', scopes: ['crm.objects.contacts.read'] });
    } });
    assert.deepEqual(out, { portalId: '4242', user: 'u@x', scopes: ['crm.objects.contacts.read'] });
  });
});

// ── Connect / disconnect service ─────────────────────────────────────────────

describe('hubspotSettings', () => {
  test('beginConnect is 503 when the platform app is not configured', async () => {
    delete process.env.HUBSPOT_CLIENT_ID;
    await assert.rejects(settings.beginConnect({ tenantId: 't1', redirectUri: 'r' }, { prisma: memoryPrisma() }), (e) => e.statusCode === 503);
  });

  test('one CRM per tenant: HubSpot is refused while Zoho holds the slot', async () => {
    const prisma = memoryPrisma({ integration: { id: 'z', tenantId: 't1', provider: 'ZOHO', isEnabled: true } });
    await assert.rejects(settings.beginConnect({ tenantId: 't1', redirectUri: 'r' }, { prisma }), (e) => e.statusCode === 409);
    const state = signToken('hubspot_oauth', { tenantId: 't1' });
    await assert.rejects(settings.completeConnect({ state, code: 'c', redirectUri: 'r' }, { prisma, fetchImpl: async () => { throw new Error('no call'); } }), (e) => e.statusCode === 409);
    const status = await settings.getHubspotStatus('t1', { prisma });
    assert.equal(status.blockedBy, 'ZOHO');
    assert.equal(status.connected, false);
  });

  test('completeConnect refuses a forged state', async () => {
    await assert.rejects(settings.completeConnect({ state: 'forged', code: 'c', redirectUri: 'r' }, { prisma: memoryPrisma() }), (e) => e.statusCode === 400);
  });

  test('completeConnect stores encrypted tokens and the portal id; status never shows a token', async () => {
    const hub = hubspot([
      [isToken, () => json(200, { access_token: 'acc', refresh_token: 'ref', expires_in: 1800 })],
      [(m, u) => m === 'GET' && u.includes('/oauth/v1/access-tokens/'), () => json(200, { hub_id: 777 })]
    ]);
    const prisma = memoryPrisma();
    const { beginConnect, completeConnect, getHubspotStatus, tenantIdForPortal, disconnect } = settings;
    const { authUrl } = await beginConnect({ tenantId: 't1', redirectUri: 'https://x/cb' }, { prisma });
    const state = new URL(authUrl).searchParams.get('state');

    assert.deepEqual(await completeConnect({ state, code: 'c', redirectUri: 'https://x/cb' }, { prisma, fetchImpl: hub.fetchImpl }), { tenantId: 't1', portalId: '777' });
    assert.equal(decrypt(prisma.db.integration.refreshToken), 'ref');
    assert.notEqual(prisma.db.integration.accessToken, 'acc');

    const status = await getHubspotStatus('t1', { prisma });
    assert.equal(status.connected, true);
    assert.equal(status.portalId, '777');
    assert.ok(!JSON.stringify(status).includes('acc') && !JSON.stringify(status).includes(prisma.db.integration.refreshToken));

    assert.equal(await tenantIdForPortal('777', { prisma }), 't1');
    assert.equal(await tenantIdForPortal('999', { prisma }), null);
    await disconnect('t1', { prisma });
    assert.equal(prisma.db.integration, null);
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
