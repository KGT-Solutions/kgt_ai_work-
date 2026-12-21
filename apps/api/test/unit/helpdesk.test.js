const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

// Helpdesk mirroring (Feature 5) against fake Freshdesk / Zoho Desk servers
// (fetchImpl) and an in-memory Prisma: the request each provider receives,
// connect-time verification and encrypted storage, and the ticket push that
// retries, skips or fails into an audit row, never into the chat.

process.env.CRM_SYNC_RETRY_DELAYS_MS = '0,0,0'; // helpdeskSync reuses the CRM retry
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'unit-test-master-secret-helpdesk';

const { encrypt, decrypt } = require('../../src/utils/encryption');
const client = require('../../src/services/helpdesk/helpdeskClient');
const settings = require('../../src/services/helpdesk/helpdeskSettings');
const { createHelpdeskTicket, buildPayload } = require('../../src/services/helpdesk/helpdeskSync');

const ENV_KEYS = ['HELPDESK_SYNC_ENABLED', 'ZOHO_CLIENT_ID', 'ZOHO_CLIENT_SECRET'];
let saved;
beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  delete process.env.HELPDESK_SYNC_ENABLED;
  process.env.ZOHO_CLIENT_ID = 'zoho-client';
  process.env.ZOHO_CLIENT_SECRET = 'zoho-secret';
});
afterEach(() => {
  for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

const json = (status, data) => ({ status, ok: status >= 200 && status < 300, json: async () => data });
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
const zohoToken = [(m, u) => m === 'POST' && u.endsWith('/oauth/v2/token'), () => json(200, { access_token: 'desk-at', expires_in: 3600 })];

function memoryPrisma(row = null) {
  const db = { row, logs: [], tickets: {} };
  let seq = 0;
  return {
    db,
    tenantHelpdeskIntegration: {
      findUnique: async ({ where }) => (db.row && db.row.tenantId === where.tenantId ? { ...db.row } : null),
      upsert: async ({ update, create }) => { db.row = db.row ? { ...db.row, ...update } : { id: 'hd-1', ...create }; return db.row; },
      update: async ({ data }) => Object.assign(db.row, data),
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

const TICKET = {
  id: 'tk-1', kind: 'human_request', botType: 'support', query: 'My order #55 never arrived',
  contactEmail: 'pat@example.com', replyEta: 'within 1 business day',
  transcript: [{ role: 'user', content: 'Where is my order?' }, { role: 'assistant', content: 'Let me connect you.' }]
};
const freshdeskRow = (over = {}) => ({ id: 'hd-1', tenantId: 't1', provider: 'freshdesk', isEnabled: true, freshdeskDomain: 'acme', apiKey: encrypt('fd-key'), ...over });
const zohoDeskRow = (over = {}) => ({ id: 'hd-1', tenantId: 't1', provider: 'zoho_desk', isEnabled: true, region: 'in', orgId: '6001', departmentId: '77', refreshToken: encrypt('zr'), ...over });

describe('helpdeskClient', () => {
  test('freshdeskBase accepts a subdomain or host and refuses anything that could point elsewhere', () => {
    assert.equal(client.freshdeskBase('acme'), 'https://acme.freshdesk.com');
    assert.equal(client.freshdeskBase('https://support.acme.com/'), 'https://support.acme.com');
    // ...and a private address typed in as the "domain" is refused before any request.
    for (const bad of ['', 'acme.com/path?x=1', 'evil.com@internal', 'a b', '127.0.0.1', '10.0.0.5', '169.254.169.254', 'http://192.168.1.10/']) {
      assert.throws(() => client.freshdeskBase(bad), (e) => e.statusCode === 400, bad);
    }
  });

  test('Zoho Desk uses the tenant\'s data-centre host', () => {
    assert.equal(client.deskApiBase('in'), 'https://desk.zoho.in/api/v1');
    assert.equal(client.deskApiBase('eu'), 'https://desk.zoho.eu/api/v1');
    assert.equal(client.deskApiBase('nonsense'), 'https://desk.zoho.com/api/v1');
  });

  test('a Freshdesk ticket is created with Basic auth, as an open chat ticket', async () => {
    const fd = fakeServer([[(m, u) => m === 'POST' && u === 'https://acme.freshdesk.com/api/v2/tickets', () => json(201, { id: 31 })]]);
    const out = await client.createFreshdeskTicket({ domain: 'acme', apiKey: 'k', ticket: { subject: 'S', description: 'D', email: 'p@x.com', tags: ['kgt-orb'] }, fetchImpl: fd.fetchImpl });
    assert.deepEqual(out, { externalId: '31' });
    assert.equal(fd.calls[0].headers.authorization, `Basic ${Buffer.from('k:X').toString('base64')}`);
    assert.deepEqual(fd.calls[0].body, { subject: 'S', description: 'D', email: 'p@x.com', priority: 2, status: 2, source: 7, tags: ['kgt-orb'] });
  });

  test('Freshdesk needs a requester email', async () => {
    await assert.rejects(client.createFreshdeskTicket({ domain: 'acme', apiKey: 'k', ticket: { subject: 'S' }, fetchImpl: async () => json(201, { id: 1 }) }), (e) => e.statusCode === 400);
  });

  test('a Zoho Desk ticket mints a token from the refresh token and sends org + department', async () => {
    const desk = fakeServer([zohoToken, [(m, u) => m === 'POST' && u === 'https://desk.zoho.in/api/v1/tickets', () => json(200, { id: '88' })]]);
    const out = await client.createZohoDeskTicket({ integration: zohoDeskRow(), ticket: { subject: 'S', description: 'D', email: 'p@x.com', contactName: 'Pat' }, fetchImpl: desk.fetchImpl });
    assert.deepEqual(out, { externalId: '88' });
    assert.match(desk.calls[0].url, /^https:\/\/accounts\.zoho\.in\//);
    const create = desk.calls[1];
    assert.equal(create.headers.authorization, 'Zoho-oauthtoken desk-at');
    assert.equal(create.headers.orgId, '6001');
    assert.deepEqual(create.body, { subject: 'S', description: 'D', departmentId: '77', channel: 'Chat', contact: { lastName: 'Pat', email: 'p@x.com' } });
  });

  test('provider errors: 429/5xx retryable, 401/403 auth failures, bodies never echoed', async () => {
    const call = (status) => client.createFreshdeskTicket({ domain: 'acme', apiKey: 'k', ticket: { email: 'p@x.com' }, fetchImpl: async () => json(status, { errors: 'echo of visitor text' }) });
    await assert.rejects(call(429), (e) => e.retryable === true);
    await assert.rejects(call(500), (e) => e.retryable === true);
    await assert.rejects(call(401), (e) => e.authFailure === true && !e.retryable);
    await assert.rejects(call(403), (e) => e.authFailure === true);
    await assert.rejects(call(422), (e) => e.statusCode === 422 && !/echo of visitor text/.test(e.message));
  });
});

describe('helpdeskSettings', () => {
  test('connecting Freshdesk verifies the key first and stores it encrypted', async () => {
    const fd = fakeServer([[(m, u) => m === 'GET' && u.startsWith('https://acme.freshdesk.com/api/v2/tickets'), () => json(200, [])]]);
    const prisma = memoryPrisma();
    assert.deepEqual(await settings.connectHelpdesk('t1', { provider: 'freshdesk', freshdeskDomain: 'acme', apiKey: 'fd-key' }, { prisma, fetchImpl: fd.fetchImpl }), { connected: true, provider: 'freshdesk' });
    assert.notEqual(prisma.db.row.apiKey, 'fd-key');
    assert.equal(decrypt(prisma.db.row.apiKey), 'fd-key');

    const status = await settings.getHelpdeskStatus('t1', { prisma });
    assert.equal(status.connected, true);
    assert.equal(status.freshdeskDomain, 'acme');
    assert.ok(!JSON.stringify(status).includes(prisma.db.row.apiKey) && !JSON.stringify(status).includes('fd-key'));
  });

  test('bad credentials are refused and nothing is stored', async () => {
    const prisma = memoryPrisma();
    await assert.rejects(settings.connectHelpdesk('t1', { provider: 'freshdesk', freshdeskDomain: 'acme', apiKey: 'wrong' }, { prisma, fetchImpl: async () => json(401, {}) }), /Could not verify/);
    assert.equal(prisma.db.row, null);
  });

  test('input validation', async () => {
    const prisma = memoryPrisma();
    await assert.rejects(settings.connectHelpdesk('t1', { provider: 'jira' }, { prisma }), (e) => e.statusCode === 400);
    await assert.rejects(settings.connectHelpdesk('t1', { provider: 'freshdesk', apiKey: 'k' }, { prisma }), /domain is required/);
    await assert.rejects(settings.connectHelpdesk('t1', { provider: 'zoho_desk', region: 'mars', orgId: '1', departmentId: '2', refreshToken: 'r' }, { prisma }), /Unsupported region/);
    delete process.env.ZOHO_CLIENT_ID;
    await assert.rejects(settings.connectHelpdesk('t1', { provider: 'zoho_desk', region: 'in' }, { prisma }), (e) => e.statusCode === 503);
  });

  test('switching to Zoho Desk clears the Freshdesk key', async () => {
    const desk = fakeServer([zohoToken, [(m, u) => m === 'GET' && u.startsWith('https://desk.zoho.in/api/v1/tickets'), () => json(200, { data: [] })]]);
    const prisma = memoryPrisma(freshdeskRow());
    await settings.connectHelpdesk('t1', { provider: 'zoho_desk', region: 'in', orgId: '6001', departmentId: '77', refreshToken: 'zr' }, { prisma, fetchImpl: desk.fetchImpl });
    assert.equal(prisma.db.row.provider, 'zoho_desk');
    assert.equal(prisma.db.row.apiKey, null);
    assert.equal(prisma.db.row.freshdeskDomain, null);
    assert.equal(decrypt(prisma.db.row.refreshToken), 'zr');
  });

  test('turning mirroring off needs a connection; disconnect is idempotent', async () => {
    await assert.rejects(settings.setHelpdeskEnabled('t1', false, { prisma: memoryPrisma() }), (e) => e.statusCode === 404);
    const prisma = memoryPrisma(freshdeskRow());
    assert.deepEqual(await settings.setHelpdeskEnabled('t1', false, { prisma }), { isEnabled: false });
    assert.equal(prisma.db.row.isEnabled, false);
    await settings.disconnectHelpdesk('t1', { prisma });
    await settings.disconnectHelpdesk('t1', { prisma });
    assert.equal(prisma.db.row, null);
  });
});

describe('helpdeskSync: createHelpdeskTicket', () => {
  test('the payload carries the reason, the visitor\'s message, the ETA and the transcript', () => {
    const p = buildPayload(TICKET);
    assert.match(p.subject, /^Visitor asked to talk to a person — My order #55/);
    assert.match(p.description, /Reason: Visitor asked to talk to a person/);
    assert.match(p.description, /within 1 business day/);
    assert.match(p.description, /Visitor: Where is my order\?\nAssistant: Let me connect you\./);
    assert.deepEqual(p.tags, ['kgt-orb', 'support', 'human_request']);
    assert.equal(p.email, 'pat@example.com');
  });

  test('pushes to Freshdesk, logs SUCCESS and mirrors the external id onto the ticket', async () => {
    const fd = fakeServer([[(m, u) => m === 'POST' && u.endsWith('/api/v2/tickets'), () => json(201, { id: 4001 })]]);
    const prisma = memoryPrisma(freshdeskRow());
    const r = await createHelpdeskTicket({ tenantId: 't1', ticket: TICKET }, { prisma, fetchImpl: fd.fetchImpl });
    assert.deepEqual(r, { synced: true, provider: 'freshdesk', externalTicketId: '4001' });
    assert.equal(fd.calls[0].headers.authorization, `Basic ${Buffer.from('fd-key:X').toString('base64')}`);
    assert.equal(prisma.db.logs[0].status, 'SUCCESS');
    assert.deepEqual(prisma.db.tickets['tk-1'], { helpdeskProvider: 'freshdesk', helpdeskTicketId: '4001' });
  });

  test('pushes to Zoho Desk', async () => {
    const desk = fakeServer([zohoToken, [(m, u) => m === 'POST' && u === 'https://desk.zoho.in/api/v1/tickets', () => json(200, { id: 'Z9' })]]);
    const prisma = memoryPrisma(zohoDeskRow());
    const r = await createHelpdeskTicket({ tenantId: 't1', ticket: TICKET }, { prisma, fetchImpl: desk.fetchImpl });
    assert.equal(r.externalTicketId, 'Z9');
  });

  test('retries a 5xx, then succeeds', async () => {
    let n = 0;
    const prisma = memoryPrisma(freshdeskRow());
    const r = await createHelpdeskTicket({ tenantId: 't1', ticket: TICKET }, { prisma, fetchImpl: async () => (++n < 3 ? json(503, {}) : json(201, { id: 5 })) });
    assert.equal(r.synced, true);
    assert.equal(prisma.db.logs[0].attempts, 2);
  });

  test('a failure is logged FAILED and returned, never thrown', async () => {
    const prisma = memoryPrisma(freshdeskRow());
    const r = await createHelpdeskTicket({ tenantId: 't1', ticket: TICKET }, { prisma, fetchImpl: async () => json(401, {}) });
    assert.equal(r.synced, false);
    assert.equal(prisma.db.logs[0].status, 'FAILED');
    assert.equal(prisma.db.tickets['tk-1'], undefined);
  });

  test('Freshdesk without a contact email yet is SKIPPED (retried when the email arrives)', async () => {
    const prisma = memoryPrisma(freshdeskRow());
    const r = await createHelpdeskTicket({ tenantId: 't1', ticket: { ...TICKET, contactEmail: null } }, { prisma, fetchImpl: async () => { throw new Error('no call'); } });
    assert.deepEqual(r, { skipped: 'no-contact-email' });
    assert.equal(prisma.db.logs[0].status, 'SKIPPED');
  });

  test('skips: kill switch, already mirrored, no or disabled integration, unconfigured Zoho app', async () => {
    const noCall = async () => { throw new Error('no call'); };
    process.env.HELPDESK_SYNC_ENABLED = 'false';
    assert.deepEqual(await createHelpdeskTicket({ tenantId: 't1', ticket: TICKET }, { prisma: memoryPrisma(freshdeskRow()), fetchImpl: noCall }), { skipped: 'disabled' });
    delete process.env.HELPDESK_SYNC_ENABLED;
    assert.deepEqual(await createHelpdeskTicket({ tenantId: 't1', ticket: { ...TICKET, helpdeskTicketId: '1' } }, { prisma: memoryPrisma(freshdeskRow()), fetchImpl: noCall }), { skipped: 'already-synced' });
    assert.deepEqual(await createHelpdeskTicket({ tenantId: 't1', ticket: TICKET }, { prisma: memoryPrisma(), fetchImpl: noCall }), { skipped: 'no-integration' });
    assert.deepEqual(await createHelpdeskTicket({ tenantId: 't1', ticket: TICKET }, { prisma: memoryPrisma(freshdeskRow({ isEnabled: false })), fetchImpl: noCall }), { skipped: 'no-integration' });
    delete process.env.ZOHO_CLIENT_SECRET;
    assert.deepEqual(await createHelpdeskTicket({ tenantId: 't1', ticket: TICKET }, { prisma: memoryPrisma(zohoDeskRow()), fetchImpl: noCall }), { skipped: 'unconfigured' });
  });
});
