const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

// POST /api/v1/webhooks/hubspot: a HubSpot contact status change mirrors onto
// the matching Lead. The company's own Private App posts to the Target URL it
// was shown (webhookPath), which names the company and carries ITS OWN token;
// KGT has no HubSpot app and no app secret. Events from any other portal than
// the one the company connected are ignored. Prisma's tables are in-memory.

process.env.CRM_WEBHOOK_RATE_LIMIT_MAX = '50';

const prisma = require('../../src/lib/prisma');
const { resetStore } = require('../../src/lib/sharedStore');
const webhookRouter = require('../../src/routes/crmWebhook.routes');
const { hubspotWebhookToken, zohoWebhookToken } = require('../../src/services/crm/zohoWebhookToken');

const SECRET = 'platform-secret-for-derivation';
const TENANTS = { acme: { id: 't1', slug: 'acme' }, bravo: { id: 't2', slug: 'bravo' } };
let server, base, leads, integrations;

before(async () => {
  process.env.ZOHO_WEBHOOK_SECRET = SECRET;
  prisma.tenant.findUnique = async ({ where }) => TENANTS[where.slug] || null;
  prisma.tenantCRMIntegration.findUnique = async ({ where }) => integrations[where.tenantId] || null;
  prisma.lead.findFirst = async ({ where }) => leads.find((l) => Object.entries(where).every(([k, v]) => l[k] === v)) || null;
  prisma.lead.update = async ({ where, data }) => Object.assign(leads.find((l) => l.id === where.id), data);
  prisma.cRMSyncLog = { create: async () => ({ id: 'log-1' }) };

  const app = express();
  app.use(express.json());
  app.use('/api/v1/webhooks', webhookRouter);
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); delete process.env.ZOHO_WEBHOOK_SECRET; });
beforeEach(() => {
  resetStore();
  integrations = {
    t1: { provider: 'HUBSPOT', portalId: '111', authMode: 'token' },
    t2: { provider: 'HUBSPOT', portalId: '222', authMode: 'token' }
  };
  leads = [
    { id: 'L1', tenantId: 't1', crmProvider: 'HUBSPOT', crmRecordId: '9001', status: 'NEW' },
    { id: 'L2', tenantId: 't2', crmProvider: 'HUBSPOT', crmRecordId: '9001', status: 'NEW' }
  ];
});

const event = (over = {}) => ({ portalId: 111, objectId: 9001, propertyName: 'hs_lead_status', propertyValue: 'IN_PROGRESS', subscriptionType: 'contact.propertyChange', ...over });
function post(events, { slug = 'acme', token = hubspotWebhookToken('t1'), header = false } = {}) {
  const qs = new URLSearchParams({ ...(slug ? { tenant: slug } : {}), ...(token && !header ? { token } : {}) });
  return fetch(`${base}/api/v1/webhooks/hubspot?${qs}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(header ? { 'x-hubspot-webhook-token': token } : {}) },
    body: JSON.stringify(events)
  });
}

describe('POST /webhooks/hubspot', () => {
  test('the company\'s own token updates only that company\'s lead', async () => {
    const res = await post([event()]);
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.updated, 1);
    assert.equal(leads[0].status, 'CONTACTED');
    assert.equal(leads[1].status, 'NEW');
  });

  test('the token is accepted in a header too', async () => {
    assert.equal((await (await post([event()], { header: true })).json()).updated, 1);
  });

  test('a wrong token, the platform secret, a Zoho token, no company or another company\'s token: 401', async () => {
    for (const opts of [
      { token: 'nope' }, { token: SECRET }, { token: zohoWebhookToken('t1') }, { slug: null }, { slug: 'bravo' }, { token: null }
    ]) {
      resetStore();
      // eslint-disable-next-line no-await-in-loop
      const res = await post([event()], opts);
      assert.equal(res.status, 401, JSON.stringify(opts));
    }
    assert.equal(leads[0].status, 'NEW');
    assert.equal(leads[1].status, 'NEW');
  });

  test('events from another portal than the one connected are ignored', async () => {
    const body = await (await post([event({ portalId: 222 })])).json();
    assert.equal(body.updated, 0);
    assert.equal(leads[1].status, 'NEW');
  });

  test('not connected, Zoho in the slot, or an old KGT-app row: acknowledged, nothing applied', async () => {
    for (const integ of [null, { provider: 'ZOHO', authMode: 'self_client' }, { provider: 'HUBSPOT', portalId: '111', authMode: 'oauth' }]) {
      integrations.t1 = integ;
      resetStore();
      // eslint-disable-next-line no-await-in-loop
      const body = await (await post([event()])).json();
      assert.equal(body.reason, 'hubspot-not-connected');
    }
    assert.equal(leads[0].status, 'NEW');
  });

  test('other properties and incomplete events are acknowledged, not applied; an empty batch is fine', async () => {
    const body = await (await post([event({ propertyName: 'firstname' }), event({ objectId: null }), event({ propertyValue: '' })])).json();
    assert.equal(body.processed, 3);
    assert.equal(body.updated, 0);
    resetStore();
    assert.deepEqual(await (await post([])).json(), { ok: true, processed: 0 });
  });

  test('without ZOHO_WEBHOOK_SECRET configured the endpoint refuses (503)', async () => {
    delete process.env.ZOHO_WEBHOOK_SECRET;
    try {
      assert.equal((await post([event()], { token: 'x' })).status, 503);
    } finally { process.env.ZOHO_WEBHOOK_SECRET = SECRET; }
  });
});
