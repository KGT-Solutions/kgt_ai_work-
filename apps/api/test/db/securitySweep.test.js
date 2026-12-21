const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { skipReason, loadStack, startServer, http, createTenant, signIn, dropTenants, uid } = require('../support/realStack');

// Security sweep against a REAL database, through the real app (Phase 4).
//
// The other suites check routes one by one. This one walks the routers
// themselves, so a route added later is covered automatically:
//   1. every company and staff route refuses a missing, forged, expired or
//      wrong-kind session;
//   2. every route that takes an id refuses another company's id, and leaves
//      that company's data exactly as it was;
//   3. no read route ever returns a stored secret (passwords, OAuth tokens,
//      API keys, webhook signing secrets) in plain or encrypted form;
//   4. a company cannot grant itself paid features or write into another company;
//   5. every place a company can type an address refuses one on the server's own
//      network (the API itself is listening on 127.0.0.1, so a missing guard
//      would really reach it).

const WS = '/api/v1/client/workspace';

function routesOf(router) {
  const out = [];
  for (const layer of router.stack) {
    if (!layer.route) continue;
    for (const method of Object.keys(layer.route.methods)) out.push({ method: method.toUpperCase(), path: layer.route.path });
  }
  return out;
}

const fill = (path, id) => path.replace(/:[A-Za-z]+/g, id);
const ok2xx = (s) => s >= 200 && s < 300;

