const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'test-encryption-key-for-crm';

const { syncTicketToCrm } = require('../../src/services/crm/crmContact');

// A support ticket's visitor mirrored into the tenant's CRM as a contact, run
// against fake HubSpot and Zoho servers (fetchImpl): the exact request each
// provider receives, and that every failure stays a logged result, never a throw.

const tenant = { id: 't1', slug: 'northwind' };
const ticket = { id: 'tk1', contactEmail: 'pat@example.com', visitorName: 'Pat Lee', contactPhone: '+1 555 0100', source: 'support_form' };
const getToken = async ({ integration }) => ({
  accessToken: 'tok', apiDomain: integration.provider === 'HUBSPOT' ? 'https://hub.test' : 'https://zoho.test'
});
// The company's own key on the row: a HubSpot token or a Zoho Self Client.
const ownKey = (integration) => (integration ? { authMode: integration.provider === 'HUBSPOT' ? 'token' : 'self_client', ...integration } : integration);
const prismaWith = (integration) => ({ tenantCRMIntegration: { findUnique: async () => ownKey(integration), updateMany: async () => ({ count: 1 }) } });

function fakeServer(reply) {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, method: opts.method, headers: opts.headers, body: opts.body ? JSON.parse(opts.body) : null });
    const { status = 200, json } = reply(url);
    return { status, json: async () => json };
  };
  return { calls, fetchImpl };
}

let prevFlag;
beforeEach(() => { prevFlag = process.env.CRM_SYNC_ENABLED; process.env.CRM_SYNC_ENABLED = 'true'; });
afterEach(() => { if (prevFlag === undefined) delete process.env.CRM_SYNC_ENABLED; else process.env.CRM_SYNC_ENABLED = prevFlag; });

test('HubSpot: one upsert keyed on email with name and phone, and no lifecycle stage', async () => {
  const hub = fakeServer(() => ({ json: { results: [{ id: '901', new: true }] } }));
  const out = await syncTicketToCrm({ tenant, ticket }, {
    prisma: prismaWith({ provider: 'HUBSPOT', isEnabled: true, fieldMapping: {} }), fetchImpl: hub.fetchImpl, getToken
  });
  assert.deepEqual(out, { synced: true, crmRecordId: '901', created: true });
  assert.equal(hub.calls.length, 1);
  const [call] = hub.calls;
  assert.equal(call.method, 'POST');
  assert.match(call.url, /^https:\/\/hub\.test\/.*\/objects\/contacts\/batch\/upsert$/);
  assert.equal(call.headers.authorization, 'Bearer tok');
  const [input] = call.body.inputs;
  assert.equal(input.idProperty, 'email');
  assert.equal(input.id, 'pat@example.com');
  assert.equal(input.properties.email, 'pat@example.com');
  assert.equal(input.properties.phone, '+1 555 0100');
  assert.ok(Object.values(input.properties).includes('Pat Lee'));
  // A support visitor is usually a customer: never demote them to "lead".
  assert.equal('lifecyclestage' in input.properties, false);
});

test('HubSpot: an existing contact is updated, not duplicated', async () => {
  const hub = fakeServer(() => ({ json: { results: [{ id: '42', new: false }] } }));
  const out = await syncTicketToCrm({ tenant, ticket }, {
    prisma: prismaWith({ provider: 'HUBSPOT', isEnabled: true }), fetchImpl: hub.fetchImpl, getToken
  });
  assert.deepEqual(out, { synced: true, crmRecordId: '42', created: false });
});

