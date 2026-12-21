// A company that deploys one bot (Tenant.botPreference 'sales' or 'support')
// must never have the other one answer: not by chat, not by voice, not through
// the connect form — whatever an old embed snippet still asks for. The widget's
// /theme tells it which bots are live. The dashboard sandbox is exempt.
// Tenants, keys and the database are in-memory stand-ins; nothing reaches a
// provider (a refused request is turned away before any engine or STT call).

const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret';
process.env.OPENAI_API_KEY = 'sk-test';

const chatEngine = require('../../src/engine/chatEngine');
let engineCalls = 0;
chatEngine.getEngineAnswer = async () => { engineCalls += 1; return { answer: 'ok', confidence: 0.9, answered: true, offTopic: false }; };

const prisma = require('../../src/lib/prisma');
const { resetStore } = require('../../src/lib/sharedStore');
const tenantChatRouter = require('../../src/routes/tenantChat.routes');
const { parseBotType, assertBotDeployed, ChatRequestError } = require('../../src/services/tenantChat');
const { runVoiceChat } = require('../../src/services/voiceChat');
const { submitConnectForm } = require('../../src/services/connectForm');
const { isBotDeployed, defaultBotFor, noteUndeployedBot, _lastLogged } = require('../../src/services/botAccess');
const { hashApiKey } = require('../../src/utils/tenantApiKeys');

const KEY = `tk_${'s'.repeat(48)}`;
const TENANTS = [
  { id: 't-sales', slug: 'sales-only', active: true, botPreference: 'sales' },
  { id: 't-support', slug: 'support-only', active: true, botPreference: 'support' },
  { id: 't-both', slug: 'both-bots', active: true, botPreference: 'both' }
];
const [SALES_ONLY, SUPPORT_ONLY, BOTH] = TENANTS;

let server;
let base;
let leadWrites;
let currentTenantId = null;

