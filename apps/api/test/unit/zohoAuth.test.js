const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'test-encryption-key-for-zoho';

const z = require('../../src/services/crm/zohoAuth');
const { seal, unseal } = require('../../src/services/shared/byokCredentials');

// services/crm/zohoAuth.js, bring your own key: everything is done with the
// company's OWN Zoho Self Client. No env client, no network (fetch is a stub).

const CLIENT_ID = '1000.ABCDEFGHIJKLMNOPQRST';
const CLIENT_SECRET = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1';
const CODE = '1000.0123456789abcdef0123456789abcdef.fedcba9876543210fedcba9876543210';

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function ownRow(extra = {}) {
  return {
    id: 'int-1', authMode: 'self_client', region: 'in',
    clientId: seal(CLIENT_ID), clientSecret: seal(CLIENT_SECRET), refreshToken: seal('1000.refresh.token'),
    accessToken: null, tokenExpiry: null, ...extra
  };
}

describe('regions', () => {
  test('each data centre has its own accounts and API host; unknown falls back to .com', () => {
    assert.equal(z.resolveDomains('in').accounts, 'https://accounts.zoho.in');
    assert.equal(z.resolveDomains('.eu').api, 'https://www.zohoapis.eu');
    assert.equal(z.resolveDomains('ca').accounts, 'https://accounts.zohocloud.ca');
    assert.equal(z.resolveDomains('mars').region, 'com');
    assert.equal(z.apiConsoleUrl('in'), 'https://api-console.zoho.in');
  });

  test('KGT reads no Zoho client from the environment', () => {
    assert.equal(z.isZohoConfigured, undefined);
    assert.equal(z.authorizeUrl, undefined);
  });
});

describe('missingScopes', () => {
  test('a module counts as covered by .ALL, any scope on it, or ZohoCRM.modules.ALL', () => {
    assert.deepEqual(z.missingScopes(null), []);
    assert.deepEqual(z.missingScopes(['ZohoCRM.modules.ALL']), []);
    assert.deepEqual(z.missingScopes(['ZohoCRM.modules.leads.CREATE', 'ZohoCRM.modules.contacts.ALL', 'ZohoCRM.modules.notes.ALL']), []);
    assert.deepEqual(z.missingScopes(['ZohoCRM.modules.leads.ALL']), ['ZohoCRM.modules.contacts.ALL', 'ZohoCRM.modules.notes.ALL']);
  });
});

describe('exchangeSelfClientCode', () => {
  test('exchanges with the company\'s own client at its data centre, and takes the region Zoho names', async () => {
    let call;
    const fetchImpl = async (url, init) => {
      call = { url, body: String(init.body) };
      return json(200, { access_token: 'at', refresh_token: 'rt', expires_in: 3600, api_domain: 'https://www.zohoapis.eu', scope: 'ZohoCRM.modules.ALL' });
    };
    const out = await z.exchangeSelfClientCode({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, code: CODE, region: 'in', fetchImpl, now: 0 });
    assert.equal(call.url, 'https://accounts.zoho.in/oauth/v2/token');
    assert.match(call.body, /grant_type=authorization_code/);
    assert.match(call.body, new RegExp(`client_id=${CLIENT_ID.replace('.', '\\.')}`));
    assert.equal(out.region, 'eu');
    assert.equal(out.refreshToken, 'rt');
    assert.equal(out.tokenExpiry.getTime(), 3600 * 1000);
    assert.deepEqual(out.scopes, ['ZohoCRM.modules.ALL']);
  });

  test('a badly shaped value never reaches Zoho', async () => {
    let called = false;
    await assert.rejects(
      z.exchangeSelfClientCode({ clientId: 'nope', clientSecret: CLIENT_SECRET, code: CODE, region: 'in', fetchImpl: async () => { called = true; } }),
      (err) => err.code === 'invalid_format'
    );
    assert.equal(called, false);
  });

  test('Zoho\'s 200-with-error words become plain messages', async () => {
    for (const [error, code] of [['invalid_code', 'code_expired'], ['invalid_client', 'invalid_client'], ['invalid_scope', 'missing_scope'], ['weird_thing', 'provider_refused']]) {
      await assert.rejects(
        z.exchangeSelfClientCode({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, code: CODE, region: 'in', fetchImpl: async () => json(200, { error }) }),
        (err) => err.code === code && !err.message.includes(CLIENT_SECRET),
        error
      );
    }
  });

  test('no refresh token is refused', async () => {
    await assert.rejects(
      z.exchangeSelfClientCode({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, code: CODE, region: 'in', fetchImpl: async () => json(200, { access_token: 'at' }) }),
      (err) => err.code === 'no_refresh_token'
    );
  });
});