test('Zoho: one upsert to Contacts (not the sales Leads pipeline), deduped on email and phone', async () => {
  const zoho = fakeServer(() => ({ json: { data: [{ code: 'SUCCESS', action: 'insert', details: { id: '7001' } }] } }));
  const out = await syncTicketToCrm({ tenant, ticket }, {
    prisma: prismaWith({ provider: 'ZOHO', isEnabled: true, fieldMapping: {} }), fetchImpl: zoho.fetchImpl, getToken
  });
  assert.deepEqual(out, { synced: true, crmRecordId: '7001', created: true });
  assert.equal(zoho.calls.length, 1);
  const [call] = zoho.calls;
  // Contacts, never Leads: a support visitor must not land in the sales pipeline
  // (crmContact.js's contract, and symmetric with the HubSpot Contacts path above).
  assert.match(call.url, /^https:\/\/zoho\.test\/crm\/v\d+\/Contacts\/upsert$/);
  assert.doesNotMatch(call.url, /\/Leads\//);
  assert.equal(call.headers.authorization, 'Zoho-oauthtoken tok');
  const [row] = call.body.data;
  assert.equal(row.Email, 'pat@example.com');
  assert.equal(row.Last_Name, 'Pat Lee');
  assert.equal(row.Phone, '+1 555 0100');
  assert.deepEqual(call.body.duplicate_check_fields, ['Email', 'Phone']);
});

test('nothing is sent when sync is off, there is no email, or no enabled integration', async () => {
  const srv = fakeServer(() => ({ json: {} }));
  const deps = { fetchImpl: srv.fetchImpl, getToken };

  process.env.CRM_SYNC_ENABLED = 'false';
  assert.deepEqual(await syncTicketToCrm({ tenant, ticket }, { ...deps, prisma: prismaWith({ provider: 'HUBSPOT', isEnabled: true }) }), { skipped: 'disabled' });
  process.env.CRM_SYNC_ENABLED = 'true';

  assert.deepEqual(await syncTicketToCrm({ tenant, ticket: { ...ticket, contactEmail: null } }, { ...deps, prisma: prismaWith({ provider: 'HUBSPOT', isEnabled: true }) }), { skipped: 'no-email' });
  assert.deepEqual(await syncTicketToCrm({ tenant, ticket }, { ...deps, prisma: prismaWith(null) }), { skipped: 'no-integration' });
  assert.deepEqual(await syncTicketToCrm({ tenant, ticket }, { ...deps, prisma: prismaWith({ provider: 'ZOHO', isEnabled: false }) }), { skipped: 'no-integration' });
  assert.deepEqual(await syncTicketToCrm({ tenant, ticket }, { ...deps, prisma: prismaWith({ provider: 'ZOHO', isEnabled: true, authMode: 'oauth' }) }), { skipped: 'needs_reconnect' });
  const broken = { tenantCRMIntegration: { findUnique: async () => { throw new Error('db down'); } } };
  assert.deepEqual(await syncTicketToCrm({ tenant, ticket }, { ...deps, prisma: broken }), { skipped: 'lookup-failed' });
  assert.equal(srv.calls.length, 0);
});

test('a CRM that is down, rejects the request or the token never throws into ticket filing', async () => {
  const integration = { provider: 'HUBSPOT', isEnabled: true };
  for (const reply of [() => ({ status: 503, json: {} }), () => ({ status: 400, json: { category: 'VALIDATION_ERROR' } }), () => ({ json: { results: [] } })]) {
    const srv = fakeServer(reply);
    // eslint-disable-next-line no-await-in-loop
    const out = await syncTicketToCrm({ tenant, ticket }, { prisma: prismaWith(integration), fetchImpl: srv.fetchImpl, getToken });
    assert.equal(out.synced, false);
    assert.ok(out.error);
    assert.doesNotMatch(out.error, /pat@example\.com/); // no visitor data in the logged error
  }
  const badToken = async () => { throw new Error('refresh token revoked'); };
  const out = await syncTicketToCrm({ tenant, ticket }, { prisma: prismaWith({ provider: 'ZOHO', isEnabled: true }), fetchImpl: fakeServer(() => ({ json: {} })).fetchImpl, getToken: badToken });
  assert.deepEqual(out, { synced: false, error: 'refresh token revoked' });
});
