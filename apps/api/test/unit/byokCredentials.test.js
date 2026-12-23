const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'test-encryption-key-for-byok';

const b = require('../../src/services/shared/byokCredentials');
const { CredentialError } = b;

// services/shared/byokCredentials.js: the one place that checks, seals, calls
// with and shows a company's own key. No network: fetch is a stub.

const reply = (status, body, headers = {}) => new Response(
  body === undefined ? null : (typeof body === 'string' ? body : JSON.stringify(body)),
  { status, headers }
);

// Built at run time so secret scanners do not mistake the fake token for a real one.
const FAKE_HS = ['pat', 'na1', '1234abcd-1234-1234-1234-1234567890ab'].join('-');

describe('pasted values', () => {
  test('a well-formed value is trimmed and accepted', () => {
    assert.equal(b.validateFormat('hubspotToken', `  ${FAKE_HS}  `), FAKE_HS);
    assert.equal(b.validateFormat('zohoClientId', '1000.ABCDEFGHIJKLMNOPQRST'), '1000.ABCDEFGHIJKLMNOPQRST');
    assert.equal(b.validateFormat('googleClientId', '123456789-abcdefghijklmnop.apps.googleusercontent.com').endsWith('.com'), true);
    assert.equal(b.validateFormat('microsoftTenant', 'contoso.onmicrosoft.com'), 'contoso.onmicrosoft.com');
  });

  test('missing, too long, spaced or wrongly shaped values get a plain-words 400', () => {
    for (const [kind, value, code] of [
      ['hubspotToken', '', 'missing'],
      ['hubspotToken', 'pat-na1-abc def', 'invalid_format'],
      ['hubspotToken', 'x'.repeat(2000), 'invalid_format'],
      ['hubspotToken', 'not-a-token', 'invalid_format'],
      ['zohoGrantCode', '1000.zz', 'invalid_format'],
      ['freshdeskApiKey', 'short', 'invalid_format'],
      ['microsoftClientId', 'not-a-guid', 'invalid_format']
    ]) {
      assert.throws(() => b.validateFormat(kind, value), (err) => err instanceof CredentialError && err.statusCode === 400 && err.code === code, `${kind}:${value.slice(0, 20)}`);
    }
  });

  test('the error never repeats the pasted value', () => {
    const pasted = 'pat-na1-zzzz';
    try { b.validateFormat('hubspotToken', pasted); assert.fail('should throw'); } catch (err) { assert.ok(!err.message.includes(pasted)); }
  });

  test('a Freshdesk address is normalised to https://<account>.freshdesk.com and nothing else', () => {
    assert.equal(b.normalizeFreshdeskDomain('acme'), 'https://acme.freshdesk.com');
    assert.equal(b.normalizeFreshdeskDomain('https://Acme.freshdesk.com/a/tickets'), 'https://acme.freshdesk.com');
    for (const bad of ['evil.com', 'acme.freshdesk.com.evil.com', 'a.b.freshdesk.com', 'http://127.0.0.1']) {
      assert.throws(() => b.normalizeFreshdeskDomain(bad), (err) => err.code === 'invalid_format', bad);
    }
  });

  test('only a deployed Apps Script /exec URL is accepted; query and fragment are dropped', () => {
    const id = 'A'.repeat(40);
    assert.equal(b.normalizeAppsScriptUrl(`https://script.google.com/macros/s/${id}/exec?x=1#y`), `https://script.google.com/macros/s/${id}/exec`);
    assert.equal(b.normalizeAppsScriptUrl(`https://script.google.com/a/macros/acme.com/s/${id}/exec`), `https://script.google.com/a/macros/acme.com/s/${id}/exec`);
    assert.throws(() => b.normalizeAppsScriptUrl(`https://script.google.com/macros/s/${id}/dev`), /ends in \/dev/);
    assert.throws(() => b.normalizeAppsScriptUrl(`https://evil.com/macros/s/${id}/exec`), (err) => err.code === 'invalid_format');
    assert.throws(() => b.normalizeAppsScriptUrl('not a url'), (err) => err.code === 'invalid_format');
  });
});

describe('allowed hosts', () => {
  test('https on the provider hosts only; no port, user info or look-alikes', () => {
    assert.equal(b.isAllowedUrl('https://accounts.zoho.in/oauth/v2/token', 'zoho'), true);
    assert.equal(b.isAllowedUrl('https://api.hubapi.com/x', 'hubspot'), true);
    assert.equal(b.isAllowedUrl('https://oauth2.googleapis.com/token', 'google_mail'), true);
    assert.equal(b.isAllowedUrl('https://graph.microsoft.com/v1.0/me/sendMail', 'microsoft_mail'), true);
    assert.equal(b.isAllowedUrl('http://api.hubapi.com/x', 'hubspot'), false);
    assert.equal(b.isAllowedUrl('https://api.hubapi.com:8443/x', 'hubspot'), false);
    assert.equal(b.isAllowedUrl('https://user:pw@api.hubapi.com/x', 'hubspot'), false);
    assert.equal(b.isAllowedUrl('https://api.hubapi.com.evil.com/x', 'hubspot'), false);
    assert.equal(b.isAllowedUrl('https://api.hubapi.com/x', 'zoho'), false);
    assert.equal(b.isAllowedUrl('https://x', 'nobody'), false);
  });
});

