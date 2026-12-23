const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'test-encryption-key-for-crm';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret';

const prisma = require('../../src/lib/prisma');
const { resetStore } = require('../../src/lib/sharedStore');
const workspaceRouter = require('../../src/routes/tenantWorkspace.routes');

// The integration routes of the workspace router, bring your own key: what a
// company user gets back (status, plain-words errors with a code, the audit
// trail) and what KGT staff get (403 company_only, on every integration path).
// The tables are in-memory stubs; nothing reaches a provider.

const TENANT_ID = 'tenant-crm';
let crmRow, helpdeskRow, events, server, base, staffServer, staffBase;

function mount(actor) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.tenant = { id: TENANT_ID, slug: 'acme' };
    req.actor = actor;
    if (actor === 'client') req.tenantUser = { email: 'owner@acme.test' };
    next();
  });
  app.use('/', workspaceRouter);
  return app;
}

before(async () => {
  prisma.tenantCRMIntegration = {
    findUnique: async () => crmRow,
    upsert: async ({ update, create }) => { crmRow = crmRow ? { ...crmRow, ...update } : { id: 'i', ...create }; return crmRow; },
    deleteMany: async ({ where }) => { const n = crmRow && crmRow.provider === where.provider ? 1 : 0; if (n) crmRow = null; return { count: n }; }
  };
  prisma.cRMSyncLog = { findMany: async () => [] };
  prisma.tenantHelpdeskIntegration = { findUnique: async () => helpdeskRow, deleteMany: async () => { helpdeskRow = null; return { count: 1 }; } };
  prisma.helpdeskSyncLog = { findMany: async () => [] };
  prisma.integrationEvent = {
    create: async ({ data }) => { events.push({ id: `${events.length}`, createdAt: new Date(), ...data }); return data; },
    findMany: async () => events.slice().reverse()
  };

  await new Promise((resolve) => { server = mount('client').listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
  await new Promise((resolve) => { staffServer = mount('operator').listen(0, resolve); });
  staffBase = `http://127.0.0.1:${staffServer.address().port}`;
});
after(() => { server.close(); staffServer.close(); });
beforeEach(() => { resetStore(); crmRow = null; helpdeskRow = null; events = []; });

const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });

describe('Zoho CRM routes', () => {
  test('GET /crm reports not connected with the setup facts', async () => {
    const body = await (await fetch(`${base}/crm`)).json();
    assert.equal(body.connected, false);
    assert.equal(body.status, 'not_connected');
    assert.equal(body.provider, 'ZOHO');
    assert.ok(body.regions.includes('in'));
    assert.match(body.scopeString, /ZohoCRM/);
  });

  test('a badly shaped Self Client is a 400 with a code, and the attempt is on the activity list', async () => {
    const res = await post(`${base}/crm/connect`, { clientId: 'nope', clientSecret: 'x', code: 'y', region: 'in' });
    const body = await res.json();
    assert.equal(res.status, 400);
    assert.equal(body.code, 'invalid_format');
    assert.equal(crmRow, null);
    assert.equal(events[0].action, 'connect_failed');
    assert.equal(events[0].actorEmail, 'owner@acme.test');
  });

  test('an unknown region is invalid_region', async () => {
    const body = await (await post(`${base}/crm/connect`, { region: 'mars' })).json();
    assert.equal(body.code, 'invalid_region');
  });

  test('disconnect removes the connection and records it', async () => {
    crmRow = { id: 'i', provider: 'ZOHO', authMode: 'oauth', region: 'in', refreshToken: 'cipher', isEnabled: true };
    const body = await (await post(`${base}/crm/disconnect`)).json();
    assert.equal(body.connected, false);
    assert.equal(crmRow, null);
    assert.equal(events[0].action, 'disconnected');
  });
});

describe('HubSpot routes', () => {
  test('connecting HubSpot while Zoho holds the slot is a 409 crm_slot_taken', async () => {
    crmRow = { id: 'i', provider: 'ZOHO', authMode: 'self_client' };
    const res = await post(`${base}/crm/hubspot/connect`, { token: ['pat', 'na1', '11111111-2222-3333-4444-555555555555'].join('-') });
    const body = await res.json();
    assert.equal(res.status, 409);
    assert.equal(body.code, 'crm_slot_taken');
  });

  test('a token that is not one is invalid_format; GET shows blockedBy', async () => {
    assert.equal((await (await post(`${base}/crm/hubspot/connect`, { token: 'hello' })).json()).code, 'invalid_format');
    crmRow = { id: 'i', provider: 'ZOHO', authMode: 'self_client' };
    assert.equal((await (await fetch(`${base}/crm/hubspot`)).json()).blockedBy, 'ZOHO');
  });
});

describe('helpdesk and activity routes', () => {
  test('an unknown helpdesk is invalid_provider; turning sending off with none connected is not_connected', async () => {
    assert.equal((await (await post(`${base}/helpdesk/connect`, { provider: 'zendesk' })).json()).code, 'invalid_provider');
    const res = await fetch(`${base}/helpdesk`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ isEnabled: false }) });
    assert.equal(res.status, 404);
    assert.equal((await res.json()).code, 'not_connected');
  });

  test('activity: an unknown integration or a bad cursor is a 400 with a code', async () => {
    assert.equal((await (await fetch(`${base}/integrations/activity?integration=salesforce`)).json()).code, 'invalid_integration');
    assert.equal((await (await fetch(`${base}/integrations/activity?cursor=garbage`)).json()).code, 'invalid_cursor');
    const ok = await (await fetch(`${base}/integrations/activity`)).json();
    assert.deepEqual(ok.items, []);
    assert.equal(ok.nextCursor, null);
  });
});

describe('KGT staff are refused on every integration path', () => {
  test('403 company_only, and nothing is read or changed', async () => {
    crmRow = { id: 'i', provider: 'ZOHO', authMode: 'self_client', region: 'in' };
    for (const [method, path] of [
      ['GET', '/crm'], ['POST', '/crm/connect'], ['POST', '/crm/disconnect'],
      ['GET', '/crm/hubspot'], ['POST', '/crm/hubspot/connect'],
      ['GET', '/helpdesk'], ['POST', '/helpdesk/connect'], ['PATCH', '/helpdesk'],
      ['GET', '/sheets-sync'], ['POST', '/sheets-sync/script'], ['POST', '/sheets-sync/connect'],
      ['GET', '/integrations/activity'],
      ['GET', '/email-connection'], ['POST', '/email-connection/connect'], ['POST', '/email-connection/disconnect']
    ]) {
      // eslint-disable-next-line no-await-in-loop
      const res = await fetch(`${staffBase}${path}`, { method, headers: { 'content-type': 'application/json' }, body: method === 'GET' ? undefined : '{}' });
      assert.equal(res.status, 403, `${method} ${path}`);
      // eslint-disable-next-line no-await-in-loop
      assert.equal((await res.json()).code, 'company_only');
    }
    assert.equal(crmRow.provider, 'ZOHO');
    assert.equal(events.length, 0);
  });
});
