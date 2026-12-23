process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'test-encryption-key-for-email';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const conn = require('../../src/services/emailConnection');
const { signToken } = require('../../src/utils/authTokens');
const { seal, unseal } = require('../../src/services/shared/byokCredentials');

// services/emailConnection.js, bring your own key: the company pastes the
// client of an OAuth app made in ITS OWN Google Cloud / Microsoft Entra; it is
// kept pending (sealed) until the consent callback finishes, then becomes the
// connection. Prisma is an in-memory stub; the providers are fetch stubs.

const TENANT = { id: 't-email' };
const GOOGLE = { clientId: '123456789-abcdefghijklmnop.apps.googleusercontent.com', clientSecret: 'GOCSPX-abcdefghijklmnopqrstuvwx' };
const MS = { clientId: '11111111-2222-3333-4444-555555555555', clientSecret: 'abc8Q~defghijklmnopqrstuvwxyz0123456789' };
const resp = (data, status = 200) => new Response(JSON.stringify(data), { status });
const jwtWith = (c) => ['h', Buffer.from(JSON.stringify(c)).toString('base64url'), 's'].join('.');

function makePrisma(initial = null) {
  let row = initial;
  return {
    get row() { return row; },
    tenantEmailSettings: {
      findUnique: async ({ select } = {}) => {
        if (!row) return null;
        return select ? Object.fromEntries(Object.keys(select).map((k) => [k, row[k]])) : { ...row };
      },
      upsert: async ({ create, update }) => { row = row ? { ...row, ...update } : { tenantId: TENANT.id, ...create }; return { ...row }; },
      update: async ({ data }) => { row = { ...row, ...data }; return { ...row }; },
      updateMany: async ({ data }) => { if (row) row = { ...row, ...data }; return { count: row ? 1 : 0 }; }
    }
  };
}

const tokenEndpoint = (over = {}) => async () => resp({ access_token: 'AT', refresh_token: 'RT', expires_in: 3600, scope: 'gmail.send', id_token: jwtWith({ email: 'owner@acme.com' }), ...over });
const stateFrom = (authUrl) => new URL(authUrl).searchParams.get('state');

async function connectGoogle(prisma, { fetchImpl = tokenEndpoint() } = {}) {
  const { authUrl } = await conn.beginConnect({ tenantId: TENANT.id, provider: 'google', ...GOOGLE, redirectUri: 'https://api.test/cb', actor: 'owner@acme.com' }, { prisma });
  return conn.completeConnect({ state: stateFrom(authUrl), code: 'C', redirectUri: 'https://api.test/cb' }, { prisma, fetchImpl });
}