describe('sealing and display', () => {
  test('a sealed value is not the plaintext and unseals back; a tampered one reads as null', () => {
    const sealed = b.seal('secret-value-123');
    assert.notEqual(sealed, 'secret-value-123');
    assert.ok(!sealed.includes('secret-value-123'));
    assert.equal(b.unseal(sealed), 'secret-value-123');
    assert.equal(b.unseal(`${sealed.slice(0, -4)}AAAA`), null);
    assert.equal(b.unseal(null), null);
    assert.equal(b.seal(''), null);
  });

  test('the hint is the last 4 characters, and nothing for a short value', () => {
    assert.equal(b.credentialHint('abcdefgh1234'), '1234');
    assert.equal(b.credentialHint('abc'), null);
  });

  test('without an encryption key nothing is stored (503 encryption_unavailable)', () => {
    const prev = process.env.ENCRYPTION_KEY;
    delete process.env.ENCRYPTION_KEY;
    try {
      assert.throws(() => b.seal('x'), (err) => err.statusCode === 503 && err.code === 'encryption_unavailable');
    } finally { process.env.ENCRYPTION_KEY = prev; }
  });

  test('redact removes token shapes, auth headers, query secrets and the given values', () => {
    const out = b.redact(
      'Bearer abc.def pat-na1-0123456789abcdef0123 1000.ABCDEFGHIJ.KLMNOPQRST client_secret=s3cr3t GOCSPX-abcdefghijklmnopqrstu '
      + 'https://script.google.com/macros/s/XYZ/exec mine-only-value',
      ['mine-only-value']
    );
    for (const leak of ['abc.def', 'pat-na1', '1000.ABC', 's3cr3t', 'GOCSPX', 'script.google.com', 'mine-only-value']) {
      assert.ok(!out.includes(leak), `${leak} leaked: ${out}`);
    }
  });
});

describe('providerRequest', () => {
  test('refuses a host outside the allowlist before any network call', async () => {
    let called = false;
    await assert.rejects(
      b.providerRequest({ provider: 'hubspot', url: 'https://evil.com/x', label: 'X', fetchImpl: async () => { called = true; } }),
      (err) => err.code === 'host_not_allowed'
    );
    assert.equal(called, false);
  });

  test('maps 401/403, 429, 5xx and 4xx to plain-words errors without the provider body', async () => {
    const cases = [[401, 'rejected', 400], [403, 'rejected', 400], [429, 'rate_limited', 502], [503, 'provider_error', 502], [404, 'provider_refused', 400]];
    for (const [status, code, ours] of cases) {
      await assert.rejects(
        b.providerRequest({ provider: 'hubspot', url: 'https://api.hubapi.com/x', label: 'HubSpot check', fetchImpl: async () => reply(status, { message: 'RAW-PROVIDER-BODY' }) }),
        (err) => err.code === code && err.statusCode === ours && !err.message.includes('RAW-PROVIDER-BODY'),
        String(status)
      );
    }
  });

  test('returnClientErrors hands a 4xx body back to the caller (OAuth token endpoints)', async () => {
    const res = await b.providerRequest({
      provider: 'google_mail', url: 'https://oauth2.googleapis.com/token', method: 'POST', label: 'Google',
      returnClientErrors: true, fetchImpl: async () => reply(400, { error: 'invalid_grant' })
    });
    assert.equal(res.status, 400);
    assert.equal(res.data.error, 'invalid_grant');
  });

  test('follows a redirect only to an allowed host, and a 302 becomes a GET', async () => {
    const seen = [];
    const fetchImpl = async (url, init) => {
      seen.push([url, init.method]);
      if (url.includes('script.google.com')) return reply(302, undefined, { location: 'https://script.googleusercontent.com/echo?x=1' });
      return reply(200, { ok: true });
    };
    const res = await b.providerRequest({ provider: 'apps_script', url: 'https://script.google.com/macros/s/x/exec', method: 'POST', body: { a: 1 }, label: 'S', fetchImpl });
    assert.deepEqual(res.data, { ok: true });
    assert.deepEqual(seen.map((s) => s[1]), ['POST', 'GET']);

    await assert.rejects(
      b.providerRequest({
        provider: 'apps_script', url: 'https://script.google.com/macros/s/x/exec', label: 'S',
        fetchImpl: async () => reply(302, undefined, { location: 'https://accounts.google.com/signin' })
      }),
      (err) => err.code === 'host_not_allowed'
    );
  });

  test('a network failure is retryable unreachable; an abort is retryable timeout', async () => {
    await assert.rejects(
      b.providerRequest({ provider: 'hubspot', url: 'https://api.hubapi.com/x', label: 'X', fetchImpl: async () => { throw new Error('ECONNREFUSED'); } }),
      (err) => err.code === 'unreachable' && err.retryable === true
    );
    await assert.rejects(
      b.providerRequest({ provider: 'hubspot', url: 'https://api.hubapi.com/x', label: 'X', timeoutMs: 5, fetchImpl: (_u, init) => new Promise((_r, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })))) }),
      (err) => err.code === 'timeout' && err.retryable === true
    );
  });
});

