const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

// Helpdesk mirroring (Feature 5), bring your own key, against fake Freshdesk /
// Zoho Desk servers (fetchImpl) and an in-memory Prisma: the request each
// provider receives, connect-time verification with the company's own key or
// Self Client, sealed storage, and the ticket push that retries only when that
// cannot open a duplicate, skips or fails into an audit row, never into the chat.

process.env.CRM_SYNC_RETRY_DELAYS_MS = '0,0,0'; // helpdeskSync reuses the CRM retry
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'unit-test-master-secret-helpdesk';

const { seal, unseal } = require('../../src/services/shared/byokCredentials');
const client = require('../../src/services/helpdesk/helpdeskClient');
const settings = require('../../src/services/helpdesk/helpdeskSettings');
const { createHelpdeskTicket, buildPayload, safeToRetryCreate } = require('../../src/services/helpdesk/helpdeskSync');

const ENV_KEYS = ['HELPDESK_SYNC_ENABLED'];
let saved;
beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  delete process.env.HELPDESK_SYNC_ENABLED;
});
afterEach(() => {
  for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

const API_KEY = 'AbCdEfGhIjKlMnOpQrSt';
const CLIENT_ID = '1000.ABCDEFGHIJKLMNOPQRST';
const CLIENT_SECRET = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1';
const CODE = '1000.0123456789abcdef0123456789abcdef.fedcba9876543210fedcba9876543210';

const json = (status, data) => new Response(JSON.stringify(data), { status });
function fakeServer(handlers) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    const method = opts.method || 'GET';
    let body = null;
    if (typeof opts.body === 'string') {
      try { body = JSON.parse(opts.body); } catch { body = Object.fromEntries(new URLSearchParams(opts.body)); }
    }
    calls.push({ method, url: String(url), headers: opts.headers || {}, body });
    for (const [match, respond] of handlers) if (match(method, String(url))) return respond(body);
    throw new Error(`unexpected call: ${method} ${url}`);
  };
  return { calls, fetchImpl };
}

const fdMe = [(m, u) => u.endsWith('/api/v2/agents/me'), () => json(200, { contact: { name: 'Ana Agent' } })];
const fdList = [(m, u) => m === 'GET' && u.includes('/api/v2/tickets?per_page=1'), () => json(200, [])];
const fdCreate = (status = 201, body = { id: 555 }) => [(m, u) => m === 'POST' && u.endsWith('/api/v2/tickets'), () => json(status, body)];

const zToken = [(m, u) => m === 'POST' && u.endsWith('/oauth/v2/token'), () => json(200, { access_token: 'desk-at', refresh_token: 'desk-rt', expires_in: 3600 })];
const zRevoke = (seen) => [(m, u) => u.includes('/oauth/v2/token/revoke'), () => { seen.push('revoked'); return json(200, {}); }];
const zOrgs = (orgs = [{ id: 700, companyName: 'Acme', isDefault: true }]) => [(m, u) => u.endsWith('/api/v1/organizations'), () => json(200, { data: orgs })];
const zDepts = (depts = [{ id: 800, name: 'Support', isDefault: true, isEnabled: true }]) => [(m, u) => u.includes('/api/v1/departments'), () => json(200, { data: depts })];
const zTickets = [(m, u) => m === 'GET' && u.includes('/api/v1/tickets?limit=1'), () => json(200, { data: [] })];
const zCreate = (status = 200, body = { id: '9001' }) => [(m, u) => m === 'POST' && u.endsWith('/api/v1/tickets'), () => json(status, body)];

function memoryPrisma(row = null) {
  const db = { row, logs: [], tickets: {} };
  let seq = 0;
  return {
    db,
    tenantHelpdeskIntegration: {
      findUnique: async ({ where }) => (db.row && db.row.tenantId === where.tenantId ? { ...db.row } : null),
      upsert: async ({ update, create }) => { db.row = db.row ? { ...db.row, ...update } : { id: 'hd-1', ...create }; return db.row; },
      update: async ({ data }) => Object.assign(db.row, data),
      updateMany: async ({ data }) => { if (db.row) Object.assign(db.row, data); return { count: db.row ? 1 : 0 }; },
      deleteMany: async () => { db.row = null; return { count: 1 }; }
    },
    helpdeskSyncLog: {
      create: async ({ data }) => { const r = { id: `log-${++seq}`, ...data }; db.logs.push(r); return r; },
      update: async ({ where, data }) => Object.assign(db.logs.find((l) => l.id === where.id), data),
      findMany: async () => db.logs.slice()
    },
    supportTicket: { update: async ({ where, data }) => { db.tickets[where.id] = data; return data; } }
  };
}