describe('emailConnection: status & connect', () => {
  test('no row: not connected, setup steps per provider, toggles default on', async () => {
    const s = await conn.getStatus(TENANT, { prisma: makePrisma() });
    assert.equal(s.connected, false);
    assert.equal(s.status, 'not_connected');
    assert.equal(s.providers.google.configured, true);
    assert.ok(s.providers.google.steps.length >= 3);
    assert.deepEqual(s.toggles, { leadAlerts: true, attentionAlerts: true, visitorConfirmation: true });
  });

  test('beginConnect checks the pasted client, keeps it pending and sealed, and returns that client\'s consent URL', async () => {
    const prisma = makePrisma();
    const out = await conn.beginConnect({ tenantId: TENANT.id, provider: 'google', ...GOOGLE, redirectUri: 'https://api.test/cb' }, { prisma });
    assert.equal(new URL(out.authUrl).searchParams.get('client_id'), GOOGLE.clientId);
    assert.equal(out.redirectUri, 'https://api.test/cb');
    assert.equal(prisma.row.pendingProvider, 'google');
    assert.equal(unseal(prisma.row.pendingClientSecret), GOOGLE.clientSecret);
    assert.notEqual(prisma.row.pendingClientSecret, GOOGLE.clientSecret);
    assert.equal(prisma.row.clientId, undefined, 'nothing active is touched yet');
  });

  test('a badly shaped client or an unknown provider is refused before anything is stored', async () => {
    const prisma = makePrisma();
    await assert.rejects(conn.beginConnect({ tenantId: TENANT.id, provider: 'google', clientId: 'nope', clientSecret: 'x', redirectUri: 'r' }, { prisma }), (e) => e.code === 'invalid_format');
    await assert.rejects(conn.beginConnect({ tenantId: TENANT.id, provider: 'microsoft', ...MS, directoryId: 'not a tenant!', redirectUri: 'r' }, { prisma }), (e) => e.code === 'invalid_format');
    await assert.rejects(conn.beginConnect({ tenantId: TENANT.id, provider: 'yahoo', redirectUri: 'r' }, { prisma }), (e) => e.code === 'invalid_provider');
    assert.equal(prisma.row, null);
  });

  test('completeConnect exchanges with the pending client and only then makes it the connection', async () => {
    const prisma = makePrisma();
    let sent;
    await connectGoogle(prisma, { fetchImpl: async (url, init) => { sent = new URLSearchParams(String(init.body)); return tokenEndpoint()(); } });
    assert.equal(sent.get('client_id'), GOOGLE.clientId);
    const r = prisma.row;
    assert.equal(r.authMode, 'own_client');
    assert.equal(unseal(r.clientSecret), GOOGLE.clientSecret);
    assert.equal(unseal(r.refreshToken), 'RT');
    assert.equal(r.pendingClientId, null);
    assert.equal(r.credentialHint, 'mnop');
    const s = await conn.getStatus(TENANT, { prisma });
    assert.equal(s.connected, true);
    assert.equal(s.status, 'connected');
    assert.equal(s.email, 'owner@acme.com');
    const text = JSON.stringify(s);
    for (const leak of [GOOGLE.clientSecret, GOOGLE.clientId, 'RT', '"AT"']) assert.ok(!text.includes(leak), leak);
  });

  test('a failed exchange leaves a working connection untouched', async () => {
    const prisma = makePrisma();
    await connectGoogle(prisma);
    const before = prisma.row.clientSecret;
    await assert.rejects(connectGoogle(prisma, { fetchImpl: async () => resp({ error: 'invalid_client' }, 401) }), (e) => e.code === 'invalid_client');
    assert.equal(prisma.row.clientSecret, before);
    assert.equal((await conn.getStatus(TENANT, { prisma })).status, 'connected');
  });

  test('a forged, stale or mismatched state is refused', async () => {
    const prisma = makePrisma();
    await assert.rejects(conn.completeConnect({ state: 'garbage', code: 'C', redirectUri: 'r' }, { prisma }), (e) => e.code === 'setup_expired');
    const { authUrl } = await conn.beginConnect({ tenantId: TENANT.id, provider: 'google', ...GOOGLE, redirectUri: 'r' }, { prisma, now: Date.now() - 31 * 60e3 });
    await assert.rejects(conn.completeConnect({ state: stateFrom(authUrl), code: 'C', redirectUri: 'r' }, { prisma, fetchImpl: tokenEndpoint() }), (e) => e.code === 'setup_expired');
    // A consent started for one client cannot finish with another that was pasted later.
    const first = await conn.beginConnect({ tenantId: TENANT.id, provider: 'google', ...GOOGLE, redirectUri: 'r' }, { prisma });
    await conn.beginConnect({ tenantId: TENANT.id, provider: 'google', clientId: '999999-zzzzzzzzzzzzzzzz.apps.googleusercontent.com', clientSecret: GOOGLE.clientSecret, redirectUri: 'r' }, { prisma });
    await assert.rejects(conn.completeConnect({ state: stateFrom(first.authUrl), code: 'C', redirectUri: 'r' }, { prisma, fetchImpl: tokenEndpoint() }), (e) => e.code === 'setup_expired');
    // A state for another provider than the pending one.
    const msState = signToken('email_oauth', { tenantId: TENANT.id, provider: 'microsoft' });
    await assert.rejects(conn.completeConnect({ state: msState, code: 'C', redirectUri: 'r' }, { prisma, fetchImpl: tokenEndpoint() }), (e) => e.code === 'setup_expired');
  });

  test('an old KGT-app row reads as needing a reconnect and is never used to send', async () => {
    const prisma = makePrisma({ tenantId: TENANT.id, authMode: 'oauth', provider: 'google', refreshToken: seal('kgt-rt'), oauthEmail: 'x@y.com' });
    const s = await conn.getStatus(TENANT, { prisma });
    assert.equal(s.needsReconnect, true);
    assert.equal(s.connected, false);
    assert.equal(await conn.resolveOAuthSender(TENANT.id, { prisma }), null);
  });

  test('disconnect revokes at Google, clears the client and tokens, and keeps toggle preferences', async () => {
    const prisma = makePrisma();
    await connectGoogle(prisma);
    await conn.setToggles(TENANT, { leadAlerts: false }, { prisma });
    let revoked = false;
    const out = await conn.disconnect(TENANT, { prisma, fetchImpl: async (url) => { revoked = url.endsWith('/revoke'); return resp({}); } });
    assert.equal(revoked, true);
    assert.equal(prisma.row.clientSecret, null);
    assert.equal(prisma.row.refreshToken, null);
    assert.equal(prisma.row.leadAlertsEnabled, false);
    assert.equal(out.connected, false);
    assert.match(out.note, /switched off its access at Google/);
  });
});

