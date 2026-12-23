process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || 'test-encryption-key-for-email';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret';

const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const prisma = require('../../src/lib/prisma');
const workspaceRouter = require('../../src/routes/tenantWorkspace.routes');
const emailOAuthRouter = require('../../src/routes/emailOAuth.routes');
const { unseal } = require('../../src/services/shared/byokCredentials');
const teamAlerts = require('../../src/services/teamAlerts');
const { resetStore } = require('../../src/lib/sharedStore');

// Feature 10 over HTTP, bring your own key: the dashboard /email-connection
// endpoints (the company pastes its own OAuth client), the public OAuth
// callback (with the provider token exchange stubbed on global fetch), and that
// a tenant toggle is actually enforced before a category email sends.
const GOOGLE = { clientId: '123456789-abcdefghijklmnop.apps.googleusercontent.com', clientSecret: 'GOCSPX-abcdefghijklmnopqrstuvwx' };

const TENANT = { id: 'tenant-oauth', slug: 'acme', name: 'Acme', active: true };
let row, server, base;
const realFetch = globalThis.fetch;
const realFind = prisma.tenantEmailSettings;
const jwtWith = (c) => ['h', Buffer.from(JSON.stringify(c)).toString('base64url'), 's'].join('.');
const resp = (data, status = 200) => new Response(JSON.stringify(data), { status });

before(async () => {
  prisma.tenantEmailSettings = {
    findUnique: async ({ where, select }) => {
      if (where.tenantId !== TENANT.id || !row) return null;
      if (select) return Object.fromEntries(Object.keys(select).map((k) => [k, row[k]]));
      return { ...row };
    },
    upsert: async ({ create, update }) => { row = row ? { ...row, ...update } : { id: 'e1', tenantId: TENANT.id, ...create }; return { ...row }; },
    update: async ({ data }) => { row = { ...row, ...data }; return { ...row }; },
    updateMany: async ({ data }) => { if (row) row = { ...row, ...data }; return { count: row ? 1 : 0 }; }
  };
  // The provider token exchange (completeConnect → emailOAuth.exchangeCode).
  globalThis.fetch = async (url) => {
    if (/oauth2\.googleapis\.com\/token/.test(String(url))) {
      return resp({ access_token: 'AT', refresh_token: 'RT', expires_in: 3600, scope: 'gmail.send', id_token: jwtWith({ email: 'owner@acme.com' }) });
    }
    return resp({}, 200);
  };

  const app = express();
  app.use(express.json());
  app.use('/ws', (req, _res, next) => { req.tenant = TENANT; req.actor = 'client'; req.tenantUser = { email: 'owner@acme.com' }; next(); }, workspaceRouter);
  app.use('/pub/email', emailOAuthRouter);
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); globalThis.fetch = realFetch; prisma.tenantEmailSettings = realFind; });
beforeEach(() => { row = null; resetStore(); });

// Use the REAL fetch for the test's own HTTP calls — globalThis.fetch is
// stubbed (above) only to intercept the app's internal provider token exchange.
const call = (path, { method = 'GET', body } = {}) => realFetch(`${base}${path}`, {
  method, headers: body !== undefined ? { 'content-type': 'application/json' } : {}, body: body !== undefined ? JSON.stringify(body) : undefined
});

describe('GET /email-connection', () => {
  test('not connected, setup steps, the redirect URIs to register, toggles on', async () => {
    const s = await (await call('/ws/email-connection')).json();
    assert.equal(s.connected, false);
    assert.equal(s.providers.google.configured, true);
    assert.match(s.redirectUris.google, /\/api\/v1\/public\/email\/google\/callback$/);
    assert.match(s.redirectUris.microsoft, /\/microsoft\/callback$/);
    assert.deepEqual(s.toggles, { leadAlerts: true, attentionAlerts: true, visitorConfirmation: true });
  });
});

describe('POST /email-connection/connect', () => {
  test('returns the consent URL for the company\'s own client', async () => {
    const res = await call('/ws/email-connection/connect', { method: 'POST', body: { provider: 'google', ...GOOGLE } });
    const body = await res.json();
    assert.equal(res.status, 200);
    const u = new URL(body.authUrl);
    assert.equal(u.host, 'accounts.google.com');
    assert.equal(u.searchParams.get('client_id'), GOOGLE.clientId);
    assert.ok(u.searchParams.get('state'), 'carries a signed state');
    assert.ok(!JSON.stringify(body).includes(GOOGLE.clientSecret));
  });

  test('an unknown provider or a badly shaped client is a 400 with a code', async () => {
    const a = await call('/ws/email-connection/connect', { method: 'POST', body: { provider: 'yahoo' } });
    assert.equal(a.status, 400);
    assert.equal((await a.json()).code, 'invalid_provider');
    const b = await call('/ws/email-connection/connect', { method: 'POST', body: { provider: 'google', clientId: 'x', clientSecret: 'y' } });
    assert.equal((await b.json()).code, 'invalid_format');
  });
});

describe('the public OAuth callback', () => {
  test('exchanges the code with the pending client and stores the connection, which status then reflects', async () => {
    const started = await (await call('/ws/email-connection/connect', { method: 'POST', body: { provider: 'google', ...GOOGLE } })).json();
    const state = new URL(started.authUrl).searchParams.get('state');
    // No DASHBOARD_URL in the test env → the callback answers JSON instead of redirecting.
    const res = await call(`/pub/email/google/callback?code=abc&state=${encodeURIComponent(state)}`);
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.email, 'connected');
    assert.equal(unseal(row.clientSecret), GOOGLE.clientSecret);
    const status = await (await call('/ws/email-connection')).json();
    assert.equal(status.connected, true);
    assert.equal(status.provider, 'google');
    assert.equal(status.email, 'owner@acme.com');
  });

  test('a tampered/invalid state, or one with no connect started, is reported as an error, not a 500', async () => {
    const res = await call('/pub/email/google/callback?code=abc&state=not-a-real-state');
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.email, 'error');
    assert.equal(body.reason, 'expired');
  });
});

describe('PUT /email-connection/toggles — enforced before a category sends', () => {
  test('turning "new lead alerts" off makes teamAlerts skip the email (lead still kept)', async () => {
    const saved = await (await call('/ws/email-connection/toggles', { method: 'PUT', body: { leadAlerts: false } })).json();
    assert.equal(saved.toggles.leadAlerts, false);
    // The actual enforcement: notifyLeadCaptured returns disabled-by-tenant and never tries to send.
    const result = await teamAlerts.notifyLeadCaptured({ tenant: TENANT, lead: { id: 'l1', botType: 'sales', email: 'v@x.com', sessionId: 's1' } });
    assert.equal(result.sent, false);
    assert.equal(result.reason, 'disabled-by-tenant');
  });
});
