const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const oauth = require('../../src/services/emailOAuth');

// services/emailOAuth.js, bring your own key: every call is made with the
// company's OWN Google / Microsoft OAuth client, passed in. KGT reads no client
// from its environment. No network: fetch is a stub.

const GOOGLE = { clientId: '123456789-abcdefghijklmnop.apps.googleusercontent.com', clientSecret: 'GOCSPX-abcdefghijklmnopqrstuvwx' };
const MS = { clientId: '11111111-2222-3333-4444-555555555555', clientSecret: 'abc8Q~defghijklmnopqrstuvwxyz0123456789', msTenant: 'contoso.onmicrosoft.com' };
const resp = (data, status = 200) => new Response(typeof data === 'string' ? data : JSON.stringify(data), { status });
const jwtWith = (c) => ['h', Buffer.from(JSON.stringify(c)).toString('base64url'), 's'].join('.');

describe('emailOAuth: no KGT app', () => {
  test('no env client is read: the env-configured helpers are gone', () => {
    assert.equal(oauth.providerConfigured, undefined);
    assert.equal(oauth.configuredProviders, undefined);
  });
});

describe('emailOAuth: authorize URLs', () => {
  test('Google: the company\'s client id, send-only scope, offline access', () => {
    const u = new URL(oauth.authorizeUrl('google', { client: GOOGLE, state: 'S', redirectUri: 'https://api.test/cb' }));
    assert.equal(u.host, 'accounts.google.com');
    assert.equal(u.searchParams.get('client_id'), GOOGLE.clientId);
    assert.equal(u.searchParams.get('scope'), oauth.GOOGLE_SCOPE);
    assert.equal(u.searchParams.get('access_type'), 'offline');
    assert.equal(u.searchParams.get('redirect_uri'), 'https://api.test/cb');
    assert.equal(u.searchParams.get('state'), 'S');
  });

  test('Microsoft: the company\'s own directory, or common when none was given', () => {
    const u = new URL(oauth.authorizeUrl('microsoft', { client: MS, state: 'S', redirectUri: 'https://api.test/cb' }));
    assert.equal(u.pathname, '/contoso.onmicrosoft.com/oauth2/v2.0/authorize');
    assert.equal(u.searchParams.get('client_id'), MS.clientId);
    assert.match(u.searchParams.get('scope'), /Mail\.Send/);
    const common = new URL(oauth.authorizeUrl('microsoft', { client: { ...MS, msTenant: null }, state: 'S', redirectUri: 'x' }));
    assert.match(common.pathname, /^\/common\//);
    const weird = new URL(oauth.authorizeUrl('microsoft', { client: { ...MS, msTenant: '../evil' }, state: 'S', redirectUri: 'x' }));
    assert.match(weird.pathname, /^\/common\//);
  });
});

describe('emailOAuth: token exchange & refresh', () => {
  test('exchangeCode sends the company\'s own client and returns tokens and the mailbox', async () => {
    let body;
    const fetchImpl = async (url, init) => { body = new URLSearchParams(String(init.body)); assert.equal(url, 'https://oauth2.googleapis.com/token'); return resp({ access_token: 'AT', refresh_token: 'RT', expires_in: 3600, scope: 'gmail.send', id_token: jwtWith({ email: 'owner@acme.com' }) }); };
    const t = await oauth.exchangeCode('google', { client: GOOGLE, code: 'C', redirectUri: 'https://api.test/cb', fetchImpl, now: 0 });
    assert.equal(body.get('client_id'), GOOGLE.clientId);
    assert.equal(body.get('client_secret'), GOOGLE.clientSecret);
    assert.equal(body.get('grant_type'), 'authorization_code');
    assert.deepEqual([t.refreshToken, t.accessToken, t.email, t.tokenExpiry.getTime()], ['RT', 'AT', 'owner@acme.com', 3600e3]);
  });

  test('the token endpoint\'s error word becomes plain words, never its raw text or the secret', async () => {
    for (const [data, status, code] of [
      [{ error: 'invalid_client' }, 401, 'invalid_client'],
      [{ error: 'invalid_grant' }, 400, 'code_expired'],
      [{ error: 'redirect_uri_mismatch' }, 400, 'redirect_mismatch'],
      [{ error: 'invalid_client', error_description: 'AADSTS7000215: Invalid client secret' }, 401, 'invalid_client']
    ]) {
      // eslint-disable-next-line no-await-in-loop
      await assert.rejects(
        oauth.exchangeCode('microsoft', { client: MS, code: 'C', redirectUri: 'x', fetchImpl: async () => resp(data, status) }),
        (e) => e.code === code && !e.message.includes(MS.clientSecret) && !e.message.includes('AADSTS'),
        JSON.stringify(data)
      );
    }
  });

  test('no refresh token, or no client, is refused', async () => {
    await assert.rejects(oauth.exchangeCode('google', { client: GOOGLE, code: 'C', redirectUri: 'x', fetchImpl: async () => resp({ access_token: 'AT' }) }), (e) => e.code === 'no_refresh_token');
    await assert.rejects(oauth.exchangeCode('google', { client: null, code: 'C', redirectUri: 'x', fetchImpl: async () => resp({}) }), (e) => e.code === 'missing');
  });

  test('refreshAccessToken uses the company\'s client; a refused refresh says to reconnect', async () => {
    const fresh = await oauth.refreshAccessToken('microsoft', { client: MS, refreshToken: 'RT', fetchImpl: async (url) => { assert.match(url, /login\.microsoftonline\.com\/contoso\.onmicrosoft\.com\/oauth2\/v2\.0\/token/); return resp({ access_token: 'AT2', refresh_token: 'RT2' }); } });
    assert.equal(fresh.accessToken, 'AT2');
    assert.equal(fresh.refreshToken, 'RT2');
    await assert.rejects(oauth.refreshAccessToken('google', { client: GOOGLE, refreshToken: 'RT', fetchImpl: async () => resp({ error: 'invalid_grant' }, 400) }), (e) => e.code === 'revoked' && e.authFailure);
  });

  test('revokeToken: Google only, never throws', async () => {
    assert.equal(await oauth.revokeToken('google', { refreshToken: 'RT', fetchImpl: async (url) => { assert.equal(url, 'https://oauth2.googleapis.com/revoke'); return resp({}); } }), true);
    assert.equal(await oauth.revokeToken('google', { refreshToken: 'RT', fetchImpl: async () => { throw new Error('down'); } }), false);
    assert.equal(await oauth.revokeToken('microsoft', { refreshToken: 'RT' }), false);
  });

  test('isTokenFresh honours the skew', () => {
    assert.equal(oauth.isTokenFresh(new Date(Date.now() + 3600e3)), true);
    assert.equal(oauth.isTokenFresh(new Date(Date.now() + 30e3)), false);
    assert.equal(oauth.isTokenFresh(null), false);
  });
});

describe('emailOAuth: send via the send-only APIs', () => {
  test('Google send posts a base64url raw MIME message to the Gmail API', async () => {
    let captured;
    const fetchImpl = async (url, opts) => { captured = { url, body: JSON.parse(opts.body), auth: opts.headers.authorization }; return resp({ id: 'm1' }); };
    await oauth.sendEmail('google', { accessToken: 'AT', from: 'me@acme.com', to: ['a@x.com', 'b@y.com'], subject: 'Hi', text: 'Body', replyTo: 'r@z.com' }, { fetchImpl });
    assert.match(captured.url, /gmail\.googleapis\.com\/gmail\/v1\/users\/me\/messages\/send/);
    assert.equal(captured.auth, 'Bearer AT');
    const raw = Buffer.from(captured.body.raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    assert.match(raw, /From: me@acme\.com/);
    assert.match(raw, /To: a@x\.com, b@y\.com/);
    assert.match(raw, /Reply-To: r@z\.com/);
  });

  test('Microsoft send posts a Graph sendMail payload with saveToSentItems off', async () => {
    let captured;
    const fetchImpl = async (url, opts) => { captured = { url, body: JSON.parse(opts.body) }; return new Response(null, { status: 202 }); };
    await oauth.sendEmail('microsoft', { accessToken: 'AT', from: 'me@acme.com', to: 'a@x.com', subject: 'Hi', html: '<b>Body</b>' }, { fetchImpl });
    assert.match(captured.url, /graph\.microsoft\.com\/v1\.0\/me\/sendMail/);
    assert.equal(captured.body.saveToSentItems, false);
    assert.equal(captured.body.message.body.contentType, 'HTML');
  });

  test('a 401 is a 401 authFailure; a 503 is retryable; the provider body is never in the error', async () => {
    await assert.rejects(oauth.sendEmail('google', { accessToken: 'bad', from: 'm@a.com', to: 'x@y.com', subject: 's', text: 't' }, { fetchImpl: async () => resp('RAW-BODY', 401) }),
      (e) => e instanceof oauth.EmailOAuthError && e.statusCode === 401 && e.authFailure && !e.message.includes('RAW-BODY'));
    await assert.rejects(oauth.sendEmail('google', { accessToken: 'AT', from: 'm@a.com', to: 'x@y.com', subject: 's', text: 't' }, { fetchImpl: async () => resp({}, 503) }),
      (e) => e.retryable === true);
  });

  test('a Hindi subject + body round-trip through the MIME builder (base64, not raw 8-bit)', () => {
    const mime = oauth.buildMimeMessage({ from: 'm@a.com', to: 'x@y.com', subject: 'नमस्ते', text: 'धन्यवाद' });
    assert.match(mime, /Subject: =\?UTF-8\?B\?/);
    assert.match(mime, /Content-Transfer-Encoding: base64/);
  });
});