describe('verifySelfClientAccess', () => {
  test('missing scopes are refused before any call', async () => {
    let called = false;
    await assert.rejects(
      z.verifySelfClientAccess({ accessToken: 'at', region: 'in', scopes: ['ZohoCRM.modules.leads.ALL'], fetchImpl: async () => { called = true; } }),
      (err) => err.code === 'missing_scope'
    );
    assert.equal(called, false);
  });

  test('Leads and Contacts must be readable; the organisation name is best effort', async () => {
    const urls = [];
    const out = await z.verifySelfClientAccess({
      accessToken: 'at', region: 'in', scopes: null,
      fetchImpl: async (url) => { urls.push(url); return url.endsWith('/org') ? json(200, { org: [{ company_name: 'Acme', id: '9' }] }) : json(200, { data: [] }); }
    });
    assert.deepEqual(out, { orgName: 'Acme', orgId: '9' });
    assert.ok(urls[0].startsWith('https://www.zohoapis.in/crm/'));

    await assert.rejects(
      z.verifySelfClientAccess({ accessToken: 'at', region: 'in', fetchImpl: async (url) => (url.includes('/Contacts') ? json(403, {}) : json(200, {})) }),
      (err) => err.code === 'missing_scope' && /Contacts/.test(err.message)
    );

    const noOrg = await z.verifySelfClientAccess({ accessToken: 'at', region: 'in', fetchImpl: async (url) => (url.endsWith('/org') ? json(403, {}) : json(200, {})) });
    assert.equal(noOrg.orgName, null);
  });
});

describe('getAccessToken', () => {
  test('an old KGT-app row is refused, even with a cached token', async () => {
    await assert.rejects(
      z.getAccessToken({ integration: { id: 'x', authMode: 'oauth', accessToken: seal('cached'), tokenExpiry: new Date(Date.now() + 3600e3) } }),
      (err) => err.authFailure === true && /old KGT sign-in/.test(err.message)
    );
  });

  test('a fresh stored token is reused without a refresh', async () => {
    let called = false;
    const out = await z.getAccessToken({
      integration: ownRow({ accessToken: seal('cached-at'), tokenExpiry: new Date(Date.now() + 3600e3) }),
      fetchImpl: async () => { called = true; }
    });
    assert.equal(out.accessToken, 'cached-at');
    assert.equal(out.refreshed, false);
    assert.equal(called, false);
  });

  test('an expired token is refreshed with the row\'s own client at its data centre and persisted sealed', async () => {
    let body; const saved = [];
    const prisma = { tenantCRMIntegration: { update: async ({ data }) => { saved.push(data); } } };
    const out = await z.getAccessToken({
      integration: ownRow({ id: 'int-refresh' }), prisma, now: 0,
      fetchImpl: async (url, init) => { body = String(init.body); assert.equal(url, 'https://accounts.zoho.in/oauth/v2/token'); return json(200, { access_token: 'new-at', expires_in: 3600 }); }
    });
    assert.equal(out.accessToken, 'new-at');
    assert.equal(out.refreshed, true);
    assert.match(body, /grant_type=refresh_token/);
    assert.match(body, /client_secret=a1b2c3/);
    assert.notEqual(saved[0].accessToken, 'new-at');
    assert.equal(unseal(saved[0].accessToken), 'new-at');
  });

  test('a refresh that Zoho refuses says to reconnect (revoked)', async () => {
    await assert.rejects(
      z.getAccessToken({ integration: ownRow({ id: 'int-revoked' }), fetchImpl: async () => json(200, { error: 'invalid_code' }) }),
      (err) => err.code === 'revoked'
    );
  });

  test('a row whose client can no longer be read asks for a reconnect', async () => {
    await assert.rejects(
      z.getAccessToken({ integration: ownRow({ id: 'int-bad', clientSecret: 'not-a-ciphertext' }), fetchImpl: async () => json(200, {}) }),
      (err) => err.authFailure === true && /can no longer be read/.test(err.message)
    );
  });

  test('concurrent callers share one refresh; force skips a fresh token', async () => {
    let calls = 0;
    const fetchImpl = async () => { calls += 1; await new Promise((r) => setTimeout(r, 10)); return json(200, { access_token: `at-${calls}`, expires_in: 3600 }); };
    const integration = ownRow({ id: 'int-shared' });
    const [a, b] = await Promise.all([z.getAccessToken({ integration, fetchImpl }), z.getAccessToken({ integration, fetchImpl })]);
    assert.equal(calls, 1);
    assert.equal(a.accessToken, b.accessToken);

    const forced = await z.getAccessToken({ integration: ownRow({ id: 'int-force', accessToken: seal('old'), tokenExpiry: new Date(Date.now() + 3600e3) }), fetchImpl, force: true });
    assert.equal(forced.refreshed, true);
  });
});

describe('revokeRefreshToken', () => {
  test('true when Zoho confirms, false on an error, never throws', async () => {
    assert.equal(await z.revokeRefreshToken({ refreshToken: 'rt', region: 'in', fetchImpl: async (url) => { assert.match(url, /accounts\.zoho\.in\/oauth\/v2\/token\/revoke/); return json(200, {}); } }), true);
    assert.equal(await z.revokeRefreshToken({ refreshToken: 'rt', region: 'in', fetchImpl: async () => json(200, { error: 'invalid' }) }), false);
    assert.equal(await z.revokeRefreshToken({ refreshToken: 'rt', region: 'in', fetchImpl: async () => { throw new Error('down'); } }), false);
    assert.equal(await z.revokeRefreshToken({ refreshToken: null, region: 'in' }), false);
  });
});