describe('emailConnection: per-email toggles', () => {
  test('setToggles persists and emailTypeEnabled reflects it (default on, explicit off)', async () => {
    const prisma = makePrisma();
    assert.equal(await conn.emailTypeEnabled(TENANT.id, 'leadAlerts', { prisma }), true);
    await conn.setToggles(TENANT, { leadAlerts: false }, { prisma });
    assert.equal(await conn.emailTypeEnabled(TENANT.id, 'leadAlerts', { prisma }), false);
    assert.equal(await conn.emailTypeEnabled(TENANT.id, 'attentionAlerts', { prisma }), true);
  });

  test('setToggles with no recognised keys is a 400 nothing_to_update', async () => {
    await assert.rejects(conn.setToggles(TENANT, { nope: true }, { prisma: makePrisma() }), (e) => e.statusCode === 400 && e.code === 'nothing_to_update');
  });

  test('emailTypeEnabled fails OPEN on a lookup error (never silently drops mail)', async () => {
    const prisma = { tenantEmailSettings: { findUnique: async () => { throw new Error('db down'); } } };
    assert.equal(await conn.emailTypeEnabled(TENANT.id, 'leadAlerts', { prisma }), true);
  });
});

describe('emailConnection: resolveOAuthSender', () => {
  test('refreshes a stale token with the company\'s client and sends via the provider', async () => {
    const prisma = makePrisma();
    await connectGoogle(prisma);
    await prisma.tenantEmailSettings.update({ data: { tokenExpiry: new Date(0) } });
    const calls = [];
    const sender = await conn.resolveOAuthSender(TENANT.id, {
      prisma,
      fetchImpl: async (url, init) => {
        calls.push(url);
        if (url.endsWith('/token')) { assert.equal(new URLSearchParams(String(init.body)).get('client_secret'), GOOGLE.clientSecret); return resp({ access_token: 'AT-new', expires_in: 3600 }); }
        return resp({ id: 'm1' });
      }
    });
    assert.equal(sender.provider, 'google');
    assert.equal(sender.from, 'owner@acme.com');
    await sender.send({ to: 'v@x.com', subject: 'Hi', text: 'Body' });
    assert.deepEqual(calls.map((u) => new URL(u).host), ['oauth2.googleapis.com', 'gmail.googleapis.com']);
    assert.equal(unseal(prisma.row.accessToken), 'AT-new');
  });

  test('a cached token the provider rejects is replaced once', async () => {
    const prisma = makePrisma();
    await connectGoogle(prisma);
    let sends = 0;
    const sender = await conn.resolveOAuthSender(TENANT.id, {
      prisma, fetchImpl: async (url) => {
        if (url.endsWith('/token')) return resp({ access_token: 'AT-2', expires_in: 3600 });
        sends += 1;
        return sends === 1 ? resp({}, 401) : resp({ id: 'm' });
      }
    });
    await sender.send({ to: 'v@x.com', subject: 'Hi', text: 'Body' });
    assert.equal(sends, 2);
  });

  test('a revoked connection throws, and marks the connection as needing attention', async () => {
    const prisma = makePrisma();
    await connectGoogle(prisma);
    await prisma.tenantEmailSettings.update({ data: { tokenExpiry: new Date(0) } });
    const sender = await conn.resolveOAuthSender(TENANT.id, { prisma, fetchImpl: async () => resp({ error: 'invalid_grant' }, 400) });
    await assert.rejects(sender.send({ to: 'v@x.com', subject: 'Hi', text: 'B' }), (e) => e.code === 'revoked');
    assert.equal(prisma.row.lastError.code, 'revoked');
    assert.equal((await conn.getStatus(TENANT, { prisma })).status, 'needs_attention');
  });

  test('null when not connected', async () => {
    assert.equal(await conn.resolveOAuthSender(TENANT.id, { prisma: makePrisma() }), null);
  });
});
