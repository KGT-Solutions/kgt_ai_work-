const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'test-encryption-key-for-crm';

const crmSettings = require('../../src/services/crm/crmSettings');
const { unseal, seal } = require('../../src/services/shared/byokCredentials');

// services/crm/crmSettings.js: Zoho CRM connected with the company's OWN Self
// Client. The CRM table is an in-memory stub; Zoho is a fetch stub.

const CLIENT_ID = '1000.ABCDEFGHIJKLMNOPQRST';
const CLIENT_SECRET = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1';
const CODE = '1000.0123456789abcdef0123456789abcdef.fedcba9876543210fedcba9876543210';
const TENANT = 't-crm';

const json = (status, body) => new Response(JSON.stringify(body), { status });

let row, prisma;
beforeEach(() => {
  row = null;
  prisma = {
    tenantCRMIntegration: {
      findUnique: async () => row,
      upsert: async ({ update, create }) => { row = row ? { ...row, ...update } : { id: 'int-1', ...create }; return row; },
      deleteMany: async ({ where }) => { const n = row && row.provider === where.provider ? 1 : 0; if (n) row = null; return { count: n }; }
    },
    cRMSyncLog: { findMany: async () => [] }
  };
});

// A Zoho that accepts the code, lets Leads/Contacts be read and names the org.
function zoho({ revoked = [], contacts = 200 } = {}) {
  return async (url, init) => {
    if (url.includes('/oauth/v2/token/revoke')) { revoked.push(new URL(url).searchParams.get('token')); return json(200, {}); }
    if (url.endsWith('/oauth/v2/token')) return json(200, { access_token: 'at-new', refresh_token: 'rt-new', expires_in: 3600, api_domain: 'https://www.zohoapis.in' });
    if (url.includes('/Contacts')) return json(contacts, {});
    if (url.endsWith('/org')) return json(200, { org: [{ company_name: 'Acme Ltd', id: '1' }] });
    return json(200, { data: [] });
  };
}

const connect = (extra = {}, deps = {}) => crmSettings.connectWithSelfClient(
  { tenantId: TENANT, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, code: CODE, region: 'in', ...extra },
  { prisma, fetchImpl: zoho(), ...deps }
);

describe('getCrmStatus', () => {
  test('not connected: setup facts (regions, scopes) and nothing else', async () => {
    const s = await crmSettings.getCrmStatus(TENANT, { prisma });
    assert.equal(s.status, 'not_connected');
    assert.equal(s.connected, false);
    assert.equal(s.configured, true);
    assert.ok(s.regions.includes('in'));
    assert.ok(s.regionOptions.find((r) => r.value === 'in').apiConsoleUrl.includes('api-console.zoho.in'));
    assert.match(s.scopeString, /ZohoCRM\.modules\.leads\.ALL/);
  });

  test('an old KGT-app row reads as needing a reconnect', async () => {
    row = { id: 'i', provider: 'ZOHO', authMode: 'oauth', refreshToken: 'cipher', isEnabled: true };
    const s = await crmSettings.getCrmStatus(TENANT, { prisma });
    assert.equal(s.status, 'needs_attention');
    assert.equal(s.needsReconnect, true);
  });

  test('HubSpot in the slot shows as blockedBy', async () => {
    row = { id: 'i', provider: 'HUBSPOT', authMode: 'token', accessToken: 'c' };
    const s = await crmSettings.getCrmStatus(TENANT, { prisma });
    assert.equal(s.blockedBy, 'HUBSPOT');
    assert.equal(s.connected, false);
  });
});

describe('connectWithSelfClient', () => {
  test('stores the client and tokens sealed, and returns no secret', async () => {
    const s = await connect();
    assert.equal(row.authMode, 'self_client');
    assert.equal(row.region, 'in');
    assert.equal(unseal(row.clientSecret), CLIENT_SECRET);
    assert.equal(unseal(row.refreshToken), 'rt-new');
    assert.notEqual(row.clientSecret, CLIENT_SECRET);
    assert.equal(row.credentialHint, CLIENT_ID.slice(-4));
    assert.equal(s.status, 'connected');
    assert.match(s.accountLabel, /Acme Ltd/);
    const text = JSON.stringify(s);
    for (const leak of [CLIENT_SECRET, CLIENT_ID, 'rt-new', 'at-new']) assert.ok(!text.includes(leak), leak);
  });

  test('an unknown region is refused with invalid_region', async () => {
    await assert.rejects(connect({ region: 'mars' }), (err) => err.code === 'invalid_region');
    assert.equal(row, null);
  });

  test('HubSpot holding the slot is a 409 crm_slot_taken', async () => {
    row = { id: 'i', provider: 'HUBSPOT', authMode: 'token' };
    await assert.rejects(connect(), (err) => err.statusCode === 409 && err.code === 'crm_slot_taken');
  });

  test('a code that cannot read Contacts stores nothing and revokes the new token', async () => {
    const revoked = [];
    await assert.rejects(connect({}, { fetchImpl: zoho({ revoked, contacts: 403 }) }), (err) => err.code === 'missing_scope');
    assert.equal(row, null);
    assert.deepEqual(revoked, ['rt-new']);
  });

  test('reconnecting replaces the old Self Client connection and revokes it at Zoho', async () => {
    row = { id: 'i', provider: 'ZOHO', authMode: 'self_client', region: 'in', refreshToken: seal('rt-old'), clientId: seal(CLIENT_ID), clientSecret: seal(CLIENT_SECRET) };
    const revoked = [];
    await connect({}, { fetchImpl: zoho({ revoked }) });
    assert.deepEqual(revoked, ['rt-old']);
    assert.equal(unseal(row.refreshToken), 'rt-new');
  });

  test('replacing an old KGT-app row never revokes KGT\'s token', async () => {
    row = { id: 'i', provider: 'ZOHO', authMode: 'oauth', region: 'in', refreshToken: seal('kgt-app-token') };
    const revoked = [];
    await connect({}, { fetchImpl: zoho({ revoked }) });
    assert.deepEqual(revoked, []);
    assert.equal(row.authMode, 'self_client');
  });
});

describe('disconnect', () => {
  test('revokes at Zoho, deletes the row and says so', async () => {
    row = { id: 'i', provider: 'ZOHO', authMode: 'self_client', region: 'in', refreshToken: seal('rt-live') };
    const revoked = [];
    const out = await crmSettings.disconnect(TENANT, { prisma, fetchImpl: zoho({ revoked }) });
    assert.deepEqual(revoked, ['rt-live']);
    assert.equal(row, null);
    assert.match(out.note, /switched off its access in Zoho/);
  });

  test('is idempotent and never touches a HubSpot link', async () => {
    assert.equal((await crmSettings.disconnect(TENANT, { prisma })).note, null);
    row = { id: 'i', provider: 'HUBSPOT', authMode: 'token' };
    await crmSettings.disconnect(TENANT, { prisma });
    assert.equal(row.provider, 'HUBSPOT');
  });
});