const freshdeskRow = (over = {}) => ({
  id: 'hd-1', tenantId: 't1', provider: 'freshdesk', authMode: 'api_key', isEnabled: true,
  freshdeskDomain: 'acme.freshdesk.com', apiKey: seal(API_KEY), ...over
});
const deskRow = (over = {}) => ({
  id: 'hd-1', tenantId: 't1', provider: 'zoho_desk', authMode: 'self_client', isEnabled: true, region: 'in',
  orgId: '700', departmentId: '800', clientId: seal(CLIENT_ID), clientSecret: seal(CLIENT_SECRET), refreshToken: seal('desk-rt-old'),
  ...over
});
const TICKET = { id: 'tk-1', kind: 'human_request', query: 'I need help with my order', contactEmail: 'pat@example.com', transcript: [] };

describe('helpdeskClient', () => {
  test('freshdeskBase accepts a subdomain or host and refuses anything that could point elsewhere', () => {
    assert.equal(client.freshdeskBase('acme'), 'https://acme.freshdesk.com');
    assert.equal(client.freshdeskBase('https://acme.freshdesk.com/x'), 'https://acme.freshdesk.com');
    for (const bad of ['evil.com', '169.254.169.254', 'acme.freshdesk.com.evil.com']) assert.throws(() => client.freshdeskBase(bad), bad);
  });

  test('Zoho Desk uses the company\'s data-centre host', () => {
    assert.equal(client.deskApiBase('in'), 'https://desk.zoho.in/api/v1');
    assert.equal(client.deskApiBase('ca'), 'https://desk.zohocloud.ca/api/v1');
  });

  test('a Freshdesk ticket is created with Basic auth, as an open chat ticket', async () => {
    const srv = fakeServer([fdCreate()]);
    const out = await client.createFreshdeskTicket({ domain: 'acme.freshdesk.com', apiKey: API_KEY, ticket: { subject: 'S', description: 'D', email: 'pat@example.com' }, fetchImpl: srv.fetchImpl });
    assert.deepEqual(out, { externalId: '555' });
    assert.equal(srv.calls[0].headers.authorization, `Basic ${Buffer.from(`${API_KEY}:X`).toString('base64')}`);
    assert.equal(srv.calls[0].body.status, 2);
    assert.equal(srv.calls[0].body.source, 7);
  });

  test('Freshdesk verification: wrong key, unknown account, agent without ticket access', async () => {
    await assert.rejects(client.verifyFreshdesk({ domain: 'acme', apiKey: API_KEY, fetchImpl: fakeServer([[() => true, () => json(401, {})]]).fetchImpl }), (e) => e.code === 'rejected');
    await assert.rejects(client.verifyFreshdesk({ domain: 'acme', apiKey: API_KEY, fetchImpl: fakeServer([[() => true, () => json(404, {})]]).fetchImpl }), (e) => e.code === 'not_found');
    await assert.rejects(client.verifyFreshdesk({ domain: 'acme', apiKey: API_KEY, fetchImpl: fakeServer([fdMe, [() => true, () => json(403, {})]]).fetchImpl }), (e) => e.code === 'missing_scope');
    const ok = await client.verifyFreshdesk({ domain: 'acme', apiKey: API_KEY, fetchImpl: fakeServer([fdMe, fdList]).fetchImpl });
    assert.equal(ok.agentName, 'Ana Agent');
  });

  test('Zoho Desk verification picks the org and department, or explains what to choose', async () => {
    const ok = await client.verifyZohoDeskAccess({ accessToken: 'at', region: 'in', fetchImpl: fakeServer([zOrgs(), zDepts(), zTickets]).fetchImpl });
    assert.deepEqual(ok, { orgId: '700', orgName: 'Acme', departmentId: '800', departmentName: 'Support' });

    const two = [{ id: 1 }, { id: 2 }];
    await assert.rejects(client.verifyZohoDeskAccess({ accessToken: 'at', region: 'in', fetchImpl: fakeServer([zOrgs(two)]).fetchImpl }), (e) => e.code === 'choose_org');
    await assert.rejects(client.verifyZohoDeskAccess({ accessToken: 'at', region: 'in', orgId: '3', fetchImpl: fakeServer([zOrgs(two)]).fetchImpl }), (e) => e.code === 'org_not_found');
    await assert.rejects(client.verifyZohoDeskAccess({ accessToken: 'at', region: 'in', fetchImpl: fakeServer([zOrgs([])]).fetchImpl }), (e) => e.code === 'no_desk_org');
    await assert.rejects(client.verifyZohoDeskAccess({ accessToken: 'at', region: 'in', fetchImpl: fakeServer([zOrgs(), zDepts([])]).fetchImpl }), (e) => e.code === 'no_department');
    await assert.rejects(client.verifyZohoDeskAccess({ accessToken: 'at', region: 'in', departmentId: '999', fetchImpl: fakeServer([zOrgs(), zDepts()]).fetchImpl }), (e) => e.code === 'department_not_found');
    await assert.rejects(client.verifyZohoDeskAccess({ accessToken: 'at', region: 'in', scopes: ['Desk.tickets.READ'], fetchImpl: async () => { throw new Error('no call'); } }), (e) => e.code === 'missing_scope');
    await assert.rejects(client.verifyZohoDeskAccess({ accessToken: 'at', region: 'in', fetchImpl: fakeServer([[() => true, () => json(403, {})]]).fetchImpl }), (e) => e.code === 'missing_scope');
  });

  test('a Zoho Desk ticket mints a token with the row\'s own Self Client and sends org + department', async () => {
    const srv = fakeServer([zToken, zCreate()]);
    const prisma = memoryPrisma(deskRow());
    const out = await client.createZohoDeskTicket({ integration: deskRow(), ticket: { subject: 'S', description: 'D', email: 'pat@example.com' }, prisma, fetchImpl: srv.fetchImpl });
    assert.deepEqual(out, { externalId: '9001' });
    assert.match(srv.calls[0].url, /accounts\.zoho\.in/);
    assert.equal(srv.calls[0].body.client_id, CLIENT_ID);
    const create = srv.calls[1];
    assert.equal(create.headers.orgId, '700');
    assert.equal(create.body.departmentId, '800');
    assert.equal(unseal(prisma.db.row.accessToken), 'desk-at');
  });

  test('a cached Zoho Desk token that is rejected is replaced once', async () => {
    let n = 0;
    const srv = fakeServer([zToken, [(m, u) => m === 'POST' && u.endsWith('/api/v1/tickets'), () => (++n === 1 ? json(401, {}) : json(200, { id: 'x' }))]]);
    const row = deskRow({ accessToken: seal('cached'), tokenExpiry: new Date(Date.now() + 3600e3) });
    const out = await client.createZohoDeskTicket({ integration: row, ticket: { subject: 'S', description: 'D' }, fetchImpl: srv.fetchImpl });
    assert.equal(out.externalId, 'x');
    assert.equal(srv.calls.filter((c) => c.url.endsWith('/oauth/v2/token')).length, 1);
  });

  test('an old KGT-app Zoho Desk row is refused before any call', async () => {
    await assert.rejects(client.deskAccessToken({ integration: deskRow({ authMode: 'oauth' }) }), (e) => e.authFailure && /old KGT sign-in/.test(e.message));
  });
});

