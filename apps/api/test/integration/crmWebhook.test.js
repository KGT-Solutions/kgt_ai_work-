const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

// Pin a small per-IP limit BEFORE the router is required, so its limiter picks
// it up at import. 5/min keeps the functional tests (each resets the store, ≤2
// posts) comfortably under the cap, while the dedicated test can exceed it fast.
process.env.CRM_WEBHOOK_RATE_LIMIT_MAX = '5';

const prisma = require('../../src/lib/prisma');
const { resetStore } = require('../../src/lib/sharedStore');
const webhookRouter = require('../../src/routes/crmWebhook.routes');
const { zohoWebhookToken, hubspotWebhookToken } = require('../../src/services/crm/zohoWebhookToken');

// POST /api/v1/webhooks/zoho: an inbound Zoho status change mirrors onto the
// matching Lead. Only a company's OWN token is accepted, with that company
// named; KGT's platform secret is never a master key. Prisma's tables are
// in-memory stand-ins honouring the route's where/orderBy.

const SECRET = 'wh-secret-123';
let server, base, leads, updates, integrations;

const matches = (row, where) => Object.entries(where).every(([k, v]) => {
  if (k === 'tenantId' && v === undefined) return true;
  return row[k] === v;
});
const TENANTS = { acme: { id: 't1', slug: 'acme' }, bravo: { id: 't2', slug: 'bravo' } };

before(async () => {
  process.env.ZOHO_WEBHOOK_SECRET = SECRET;
  prisma.lead.findFirst = async ({ where, orderBy }) => {
    let list = leads.filter((r) => matches(r, where));
    if (orderBy?.createdAt === 'desc') list = list.sort((a, b) => b.createdAt - a.createdAt);
    return list[0] || null;
  };
  prisma.lead.update = async ({ where, data }) => { updates.push({ id: where.id, ...data }); return Object.assign(leads.find((l) => l.id === where.id), data); };
  prisma.tenant.findUnique = async ({ where }) => TENANTS[where.slug] || null;
  prisma.tenantCRMIntegration.findUnique = async ({ where }) => integrations[where.tenantId] || null;
  prisma.cRMSyncLog = { create: async () => ({ id: 'log-1' }) };

  const app = express();
  app.use(express.json());
  app.use('/api/v1/webhooks', webhookRouter);
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); delete process.env.ZOHO_WEBHOOK_SECRET; delete process.env.CRM_WEBHOOK_RATE_LIMIT_MAX; });

beforeEach(() => {
  resetStore(); // fresh rate-limit window per test, so they don't share a budget
  updates = [];
  integrations = {
    t1: { provider: 'ZOHO', authMode: 'self_client' },
    t2: { provider: 'ZOHO', authMode: 'self_client' }
  };
  leads = [
    { id: 'lead-1', tenantId: 't1', email: 'ana@x.com', crmProvider: 'ZOHO', crmRecordId: 'z-1', status: 'NEW', createdAt: new Date(2) },
    { id: 'lead-2', tenantId: 't1', email: 'ana@x.com', crmProvider: null, crmRecordId: null, status: 'NEW', createdAt: new Date(5) },
    { id: 'lead-9', tenantId: 't2', email: 'bo@bravo.com', crmProvider: 'ZOHO', crmRecordId: 'z-9', status: 'NEW', createdAt: new Date(9) }
  ];
});