before(async () => {
  prisma.tenant.findUnique = async ({ where }) => TENANTS.find((t) => t.slug === where.slug) || null;
  // One shared key string; the row is reported as belonging to the tenant being
  // asked about (the router looks the tenant up first, then the key).
  prisma.tenantApiKey.findUnique = async ({ where }) => (where.keyHash === hashApiKey(KEY)
    ? { id: 'k-1', tenantId: currentTenantId, revokedAt: null, lastUsedAt: new Date(), allowedOrigins: [] }
    : null);
  const lookup = prisma.tenant.findUnique;
  prisma.tenant.findUnique = async (args) => {
    const t = await lookup(args);
    currentTenantId = t ? t.id : null;
    return t;
  };
  const app = express();
  app.use(express.json());
  app.use('/api/v1/tenant-chat', tenantChatRouter);
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
beforeEach(() => {
  resetStore();
  engineCalls = 0;
  leadWrites = 0;
  _lastLogged.clear();
  prisma.lead = new Proxy({}, { get: () => async () => { leadWrites += 1; return {}; } });
});

const post = (slug, path, body) => fetch(`${base}/api/v1/tenant-chat/${slug}/${path}`, {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-tenant-api-key': KEY }, body: JSON.stringify(body)
});
const theme = async (slug) => {
  const res = await fetch(`${base}/api/v1/tenant-chat/${slug}/theme`, { headers: { 'x-tenant-api-key': KEY } });
  assert.equal(res.status, 200);
  return res.json();
};

describe('which bots a company deploys', () => {
  test('isBotDeployed follows botPreference; a missing preference means both', () => {
    assert.equal(isBotDeployed(SALES_ONLY, 'sales'), true);
    assert.equal(isBotDeployed(SALES_ONLY, 'support'), false);
    assert.equal(isBotDeployed(SUPPORT_ONLY, 'sales'), false);
    assert.equal(isBotDeployed(BOTH, 'sales'), true);
    assert.equal(isBotDeployed(BOTH, 'support'), true);
    assert.equal(isBotDeployed({ id: 'legacy' }, 'sales'), true);
  });

  test('a request naming no bot goes to the only deployed bot, else support', () => {
    assert.equal(defaultBotFor(SALES_ONLY), 'sales');
    assert.equal(parseBotType({}, SALES_ONLY).value, 'sales');
    assert.equal(parseBotType({}, SUPPORT_ONLY).value, 'support');
    assert.equal(parseBotType({}, BOTH).value, 'support');
    assert.equal(parseBotType({}).value, 'support', 'no tenant → the old default');
    assert.equal(parseBotType({ bot: 'Sales' }, SUPPORT_ONLY).value, 'sales', 'an explicit bot is still parsed as asked');
  });

  test('assertBotDeployed refuses a live request for an undeployed bot, never the sandbox', () => {
    assert.throws(() => assertBotDeployed({ tenant: SALES_ONLY, botType: 'support', sandbox: false, route: 'chat' }),
      (err) => err instanceof ChatRequestError && err.statusCode === 403 && err.extra.botUnavailable === true);
    assert.doesNotThrow(() => assertBotDeployed({ tenant: SALES_ONLY, botType: 'support', sandbox: true, route: 'chat' }));
    assert.doesNotThrow(() => assertBotDeployed({ tenant: SALES_ONLY, botType: 'sales', sandbox: false, route: 'chat' }));
  });

  test('the outdated-snippet warning is logged once an hour per company, bot and route', () => {
    const now = 1_000_000;
    assert.equal(noteUndeployedBot(SALES_ONLY, 'support', 'chat', now), true);
    assert.equal(noteUndeployedBot(SALES_ONLY, 'support', 'chat', now + 1000), false);
    assert.equal(noteUndeployedBot(SALES_ONLY, 'support', 'form', now + 1000), true, 'another route logs on its own');
    assert.equal(noteUndeployedBot(SALES_ONLY, 'support', 'chat', now + 60 * 60 * 1000), true, 'again after an hour');
  });
});

describe('live widget routes', () => {
  test('/chat: the undeployed bot is refused with 403 botUnavailable and no engine call', async () => {
    const res = await post(SALES_ONLY.slug, 'chat', { query: 'my order is broken', botType: 'support' });
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.botUnavailable, true);
    assert.match(body.error, /isn’t available/);
    assert.equal(engineCalls, 0);

    const res2 = await post(SUPPORT_ONLY.slug, 'chat', { query: 'how much is it?', bot: 'sales' });
    assert.equal(res2.status, 403);
  });

  test('/form: the undeployed bot takes no Lead or Ticket', async () => {
    const res = await post(SUPPORT_ONLY.slug, 'form', { botType: 'sales', name: 'Ann', email: 'ann@example.com', message: 'A demo please' });
    assert.equal(res.status, 403);
    assert.match((await res.json()).error, /isn’t available/);
    assert.equal(leadWrites, 0);
  });

  test('/theme lists only the deployed bots', async () => {
    const sales = await theme(SALES_ONLY.slug);
    assert.deepEqual(sales.bots, ['sales']);

    const support = await theme(SUPPORT_ONLY.slug);
    assert.deepEqual(support.bots, ['support']);

    const both = await theme(BOTH.slug);
    assert.deepEqual(both.bots, ['support', 'sales']);
  });
});

describe('speech-to-speech and the form service', () => {
  test('voice: refused before any speech-to-text spend', async () => {
    let providerCalls = 0;
    const deps = { fetchImpl: async () => { providerCalls += 1; throw new Error('must not be called'); } };
    await assert.rejects(
      runVoiceChat({ tenant: SALES_ONLY, audio: { buffer: Buffer.alloc(64) }, body: { botType: 'support' }, deps }),
      (err) => err.statusCode === 403 && err.extra?.botUnavailable === true
    );
    assert.equal(providerCalls, 0);
  });

  test('form service: the sandbox still accepts a test submission for any bot', async () => {
    const out = await submitConnectForm({
      tenant: SUPPORT_ONLY, sandbox: true,
      body: { botType: 'sales', name: 'Ann', email: 'ann@example.com', message: 'A demo please' }
    });
    assert.equal(out.sandbox, true);
  });
});
