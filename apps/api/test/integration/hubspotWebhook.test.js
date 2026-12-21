const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const express = require('express');

// POST /api/v1/webhooks/hubspot: a HubSpot contact status change mirrors onto
// the matching Lead, but only when the request is signed with the app's client
// secret (v1: SHA256(secret + raw body)) or carries the shared token. Each event
// is routed to a tenant by portalId, so one portal can never touch another
// tenant's leads. Prisma's tables are in-memory stand-ins.

process.env.CRM_WEBHOOK_RATE_LIMIT_MAX = '50';

const prisma = require('../../src/lib/prisma');
const { resetStore } = require('../../src/lib/sharedStore');
const webhookRouter = require('../../src/routes/crmWebhook.routes');

const CLIENT_SECRET = 'hub-client-secret';
let server, base, leads, integrations;

before(async () => {
  prisma.tenantCRMIntegration.findFirst = async ({ where }) => integrations.find((i) => i.provider === where.provider && i.portalId === where.portalId) || null;
  prisma.lead.findFirst = async ({ where }) => leads.find((l) => Object.entries(where).every(([k, v]) => l[k] === v)) || null;
  prisma.lead.update = async ({ where, data }) => Object.assign(leads.find((l) => l.id === where.id), data);
  prisma.cRMSyncLog = { create: async () => ({ id: 'log-1' }) };

  // The same raw-body capture as src/app.js: the signature covers the exact bytes.
  const app = express();
  app.use(express.json({ verify: (req, _res, buf) => { if (req.originalUrl.startsWith('/api/v1/webhooks/')) req.rawBody = buf; } }));
  app.use('/api/v1/webhooks', webhookRouter);
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
beforeEach(() => {
  resetStore();
  process.env.HUBSPOT_CLIENT_SECRET = CLIENT_SECRET;
  delete process.env.HUBSPOT_WEBHOOK_SECRET;
  integrations = [
    { tenantId: 't1', provider: 'HUBSPOT', portalId: '111' },
    { tenantId: 't2', provider: 'HUBSPOT', portalId: '222' }
  ];
  leads = [
    { id: 'L1', tenantId: 't1', crmProvider: 'HUBSPOT', crmRecordId: '9001', status: 'NEW' },
    { id: 'L2', tenantId: 't2', crmProvider: 'HUBSPOT', crmRecordId: '9001', status: 'NEW' }
  ];
});

const sign = (raw) => crypto.createHash('sha256').update(CLIENT_SECRET + raw).digest('hex');
function post(events, { signature, token } = {}) {
  const raw = JSON.stringify(events);
  return fetch(`${base}/api/v1/webhooks/hubspot`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(signature !== undefined ? { 'x-hubspot-signature': signature } : { 'x-hubspot-signature': sign(raw) }),
      ...(token ? { 'x-hubspot-webhook-token': token } : {})
    },
    body: raw
  }).then(async (r) => ({ status: r.status, body: await r.json() }));
}
const statusEvent = (over = {}) => ({ portalId: 111, objectId: 9001, propertyName: 'hs_lead_status', propertyValue: 'IN_PROGRESS', subscriptionType: 'contact.propertyChange', ...over });

describe('HubSpot webhook', () => {
  test('a signed status change updates only the lead of the portal\'s tenant', async () => {
    const r = await post([statusEvent()]);
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.processed, r.body.updated], [1, 1]);
    assert.equal(leads.find((l) => l.id === 'L1').status, 'CONTACTED');
    assert.equal(leads.find((l) => l.id === 'L2').status, 'NEW'); // same record id, other portal
  });

  test('a bad signature is 401 and changes nothing', async () => {
    const r = await post([statusEvent()], { signature: 'deadbeef' });
    assert.equal(r.status, 401);
    assert.equal(leads[0].status, 'NEW');
  });

  test('a missing signature is 401', async () => {
    const r = await post([statusEvent()], { signature: '' });
    assert.equal(r.status, 401);
  });

  test('nothing configured to verify against is 503, never trusted', async () => {
    delete process.env.HUBSPOT_CLIENT_SECRET;
    const r = await post([statusEvent()]);
    assert.equal(r.status, 503);
    assert.equal(leads[0].status, 'NEW');
  });

  test('the shared token is accepted as an alternative', async () => {
    process.env.HUBSPOT_WEBHOOK_SECRET = 'shared-token';
    const r = await post([statusEvent()], { signature: 'wrong', token: 'shared-token' });
    assert.equal(r.status, 200);
    assert.equal(r.body.updated, 1);
  });

  test('unknown portals, other properties and incomplete events are acknowledged, not applied', async () => {
    const r = await post([
      statusEvent({ portalId: 999 }),
      statusEvent({ propertyName: 'firstname' }),
      statusEvent({ propertyValue: '' }),
      statusEvent({ propertyName: 'lifecyclestage', propertyValue: 'customer' })
    ]);
    assert.equal(r.status, 200);
    assert.equal(r.body.processed, 4);
    assert.equal(r.body.updated, 1);
    assert.equal(leads[0].status, 'CONTACTED');
  });

  test('an empty batch is fine', async () => {
    const r = await post([]);
    assert.deepEqual([r.status, r.body.processed], [200, 0]);
  });
});