const ACME = () => zohoWebhookToken('t1');
const post = (body, { token = ACME(), header = true, qs = '?tenant=acme' } = {}) => fetch(`${base}/api/v1/webhooks/zoho${qs}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(header && token ? { 'x-zoho-webhook-token': token } : {}) },
  body: JSON.stringify(body)
});

describe('POST /webhooks/zoho', () => {
  test('the company\'s own token updates the matching lead by CRM id', async () => {
    const res = await post({ id: 'z-1', Lead_Status: 'Converted' });
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.updated, true);
    assert.equal(body.status, 'CONTACTED');
    assert.deepEqual(updates, [{ id: 'lead-1', status: 'CONTACTED' }]);
  });

  test('the token and company can both be in the address (statusWebhookPath)', async () => {
    const res = await post({ id: 'z-1', status: 'Contacted' }, { header: false, qs: `?tenant=acme&token=${ACME()}` });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).updated, true);
  });

  test('KGT\'s own platform secret is never accepted — with or without a company named', async () => {
    for (const qs of ['', '?tenant=acme', '?tenant=bravo']) {
      resetStore();
      // eslint-disable-next-line no-await-in-loop
      const res = await post({ id: 'z-9', status: 'Converted' }, { token: SECRET, qs });
      assert.equal(res.status, 401, qs);
    }
    assert.equal(updates.length, 0);
  });

  test('a wrong token, no company, an unknown company or two different companies: 401, nothing changed', async () => {
    for (const [body, opts] of [
      [{ id: 'z-1', status: 'Converted' }, { token: 'nope' }],
      [{ id: 'z-1', status: 'Converted' }, { qs: '' }],
      [{ id: 'z-1', status: 'Converted' }, { qs: '?tenant=ghost' }],
      [{ id: 'z-1', status: 'Converted', tenant: 'bravo' }, { qs: '?tenant=acme' }],
      [{ id: 'z-1', status: 'Converted' }, { token: null }]
    ]) {
      resetStore();
      // eslint-disable-next-line no-await-in-loop
      const res = await post(body, opts);
      assert.equal(res.status, 401, JSON.stringify(opts));
    }
    assert.equal(updates.length, 0);
  });

  test('one company\'s token never reaches another company\'s leads', async () => {
    const cross = await post({ id: 'z-9', status: 'Converted' }, { qs: '?tenant=bravo' });
    assert.equal(cross.status, 401);
    // acme's token naming itself, with bravo's record id: the lookup stays inside acme.
    const scoped = await post({ id: 'z-9', status: 'Converted' });
    assert.equal(scoped.status, 200);
    assert.equal((await scoped.json()).updated, false);
    assert.equal(updates.length, 0, 'bravo\'s lead is untouched');
  });

  test('a HubSpot token never works on the Zoho webhook', async () => {
    const res = await post({ id: 'z-1', status: 'Converted' }, { token: hubspotWebhookToken('t1') });
    assert.equal(res.status, 401);
  });

  test('nothing changes unless the company is connected to Zoho with its own Self Client', async () => {
    for (const integ of [null, { provider: 'HUBSPOT', authMode: 'token' }, { provider: 'ZOHO', authMode: 'oauth' }]) {
      integrations.t1 = integ;
      resetStore();
      // eslint-disable-next-line no-await-in-loop
      const body = await (await post({ id: 'z-1', status: 'Converted' })).json();
      assert.equal(body.reason, 'zoho-not-connected');
    }
    assert.equal(updates.length, 0);
  });

  test('an unmapped status and missing fields are acknowledged, not errored', async () => {
    assert.equal((await (await post({ id: 'z-1', status: 'Some Pipeline Stage' })).json()).reason, 'unmapped-status');
    resetStore();
    assert.equal((await (await post({ status: 'Contacted' })).json()).reason, 'no-record-identifier');
    resetStore();
    assert.equal((await (await post({ id: 'z-1' })).json()).reason, 'no-status');
    assert.equal(updates.length, 0);
  });

  test('the email fallback stays inside the company', async () => {
    const body = await (await post({ email: 'bo@bravo.com', status: 'Contacted' })).json();
    assert.equal(body.updated, false);
    assert.equal(updates.length, 0);
  });

  test('without ZOHO_WEBHOOK_SECRET configured the endpoint refuses (503)', async () => {
    delete process.env.ZOHO_WEBHOOK_SECRET;
    try {
      const res = await post({ id: 'z-1', status: 'Converted' }, { token: 'x' });
      assert.equal(res.status, 503);
    } finally { process.env.ZOHO_WEBHOOK_SECRET = SECRET; }
  });

  test('rate-limits high-frequency requests per IP, before any token check', async () => {
    const codes = [];
    for (let i = 0; i < 7; i++) {
      // eslint-disable-next-line no-await-in-loop
      const res = await post({ id: 'z-1', status: 'Converted' }, { token: 'nope' });
      codes.push(res.status);
    }
    assert.ok(codes.filter((c) => c === 401).length <= 5, 'at most MAX attempts reach the token check');
    assert.ok(codes.includes(429), 'the limiter returns 429 once the per-IP window is exceeded');
    assert.equal(updates.length, 0);
  });
});