describe('security sweep (real PostgreSQL)', { skip: skipReason }, () => {
  let prisma, server, a, b, tokenA, tokenB, opToken, operator;
  let workspaceRoutes, adminRoutes;
  const B = {};
  const MARK = `SWEEP-SECRET-${crypto.randomBytes(6).toString('hex')}`;
  const storedSecrets = []; // ciphertexts as they sit in the database
  let webhookSecretA = null;

  before(async () => {
    if (!process.env.ENCRYPTION_KEY) process.env.ENCRYPTION_KEY = 'security-sweep-test-encryption-key';
    const stack = loadStack();
    prisma = stack.prisma;
    server = await startServer(stack.app);
    workspaceRoutes = routesOf(require('../../src/routes/tenantWorkspace.routes'));
    adminRoutes = routesOf(require('../../src/routes/tenantAdmin.routes'));

    a = await createTenant(prisma, { name: 'Alpha', documents: [{ title: 'Alpha guide', content: '## Guide\n\nAlpha ships in 2 days.' }] });
    b = await createTenant(prisma, { name: 'Bravo', documents: [{ title: 'Bravo pricing', content: '## Pricing\n\nBravo costs 4,321.' }] });
    tokenA = await signIn(server.base, a);
    tokenB = await signIn(server.base, b);

    const { hashPassword } = require('../../src/utils/password');
    const { signOperatorToken } = require('../../src/middleware/operatorAuth');
    operator = await prisma.operator.create({ data: { email: `${uid('op')}@example.test`, name: 'Sweep Op', passwordHash: hashPassword('operator-pass-123') } });
    opToken = signOperatorToken(operator);

    // ── Company B's data, one row of every kind a route can address by id.
    const asB = (method, path, body) => http(server.base, method, WS + path, { token: tokenB, body });
    B.doc = await prisma.tenantDocument.findFirst({ where: { tenantId: b.tenant.id } });
    const product = await asB('POST', '/catalog/products', { name: 'Bravo Widget', sku: 'BW-1', price: '100' });
    assert.equal(product.status, 201, JSON.stringify(product.body));
    B.product = product.body;
    const hook = await asB('POST', '/webhooks', { url: 'https://example.com/bravo-hook', events: ['lead.created'] });
    assert.equal(hook.status, 201, JSON.stringify(hook.body));
    B.webhook = hook.body;
    const instr = await asB('PUT', '/instructions', { botType: 'sales', tone: 'friendly', guidance: 'Bravo guidance' });
    assert.equal(instr.status, 200, JSON.stringify(instr.body));
    B.version = await prisma.tenantInstructionVersion.findFirst({ where: { tenantId: b.tenant.id } });
    B.run = await prisma.tenantCrawlRun.create({ data: { tenantId: b.tenant.id, sourceUrl: 'https://bravo.example' } });
    B.ticket = await prisma.supportTicket.create({ data: { tenantId: b.tenant.id, query: 'Bravo ticket', transcript: [], botType: 'support' } });
    B.session = await prisma.chatSession.create({ data: { tenantId: b.tenant.id, botType: 'sales', messageCount: 1, lastMessageAt: new Date() } });
    await prisma.chatMessage.create({ data: { sessionId: B.session.id, role: 'user', content: 'Bravo private question', botType: 'sales' } });
    B.lead = await prisma.lead.create({ data: { tenantId: b.tenant.id, botType: 'sales', email: 'prospect@bravo.test', sessionId: B.session.id } });
    B.key = await prisma.tenantApiKey.findFirst({ where: { tenantId: b.tenant.id } });
    // A second live key, so "revoke" is not refused just for being the last one.
    const { issueApiKey } = require('../../src/utils/tenantApiKeys');
    await issueApiKey(prisma, b.tenant.id, 'spare');

    // ── Company A's stored secrets, every kind the schema holds.
    const { encrypt } = require('../../src/utils/encryption');
    const enc = (label) => { const c = encrypt(`${MARK}-${label}`); storedSecrets.push(c); return c; };
    const t = a.tenant.id;
    await prisma.tenantSmtpConfig.create({ data: { tenantId: t, smtpHost: 'smtp.example.com', smtpUser: 'mailer', smtpPass: enc('smtp'), smtpFrom: 'alpha@example.com' } });
    await prisma.tenantCRMIntegration.create({ data: { tenantId: t, accessToken: enc('crm-access'), refreshToken: enc('crm-refresh'), tokenExpiry: new Date(Date.now() + 3600e3) } });
    await prisma.tenantEmailSettings.create({ data: { tenantId: t, provider: 'google', oauthEmail: 'alpha@example.com', refreshToken: enc('mail-refresh'), accessToken: enc('mail-access') } });
    await prisma.tenantSheetSync.create({ data: { tenantId: t, refreshToken: enc('sheets-refresh'), accessToken: enc('sheets-access'), spreadsheetId: 'sheet-1' } });
    await prisma.tenantHelpdeskIntegration.create({ data: { tenantId: t, provider: 'freshdesk', freshdeskDomain: 'alpha', apiKey: enc('freshdesk') } });
    const hookA = await http(server.base, 'POST', `${WS}/webhooks`, { token: tokenA, body: { url: 'https://example.com/alpha-hook', events: ['lead.created'] } });
    assert.equal(hookA.status, 201);
    webhookSecretA = hookA.body.secret;
    assert.ok(webhookSecretA, 'the signing secret is shown once, on create');
  });

  after(async () => {
    await dropTenants(prisma, [a, b]);
    if (operator) await prisma.operator.delete({ where: { id: operator.id } }).catch(() => {});
    await server?.close();
    await prisma?.$disconnect();
  });

  const call = (method, path, opts = {}) => http(server.base, method, path, opts);

  test('the sweep sees the whole API surface', () => {
    assert.ok(workspaceRoutes.length >= 90, `found ${workspaceRoutes.length} company routes`);
    assert.ok(adminRoutes.length >= 4, `found ${adminRoutes.length} staff routes`);
  });

  test('every company route refuses a missing, forged, expired or wrong-kind session', async () => {
    const secret = process.env.JWT_SECRET;
    const now = Math.floor(Date.now() / 1000);
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const bad = {
      none: undefined,
      garbage: 'not-a-token',
      wrongSecret: jwt.sign({ tenantUserId: 'x', typ: 'client' }, 'some-other-secret'),
      expired: jwt.sign({ tenantUserId: 'x', typ: 'client', exp: now - 60 }, secret),
      algNone: `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ tenantUserId: 'x', typ: 'client', iat: now, exp: now + 600 })}.`,
      operatorToken: opToken
    };
    const failures = [];
    for (const r of workspaceRoutes) {
      for (const [kind, token] of Object.entries(bad)) {
        const res = await call(r.method, WS + fill(r.path, crypto.randomUUID()), { token, body: r.method === 'GET' ? undefined : {} });
        if (res.status !== 401) failures.push(`${r.method} ${r.path} with ${kind}: ${res.status}`);
      }
    }
    assert.deepEqual(failures, []);
  });

  test('every staff route refuses no session, a company session, and a forged one', async () => {
    const forged = jwt.sign({ operatorId: operator.id, typ: 'operator' }, 'some-other-secret');
    const failures = [];
    const paths = [
      ...adminRoutes.map((r) => ({ method: r.method, path: `/api/v1/tenants${fill(r.path === '/' ? '' : r.path, b.tenant.id)}` })),
      // and the company routes as staff reach them, through /tenants/:tenantId/…
      ...workspaceRoutes.map((r) => ({ method: r.method, path: `/api/v1/tenants/${b.tenant.id}${fill(r.path, crypto.randomUUID())}` }))
    ];
    for (const p of paths) {
      for (const [kind, token] of Object.entries({ none: undefined, client: tokenA, forged })) {
        const res = await call(p.method, p.path, { token, body: p.method === 'GET' ? undefined : {} });
        if (res.status !== 401) failures.push(`${p.method} ${p.path} with ${kind}: ${res.status}`);
      }
    }
    assert.deepEqual(failures, []);
  });

  test('a deactivated staff account and a deactivated company are shut out at once', async () => {
    const other = await prisma.operator.create({ data: { email: `${uid('op')}@example.test`, name: 'Gone', passwordHash: 'x', active: false } });
    const { signOperatorToken } = require('../../src/middleware/operatorAuth');
    try {
      assert.equal((await call('GET', '/api/v1/tenants', { token: signOperatorToken(other) })).status, 403);
    } finally {
      await prisma.operator.delete({ where: { id: other.id } });
    }
    const c = await createTenant(prisma, { name: 'Charlie' });
    try {
      const tokenC = await signIn(server.base, c);
      await prisma.tenant.update({ where: { id: c.tenant.id }, data: { active: false } });
      assert.equal((await call('GET', `${WS}/documents`, { token: tokenC })).status, 403);
    } finally {
      await dropTenants(prisma, [c]);
    }
  });

  async function snapshotB() {
    const t = b.tenant.id;
    const rows = await Promise.all([
      prisma.tenantDocument.findMany({ where: { tenantId: t }, orderBy: { id: 'asc' } }),
      prisma.productCatalog.findMany({ where: { tenantId: t }, orderBy: { id: 'asc' } }),
      prisma.tenantWebhook.findMany({ where: { tenantId: t }, orderBy: { id: 'asc' } }),
      prisma.webhookDelivery.findMany({ where: { tenantId: t } }),
      prisma.tenantInstruction.findMany({ where: { tenantId: t }, orderBy: { id: 'asc' } }),
      prisma.tenantInstructionVersion.findMany({ where: { tenantId: t }, orderBy: { id: 'asc' } }),
      prisma.tenantCrawlRun.findMany({ where: { tenantId: t } }),
      prisma.supportTicket.findMany({ where: { tenantId: t } }),
      prisma.chatSession.findMany({ where: { tenantId: t } }),
      prisma.lead.findMany({ where: { tenantId: t } }),
      prisma.tenantApiKey.findMany({ where: { tenantId: t }, orderBy: { id: 'asc' } })
    ]);
    // lastUsedAt moves when a key is used; nothing in this test uses B's keys.
    return JSON.stringify(rows);
  }

  test('every route that takes an id refuses another company\'s id, and changes nothing of theirs', async () => {
    const before = await snapshotB();
    // Which of B's ids each parameter means, by route.
    const idFor = (path) => {
      if (path.includes(':documentId')) return B.doc.id;
      if (path.includes(':keyId')) return B.key.id;
      if (path.includes(':leadId')) return B.lead.id;
      if (path.includes(':sessionId')) return B.session.id;
      if (path.startsWith('/catalog/products/')) return B.product.id;
      if (path.startsWith('/crawl-runs/')) return B.run.id;
      if (path.startsWith('/webhooks/')) return B.webhook.id;
      if (path.startsWith('/tickets/')) return B.ticket.id;
      return null;
    };
    const body = { title: 'hijacked', status: 'CONTACTED', answer: 'hijacked', name: 'hijacked', price: '1', allowedOrigins: [], enabled: false, url: 'https://example.com/x', events: ['lead.created'] };
    const idRoutes = workspaceRoutes.filter((r) => /:[A-Za-z]+/.test(r.path));
    const unmapped = idRoutes.filter((r) => !idFor(r.path)).map((r) => `${r.method} ${r.path}`);
    assert.deepEqual(unmapped, [], 'a new id route needs an entry in idFor()');

    const failures = [];
    for (const r of idRoutes) {
      const res = await call(r.method, WS + fill(r.path, idFor(r.path)), { token: tokenA, body: r.method === 'GET' ? undefined : body });
      if (res.status !== 404) failures.push(`${r.method} ${r.path}: ${res.status} ${JSON.stringify(res.body).slice(0, 120)}`);
      if (JSON.stringify(res.body || '').includes('Bravo')) failures.push(`${r.method} ${r.path}: response mentions Bravo`);
    }
    assert.deepEqual(failures, []);
    assert.ok(idRoutes.length >= 18, `checked ${idRoutes.length} id routes`);

    // Ids that travel in the body or the query instead of the path.
    const restore = await call('POST', `${WS}/instructions/restore`, { token: tokenA, body: { botType: 'sales', versionId: B.version.id } });
    assert.equal(restore.status, 404);
    const deliveries = await call('GET', `${WS}/webhooks/deliveries?webhookId=${B.webhook.id}`, { token: tokenA });
    assert.equal(deliveries.status, 200);
    assert.deepEqual(deliveries.body.deliveries, []);

    assert.equal(await snapshotB(), before, 'company B\'s rows are byte-for-byte unchanged');
  });

  test('no read route returns a stored secret, plain or encrypted', async () => {
    const gets = workspaceRoutes.filter((r) => r.method === 'GET' && !r.path.includes(':'));
    const leaks = [];
    const check = (label, res) => {
      const text = typeof res.body === 'string' ? res.body : JSON.stringify(res.body);
      if (text.includes(MARK)) leaks.push(`${label}: plaintext secret`);
      for (const c of storedSecrets) if (text.includes(c)) leaks.push(`${label}: stored ciphertext`);
      if (webhookSecretA && text.includes(webhookSecretA)) leaks.push(`${label}: webhook signing secret`);
      if (text.includes(a.apiKey)) leaks.push(`${label}: full API key`);
      // (smtpPass is allowed: the SMTP form gets a fixed mask in it, never the
      // password — the plaintext and ciphertext checks above prove that.)
      if (/passwordHash|keyHash|"refreshToken"|"accessToken"/.test(text)) leaks.push(`${label}: secret field name in the response`);
    };
    for (const r of gets) {
      check(`client GET ${r.path}`, await call('GET', WS + r.path, { token: tokenA }));
      check(`staff GET ${r.path}`, await call('GET', `/api/v1/tenants/${a.tenant.id}${r.path}`, { token: opToken }));
    }
    check('staff GET /tenants', await call('GET', '/api/v1/tenants', { token: opToken }));
    check('staff GET /tenants/:id', await call('GET', `/api/v1/tenants/${a.tenant.id}`, { token: opToken }));
    check('client GET /me', await call('GET', '/api/v1/client/me', { token: tokenA }));
    check('staff GET /me', await call('GET', '/api/v1/operator/me', { token: opToken }));
    assert.ok(gets.length >= 30, `checked ${gets.length} read routes`);
    assert.deepEqual(leaks, []);
  });

  test('a company cannot grant itself paid features, or write into another company', async () => {
    await prisma.tenant.update({ where: { id: a.tenant.id }, data: { entImageUpload: false, entVoiceInput: false, entSpeechToSpeech: false } });
    const res = await call('PATCH', `${WS}/features`, { token: tokenA, body: { imagesEnabled: true, entImageUpload: true, entVoiceInput: true, entSpeechToSpeech: true } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const t = await prisma.tenant.findUnique({ where: { id: a.tenant.id } });
    assert.deepEqual([t.entImageUpload, t.entVoiceInput, t.entSpeechToSpeech], [false, false, false]);
    // Staff routes are the only way to change entitlements, and a company token cannot reach them.
    assert.equal((await call('PATCH', `/api/v1/tenants/${a.tenant.id}`, { token: tokenA, body: { entImageUpload: true } })).status, 401);

    // A tenantId in the body is ignored: the row lands in the caller's own company.
    const doc = await call('POST', `${WS}/documents`, { token: tokenA, body: { title: 'Planted', content: 'x', category: 'FAQ', tenantId: b.tenant.id } });
    assert.ok(ok2xx(doc.status), JSON.stringify(doc.body));
    const row = await prisma.tenantDocument.findFirst({ where: { title: 'Planted' } });
    assert.equal(row.tenantId, a.tenant.id);
    const prod = await call('POST', `${WS}/catalog/products`, { token: tokenA, body: { name: 'Planted P', sku: 'PP', price: '1', tenantId: b.tenant.id } });
    assert.equal(prod.status, 201);
    assert.equal((await prisma.productCatalog.findUnique({ where: { id: prod.body.id } })).tenantId, a.tenant.id);
  });

  test('no address a company types in can point the server at its own network', async () => {
    // A trap on this machine that answers anything with a real PNG and counts
    // every request: if any guard were missing, the server would reach it.
    const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    let hits = 0;
    const trap = require('http').createServer((req, res) => { hits += 1; res.writeHead(200, { 'content-type': 'image/png' }); res.end(PNG); });
    await new Promise((r) => trap.listen(0, '127.0.0.1', r));
    const port = trap.address().port;
    const internal = [`http://127.0.0.1:${port}/logo.png`, 'http://169.254.169.254/latest/meta-data/', 'http://10.0.0.5/', `http://[::ffff:127.0.0.1]:${port}/logo.png`];
    const asA = (method, path, body) => call(method, WS + path, { token: tokenA, body });
    const failures = [];
    // A refusal must come from the address check, not from a rate limit (429),
    // so the per-hour budgets are respected: 4 imports (of 5), 6 brand scans (of 6).
    const refused = (what, url, res) => {
      if (ok2xx(res.status) || res.status === 429) failures.push(`${what} ${url}: ${res.status}`);
    };
    for (const url of internal) {
      refused('POST /webhooks', url, await asA('POST', '/webhooks', { url, events: ['lead.created'] }));
      refused('POST /scrape', url, await asA('POST', '/scrape', { url, authorized: true }));
    }
    for (const url of internal.slice(0, 3)) {
      refused('POST /branding/scan', url, await asA('POST', '/branding/scan', { url }));
      // A pasted logo address is stored for visitors' browsers to load (so it is
      // accepted), but the server's own download of it must be refused: the trap
      // counts that, and no hosted copy may appear.
      await asA('PATCH', '/branding', { logoUrl: url });
    }
    const kit = await prisma.tenantBranding.findUnique({ where: { tenantId: a.tenant.id } });
    assert.equal(kit?.customLogoKey ?? null, null, 'no hosted copy of a private-network logo');
    for (const host of ['127.0.0.1', '10.0.0.5', '169.254.169.254', 'localhost']) {
      const smtp = await asA('PUT', '/smtp-config', { smtpHost: host, smtpPort: 25, smtpUser: 'u', smtpPass: 'p', smtpFrom: 'a@example.com' });
      if (ok2xx(smtp.status)) failures.push(`PUT /smtp-config ${host}: ${smtp.status}`);
    }
    for (const domain of ['127.0.0.1', '10.0.0.5', '169.254.169.254']) {
      const fd = await asA('POST', '/helpdesk/connect', { provider: 'freshdesk', freshdeskDomain: domain, apiKey: 'k' });
      if (fd.status !== 400) failures.push(`POST /helpdesk/connect ${domain}: ${fd.status}`);
    }
    await new Promise((r) => trap.close(r));
    assert.deepEqual(failures, []);
    assert.equal(hits, 0, 'nothing ever reached the private-network trap');
    // and none of the refused webhooks was stored
    const hooks = await prisma.tenantWebhook.findMany({ where: { tenantId: a.tenant.id } });
    assert.deepEqual(hooks.map((h) => h.url), ['https://example.com/alpha-hook']);
  });

  test('the public sign-in callbacks refuse a forged, expired or borrowed state before contacting any provider', async () => {
    const { signToken } = require('../../src/utils/authTokens');
    const secret = process.env.JWT_SECRET;
    const now = Math.floor(Date.now() / 1000);
    const claims = { tenantId: b.tenant.id, region: 'in', provider: 'google', actor: 'x' };
    const callbacks = {
      crm_oauth: '/api/v1/public/crm/zoho/callback',
      email_oauth: '/api/v1/public/email/google/callback',
      sheets_oauth: '/api/v1/public/sheets/callback',
      hubspot_oauth: '/api/v1/public/hubspot/callback'
    };
    // Count every request the server makes to anywhere but itself.
    const realFetch = globalThis.fetch;
    let outbound = 0;
    globalThis.fetch = (url, opts) => {
      if (!String(url?.url || url).startsWith(server.base)) outbound += 1;
      return realFetch(url, opts);
    };
    const failures = [];
    try {
      for (const [typ, path] of Object.entries(callbacks)) {
        const other = Object.keys(callbacks).find((t) => t !== typ);
        const forged = {
          wrongSecret: jwt.sign({ ...claims, typ }, 'some-other-secret'),
          expired: jwt.sign({ ...claims, typ, exp: now - 60 }, secret),
          otherFlowsState: signToken(other, claims),
          clientSession: tokenB
        };
        for (const [kind, state] of Object.entries(forged)) {
          const res = await realFetch(`${server.base}${path}?code=abc&state=${encodeURIComponent(state)}`, { redirect: 'manual' });
          const where = res.headers.get('location');
          const reason = where ? new URL(where).searchParams.get('reason') : (await res.json()).reason;
          if (reason !== 'expired') failures.push(`${path} with ${kind}: ${res.status} ${reason}`);
        }
      }
    } finally {
      globalThis.fetch = realFetch;
    }
    assert.deepEqual(failures, []);
    assert.equal(outbound, 0, 'no provider was contacted for a forged state');
    const t = b.tenant.id;
    const rows = await Promise.all([
      prisma.tenantCRMIntegration.count({ where: { tenantId: t } }),
      prisma.tenantEmailSettings.count({ where: { tenantId: t, refreshToken: { not: null } } }),
      prisma.tenantSheetSync.count({ where: { tenantId: t, refreshToken: { not: null } } })
    ]);
    assert.deepEqual(rows, [0, 0, 0], 'company B gained no connection');
  });

  test('the widget refuses a revoked key, a missing key, and another company\'s key', async () => {
    const chat = (slug, apiKey) => call('POST', `/api/v1/tenant-chat/${slug}/chat`, { apiKey, body: { query: 'hello' } });
    assert.equal((await chat(a.tenant.slug, undefined)).status, 401);
    assert.equal((await chat(a.tenant.slug, b.apiKey)).status, 401);
    assert.equal((await chat(a.tenant.slug, `${a.apiKey}x`)).status, 401);
    const { issueApiKey } = require('../../src/utils/tenantApiKeys');
    const spare = await issueApiKey(prisma, a.tenant.id, 'to-revoke');
    const keyRow = await prisma.tenantApiKey.findFirst({ where: { tenantId: a.tenant.id, label: 'to-revoke' } });
    const del = await call('DELETE', `${WS}/api-keys/${keyRow.id}`, { token: tokenA });
    assert.equal(del.status, 200);
    assert.equal((await chat(a.tenant.slug, spare.key)).status, 401);
  });
});