describe('status view', () => {
  test('not connected, connected, needs attention and legacy rows', () => {
    assert.equal(b.connectionView(null, { hasCredential: false }).status, 'not_connected');

    const ok = b.connectionView({ authMode: 'token', lastVerifiedAt: new Date(), accountLabel: 'A', credentialHint: '1234' }, { hasCredential: true });
    assert.equal(ok.status, 'connected');
    assert.equal(ok.statusLabel, 'Connected');
    assert.equal(ok.lastError, null);
    assert.ok(ok.lastWorkedAt instanceof Date);

    const failing = b.connectionView({ authMode: 'token', lastVerifiedAt: new Date(1000), lastError: { message: 'bad key', at: new Date(2000).toISOString() } }, { hasCredential: true });
    assert.equal(failing.status, 'needs_attention');
    assert.equal(failing.connected, true);
    assert.equal(failing.lastError.message, 'bad key');

    const legacy = b.connectionView({ authMode: 'oauth', refreshToken: 'x' }, { hasCredential: true });
    assert.equal(legacy.status, 'needs_attention');
    assert.equal(legacy.needsReconnect, true);
    assert.equal(legacy.connected, false);
  });

  test('the view carries no secret field', () => {
    const view = b.connectionView({ authMode: 'token', accessToken: 'sealed', clientSecret: 'sealed', refreshToken: 'sealed' }, { hasCredential: true });
    for (const key of ['accessToken', 'clientSecret', 'refreshToken', 'clientId', 'apiKey', 'webAppUrl', 'sharedSecret']) assert.ok(!(key in view), key);
  });
});

describe('recording outcomes', () => {
  test('a passing outage or one bad record is not a key problem; a rejected key and a missing permission are', () => {
    assert.equal(b.credentialProblem(new CredentialError('slow', 502, { code: 'timeout', retryable: true })), null);
    assert.equal(b.credentialProblem(new CredentialError('refused', 400, { code: 'provider_refused' })), null);
    assert.equal(b.credentialProblem(new Error('bad email')), null);
    assert.equal(b.credentialProblem(new CredentialError('no', 400, { code: 'rejected', authFailure: true })).code, 'rejected');
    assert.equal(b.credentialProblem(new Error('Zoho said OAUTH_SCOPE_MISMATCH')).code, 'missing_scope');
  });

  test('recordSyncOutcome clears on success, records a key problem, ignores the rest, never throws', async () => {
    const writes = [];
    const delegate = { updateMany: async ({ data }) => { writes.push(data); } };
    await b.recordSyncOutcome(delegate, { id: 'i' }, null);
    await b.recordSyncOutcome(delegate, { id: 'i' }, new CredentialError('Key pat-na1-0123456789abcdef0123 rejected', 400, { code: 'rejected', authFailure: true }));
    await b.recordSyncOutcome(delegate, { id: 'i' }, new CredentialError('slow', 502, { code: 'timeout', retryable: true }));
    assert.equal(writes.length, 2);
    assert.ok(writes[0].lastVerifiedAt instanceof Date);
    assert.equal(writes[1].lastError.code, 'rejected');
    assert.ok(!writes[1].lastError.message.includes('pat-na1'));

    await b.recordSyncOutcome({ updateMany: async () => { throw new Error('db down'); } }, { id: 'i' }, null);
  });

  test('a non-credential error is stored as a generic line, never its raw text', () => {
    assert.match(b.errorRecord(new Error('RAW provider text')).message, /Something went wrong/);
  });
});

describe('format errors name the field', () => {
  test('missing / invalid_format carry the request-body field the value was pasted into', () => {
    const b = require('../../src/services/shared/byokCredentials');
    assert.throws(() => b.validateFormat('zohoGrantCode', ''), (e) => e.code === 'missing' && e.field === 'code');
    assert.throws(() => b.validateFormat('hubspotToken', 'nope'), (e) => e.code === 'invalid_format' && e.field === 'token');
    assert.throws(() => b.validateFormat('microsoftTenant', 'a b'), (e) => e.code === 'invalid_format' && e.field === 'directoryId');
    assert.throws(() => b.normalizeFreshdeskDomain('evil.com'), (e) => e.field === 'freshdeskDomain');
    assert.throws(() => b.normalizeAppsScriptUrl(''), (e) => e.field === 'webAppUrl');
  });
});
