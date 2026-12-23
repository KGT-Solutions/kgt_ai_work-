const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { skipReason, loadStack, startServer, http, createTenant, dropTenants, freshIp } = require('../support/realStack');

// What a visitor sees when something the chat depends on fails or is under
// pressure, against the real app and a real database:
//
//   - an AI provider that hangs is given up on after LLM_TIMEOUT_MS, so the
//     visitor gets a polite reply in seconds, not a spinner that never ends;
//   - a provider that is down hands the question to the next in the chain;
//   - the polite outage reply is never cached, so the next ask after the
//     provider recovers gets a real answer;
//   - with Redis unreachable, chat keeps answering promptly (rate limits fail
//     open, caches are bypassed; lib/sharedStore/redisDriver.js);
//   - many visitors at once, and one visitor sending several messages at once,
//     all get answers and every message is kept.
//
// AI providers are answered by a fetch stand-in in this process, so the real
// llmClient, prompt building and reply parsing run; nothing leaves the machine.

const QUESTION = 'How much does the Orbit Desk cost?';
const ANSWER = 'The Orbit Desk costs Rs 24,999.\nSOURCE_EXCERPT: 1';
const DOC = { title: 'Pricing', content: 'The Orbit Desk costs Rs 24,999 and ships in 5 working days. The Halo Chair costs Rs 12,499.' };

// groq / anthropic: 'ok' answers, 'down' is a 503, 'hang' never answers (until the caller gives up)
const providers = { groq: 'ok', anthropic: 'ok', delayMs: 0 };
const calls = { groq: 0, anthropic: 0 };

const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const realFetch = globalThis.fetch;

function answerFor(system, user) {
  if (/spam and abuse filter/.test(system)) return 'OK';
  if (!/reference material only/.test(user)) return null;
  return /Orbit Desk/.test(user) ? ANSWER : 'NO_ANSWER_IN_TENANT_KB';
}

function hang(signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  });
}