describe('helpdeskSettings', () => {
  test('connecting Freshdesk verifies the key first and stores it sealed; status shows only its last 4', async () => {
    const prisma = memoryPrisma();
    const s = await settings.connectHelpdesk('t1', { provider: 'freshdesk', freshdeskDomain: 'acme', apiKey: API_KEY }, { prisma, fetchImpl: fakeServer([fdMe, fdList]).fetchImpl });
    assert.equal(prisma.db.row.authMode, 'api_key');
    assert.equal(unseal(prisma.db.row.apiKey), API_KEY);
    assert.equal(s.status, 'connected');
    assert.equal(s.credentialHint, API_KEY.slice(-4));
    assert.match(s.accountLabel, /acme\.freshdesk\.com/);
    assert.ok(!JSON.stringify(s).includes(API_KEY));
  });

  test('a bad key or provider is refused and nothing is stored', async () => {
    const prisma = memoryPrisma();
    await assert.rejects(settings.connectHelpdesk('t1', { provider: 'freshdesk', freshdeskDomain: 'acme', apiKey: API_KEY }, { prisma, fetchImpl: fakeServer([[() => true, () => json(401, {})]]).fetchImpl }));
    await assert.rejects(settings.connectHelpdesk('t1', { provider: 'freshdesk', freshdeskDomain: 'acme', apiKey: 'short' }, { prisma }), (e) => e.code === 'invalid_format');
    await assert.rejects(settings.connectHelpdesk('t1', { provider: 'zendesk' }, { prisma }), (e) => e.code === 'invalid_provider');
    await assert.rejects(settings.connectHelpdesk('t1', { provider: 'zoho_desk', clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, code: CODE, region: 'mars' }, { prisma }), (e) => e.code === 'invalid_region');
    assert.equal(prisma.db.row, null);
  });

  test('connecting Zoho Desk with the company\'s Self Client replaces Freshdesk and clears its key', async () => {
    const prisma = memoryPrisma(freshdeskRow());
    const s = await settings.connectHelpdesk('t1', { provider: 'zoho_desk', clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, code: CODE, region: 'in' }, {
      prisma, fetchImpl: fakeServer([zToken, zOrgs(), zDepts(), zTickets]).fetchImpl
    });
    assert.equal(prisma.db.row.provider, 'zoho_desk');
    assert.equal(prisma.db.row.authMode, 'self_client');
    assert.equal(prisma.db.row.apiKey, null);
    assert.equal(unseal(prisma.db.row.clientSecret), CLIENT_SECRET);
    assert.equal(s.orgId, '700');
    assert.match(s.accountLabel, /Acme · Support/);
  });

  test('a Zoho Desk check that fails stores nothing and revokes the new token', async () => {
    const seen = [];
    const prisma = memoryPrisma(freshdeskRow());
    await assert.rejects(settings.connectHelpdesk('t1', { provider: 'zoho_desk', clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, code: CODE, region: 'in' }, {
      prisma, fetchImpl: fakeServer([zRevoke(seen), zToken, zOrgs([])]).fetchImpl
    }), (e) => e.code === 'no_desk_org');
    assert.equal(prisma.db.row.provider, 'freshdesk');
    assert.deepEqual(seen, ['revoked']);
  });

  test('turning mirroring off needs a connection; disconnect revokes a Self Client and is idempotent', async () => {
    await assert.rejects(settings.setHelpdeskEnabled('t1', false, { prisma: memoryPrisma() }), (e) => e.statusCode === 404 && e.code === 'not_connected');
    const seen = [];
    const prisma = memoryPrisma(deskRow());
    const out = await settings.disconnectHelpdesk('t1', { prisma, fetchImpl: fakeServer([zRevoke(seen)]).fetchImpl });
    assert.equal(out.provider, 'zoho_desk');
    assert.deepEqual(seen, ['revoked']);
    assert.equal(prisma.db.row, null);
    assert.equal((await settings.disconnectHelpdesk('t1', { prisma })).note, null);
  });

  test('an old KGT-app Zoho Desk row reads as needing a reconnect', async () => {
    const s = await settings.getHelpdeskStatus('t1', { prisma: memoryPrisma(deskRow({ authMode: 'oauth', clientId: null, clientSecret: null })) });
    assert.equal(s.needsReconnect, true);
  });
});