async function standIn(input, opts = {}) {
  const url = String(input instanceof Request ? input.url : input);
  const isGroq = url.startsWith('https://api.groq.com/');
  const isAnthropic = url.startsWith('https://api.anthropic.com/');
  if (!isGroq && !isAnthropic) return realFetch(input, opts);
  const name = isGroq ? 'groq' : 'anthropic';
  calls[name] += 1;
  const data = JSON.parse(opts.body);
  const system = isGroq ? (data.messages.find((m) => m.role === 'system')?.content || '') : (data.system || '');
  const user = data.messages.find((m) => m.role === 'user')?.content || '';
  const text = answerFor(system, user);
  const mode = providers[name];
  if (text !== null && mode === 'hang') return hang(opts.signal);
  if (providers.delayMs) await new Promise((r) => setTimeout(r, providers.delayMs));
  if (text === null || mode === 'down') return reply(503, { error: { message: 'unavailable' } });
  return isGroq
    ? reply(200, { choices: [{ message: { content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 20 } })
    : reply(200, { content: [{ type: 'text', text }], usage: { input_tokens: 100, output_tokens: 20 } });
}

describe('db: reliability under failure and load', { skip: skipReason }, () => {
  let server, prisma, sharedStore, answerCache;
  const companies = [];
  const savedEnv = {};

  before(async () => {
    const stack = loadStack();
    prisma = stack.prisma;
    for (const k of ['GROQ_API_KEY', 'ANTHROPIC_API_KEY', 'LLM_PRIMARY', 'LLM_FALLBACK', 'LLM_TIMEOUT_MS', 'SHARED_STORE', 'REDIS_URL']) savedEnv[k] = process.env[k];
    Object.assign(process.env, {
      GROQ_API_KEY: 'reliability-fake-groq', ANTHROPIC_API_KEY: 'reliability-fake-anthropic',
      LLM_PRIMARY: 'groq', LLM_FALLBACK: '', LLM_TIMEOUT_MS: '400'
    });
    globalThis.fetch = standIn;
    sharedStore = require('../../src/lib/sharedStore');
    ({ answerCache } = require('../../src/engine/answerCache'));
    server = await startServer(stack.app);
    for (const name of ['Steady', 'Busy']) companies.push(await createTenant(prisma, { name, documents: [DOC] }));
  });

  after(async () => {
    globalThis.fetch = realFetch;
    await dropTenants(prisma, companies);
    await server?.close();
    for (const [k, v] of Object.entries(savedEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    await prisma?.$disconnect();
  });

  const chat = (c, body, ip = freshIp()) => http(server.base, 'POST', `/api/v1/tenant-chat/${c.tenant.slug}/chat`, { apiKey: c.apiKey, body: { botType: 'sales', ...body }, ip });
  const clearCache = () => answerCache.clear();
  const timed = async (fn) => { const t = Date.now(); const r = await fn(); return { r, ms: Date.now() - t }; };

  test('baseline: the question is answered from the documents', async () => {
    const r = await chat(companies[0], { query: QUESTION });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.match(r.body.answer, /24,999/);
  });

  test('a provider that hangs is abandoned after LLM_TIMEOUT_MS; the visitor gets a polite reply in seconds', async () => {
    clearCache();
    providers.groq = 'hang';
    try {
      const { r, ms } = await timed(() => chat(companies[0], { query: `${QUESTION} Please hurry.` }));
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.ok(r.body.answer && !/error|exception|groq|timeout|abort/i.test(r.body.answer), r.body.answer);
      assert.ok(!/24,999/.test(r.body.answer));
      assert.ok(ms < 5000, `answered in ${ms}ms with a 400ms provider timeout`);
    } finally {
      providers.groq = 'ok';
    }
  });

  test('when the first provider is down, the next one in the chain answers', async () => {
    clearCache();
    process.env.LLM_FALLBACK = 'anthropic';
    providers.groq = 'down';
    const before = calls.anthropic;
    try {
      const r = await chat(companies[0], { query: `${QUESTION} In rupees?` });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.match(r.body.answer, /24,999/, 'the fallback provider gave the real answer');
      assert.ok(calls.anthropic > before, 'the fallback was called');
    } finally {
      providers.groq = 'ok';
      process.env.LLM_FALLBACK = '';
    }
  });

  test('the outage reply is never cached: once the provider is back, the same question gets a real answer', async () => {
    clearCache();
    const q = `${QUESTION} (asked during the outage)`;
    providers.groq = 'down';
    let during;
    try {
      during = await chat(companies[0], { query: q });
    } finally {
      providers.groq = 'ok';
    }
    assert.equal(during.status, 200);
    assert.ok(!/24,999/.test(during.body.answer));
    const after = await chat(companies[0], { query: q });
    assert.equal(after.status, 200);
    assert.match(after.body.answer, /24,999/, `recovered: ${after.body.answer}`);
  });

  test('with Redis unreachable, chat still answers promptly', async () => {
    clearCache();
    Object.assign(process.env, { SHARED_STORE: 'redis', REDIS_URL: 'redis://127.0.0.1:1' });
    sharedStore.resetStore();
    try {
      // Same visitor IP for several turns: rate-limit windows can't be counted
      // without Redis, and the limiter fails open rather than refusing everyone.
      const ip = freshIp();
      let first;
      for (let i = 0; i < 3; i++) {
        const { r, ms } = await timed(() => chat(companies[1], { query: `${QUESTION} #${i}` }, ip));
        first = first || r;
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.match(r.body.answer, /24,999/);
        assert.ok(ms < 1500, `turn ${i} took ${ms}ms with Redis down (it was 4–6s before the driver failed fast)`);
      }
      assert.equal(sharedStore.store().name, 'redis', 'the turns above really ran on the Redis driver');
    } finally {
      await sharedStore.closeStore();
      Object.assign(process.env, { SHARED_STORE: savedEnv.SHARED_STORE ?? 'memory' });
      if (savedEnv.REDIS_URL === undefined) delete process.env.REDIS_URL; else process.env.REDIS_URL = savedEnv.REDIS_URL;
      sharedStore.resetStore();
    }
  });

  test('40 visitors at once across two companies are all answered, with a slow provider', async () => {
    clearCache();
    providers.delayMs = 150;
    try {
      const turns = Array.from({ length: 40 }, (_, i) => chat(companies[i % 2], { query: `${QUESTION} Visitor ${i}.` }));
      const { r: results, ms } = await timed(() => Promise.all(turns));
      const bad = results.filter((r) => r.status !== 200 || !/24,999/.test(r.body.answer || ''));
      assert.equal(bad.length, 0, `failed turns: ${JSON.stringify(bad.slice(0, 3).map((r) => [r.status, r.body]))}`);
      assert.ok(ms < 15000, `40 parallel turns took ${ms}ms`);
      const sessions = new Set(results.map((r) => r.body.sessionId));
      assert.equal(sessions.size, 40, 'each visitor got their own conversation');
    } finally {
      providers.delayMs = 0;
    }
  });

  test('one visitor sending 5 messages at once: every message and reply is kept, the count adds up', async () => {
    clearCache();
    const c = companies[0];
    const ip = freshIp();
    const first = await chat(c, { query: QUESTION }, ip);
    const sessionId = first.body.sessionId;
    assert.ok(sessionId);
    providers.delayMs = 100;
    let results;
    try {
      results = await Promise.all(Array.from({ length: 5 }, (_, i) => chat(c, { query: `${QUESTION} Item ${i}.`, sessionId }, ip)));
    } finally {
      providers.delayMs = 0;
    }
    for (const r of results) {
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.sessionId, sessionId);
    }
    const session = await prisma.chatSession.findUnique({ where: { id: sessionId } });
    const messages = await prisma.chatMessage.count({ where: { sessionId } });
    assert.equal(messages, 12, '6 turns = 6 questions + 6 replies');
    assert.equal(session.messageCount, 12, 'the running count was not lost to a race');
  });
});