describe('helpdeskSync: createHelpdeskTicket', () => {
  test('the payload carries the reason, the visitor\'s message and the transcript', () => {
    const p = buildPayload({ ...TICKET, replyEta: 'within a day', transcript: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }] });
    assert.match(p.subject, /talk to a person/);
    assert.match(p.description, /I need help with my order/);
    assert.match(p.description, /within a day/);
    assert.match(p.description, /Visitor: hi\nAssistant: hello/);
  });

  test('pushes to Freshdesk, logs SUCCESS, records that the key worked and mirrors the id onto the ticket', async () => {
    const prisma = memoryPrisma(freshdeskRow());
    const r = await createHelpdeskTicket({ tenantId: 't1', ticket: TICKET }, { prisma, fetchImpl: fakeServer([fdCreate()]).fetchImpl });
    assert.deepEqual(r, { synced: true, provider: 'freshdesk', externalTicketId: '555' });
    assert.equal(prisma.db.logs[0].status, 'SUCCESS');
    assert.ok(prisma.db.row.lastVerifiedAt instanceof Date);
    assert.equal(prisma.db.tickets['tk-1'].helpdeskTicketId, '555');
  });

  test('pushes to Zoho Desk', async () => {
    const prisma = memoryPrisma(deskRow());
    const r = await createHelpdeskTicket({ tenantId: 't1', ticket: TICKET }, { prisma, fetchImpl: fakeServer([zToken, zCreate()]).fetchImpl });
    assert.equal(r.externalTicketId, '9001');
  });

  test('retries when the request cannot have been taken (503, 429), then succeeds', async () => {
    let n = 0;
    const prisma = memoryPrisma(freshdeskRow());
    const r = await createHelpdeskTicket({ tenantId: 't1', ticket: TICKET }, {
      prisma, fetchImpl: fakeServer([[(m) => m === 'POST', () => (++n === 1 ? json(503, {}) : n === 2 ? json(429, {}) : json(201, { id: 1 }))]]).fetchImpl
    });
    assert.equal(r.synced, true);
    assert.equal(n, 3);
  });

  test('never retries a timeout or a plain 500, so no second ticket is opened', async () => {
    for (const reply of [() => json(500, {}), () => { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }]) {
      let n = 0;
      const prisma = memoryPrisma(freshdeskRow());
      // eslint-disable-next-line no-await-in-loop
      const r = await createHelpdeskTicket({ tenantId: 't1', ticket: TICKET }, { prisma, fetchImpl: async () => { n += 1; return reply(); } });
      assert.equal(r.synced, false);
      assert.equal(n, 1);
      assert.equal(prisma.db.logs[0].status, 'FAILED');
    }
    assert.equal(safeToRetryCreate({ code: 'timeout', retryable: true }), false);
    assert.equal(safeToRetryCreate({ code: 'unreachable', retryable: true }), true);
    assert.equal(safeToRetryCreate({ providerStatus: 504, code: 'provider_error' }), true);
  });

  test('a rejected key is logged FAILED, marks the connection, and is never thrown', async () => {
    const prisma = memoryPrisma(freshdeskRow());
    const r = await createHelpdeskTicket({ tenantId: 't1', ticket: TICKET }, { prisma, fetchImpl: async () => json(401, { secret: 'RAW' }) });
    assert.equal(r.synced, false);
    assert.equal(prisma.db.logs[0].status, 'FAILED');
    assert.ok(!JSON.stringify(prisma.db.logs[0].error).includes('RAW'));
    assert.equal(prisma.db.row.lastError.code, 'rejected');
  });

  test('Freshdesk without a contact email yet is SKIPPED (retried when the email arrives)', async () => {
    const prisma = memoryPrisma(freshdeskRow());
    const r = await createHelpdeskTicket({ tenantId: 't1', ticket: { ...TICKET, contactEmail: null } }, { prisma, fetchImpl: async () => { throw new Error('no call'); } });
    assert.deepEqual(r, { skipped: 'no-contact-email' });
    assert.equal(prisma.db.logs[0].status, 'SKIPPED');
  });

  test('skips: kill switch, already mirrored, no or disabled integration, an old KGT-app row', async () => {
    const deps = (row) => ({ prisma: memoryPrisma(row), fetchImpl: async () => { throw new Error('no call'); } });
    process.env.HELPDESK_SYNC_ENABLED = 'false';
    assert.deepEqual(await createHelpdeskTicket({ tenantId: 't1', ticket: TICKET }, deps(freshdeskRow())), { skipped: 'disabled' });
    delete process.env.HELPDESK_SYNC_ENABLED;
    assert.deepEqual(await createHelpdeskTicket({ tenantId: 't1', ticket: { ...TICKET, helpdeskTicketId: '1' } }, deps(freshdeskRow())), { skipped: 'already-synced' });
    assert.deepEqual(await createHelpdeskTicket({ tenantId: 't1', ticket: TICKET }, deps(null)), { skipped: 'no-integration' });
    assert.deepEqual(await createHelpdeskTicket({ tenantId: 't1', ticket: TICKET }, deps(freshdeskRow({ isEnabled: false }))), { skipped: 'no-integration' });
    assert.deepEqual(await createHelpdeskTicket({ tenantId: 't1', ticket: TICKET }, deps(deskRow({ authMode: 'oauth' }))), { skipped: 'needs_reconnect' });
  });
});
