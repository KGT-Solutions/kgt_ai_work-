const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { skipReason, loadStack, startServer, http, createTenant, dropTenants, freshIp, uid } = require('../support/realStack');

// The per-company chat cap (services/tenantChat.js chatCapFor), end to end:
//
//   - it counts only turns that called the AI: greetings, small talk and
//     cached answers are free, and so is a turn where the AI was down;
//   - AI turns from ANY visitor share one allowance per company, and one
//     company reaching it never affects another;
//   - KGT staff can give one company its own cap (PATCH /api/v1/tenants/:id
//     chatRateLimitMax), see the cap in force (chatCap), and put it back on
//     the default with null; bad values are refused, by the API and by the
//     database's own CHECK.
//
// The AI provider is a fetch stand-in in this process; nothing leaves the machine.

const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const realFetch = globalThis.fetch;
const ai = { down: false, calls: 0 };
globalThis.fetch = async (input, opts = {}) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.startsWith('https://api.groq.com/')) return realFetch(input, opts);
  const data = JSON.parse(opts.body);
  const system = data.messages.find((m) => m.role === 'system')?.content || '';
  const user = data.messages.find((m) => m.role === 'user')?.content || '';
  let text = null;
  if (/spam and abuse filter/.test(system)) text = 'OK';
  else if (/reference material only/.test(user)) text = 'The Orbit Desk costs Rs 24,999.\nSOURCE_EXCERPT: 1';
  if (text === null || ai.down) return reply(503, { error: { message: 'unavailable' } });
  ai.calls += 1;
  return reply(200, { choices: [{ message: { content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 50, completion_tokens: 10 } });
};

const DOC = { title: 'Pricing', content: 'The Orbit Desk costs Rs 24,999 and ships in 5 working days.' };

describe('db: per-company chat cap', { skip: skipReason }, () => {
  let server, prisma, staffToken, operatorId, answerCache;
  const companies = [];

  before(async () => {
    const stack = loadStack();
    prisma = stack.prisma;
    Object.assign(process.env, {
      GROQ_API_KEY: 'chat-cap-fake-key', LLM_PRIMARY: 'groq', LLM_FALLBACK: '',
      TENANT_CHAT_RATE_LIMIT_MAX: '3', TENANT_CHAT_RATE_LIMIT_WINDOW_MIN: '10'
    });
    ({ answerCache } = require('../../src/engine/answerCache'));
    server = await startServer(stack.app);
    for (const name of ['Capped', 'Neighbour']) companies.push(await createTenant(prisma, { name, documents: [DOC] }));
    const { hashPassword } = require('../../src/utils/password');
    const email = `${uid('op')}@example.test`;
    operatorId = (await prisma.operator.create({ data: { email, name: 'Cap Op', passwordHash: hashPassword('operator-pass-123') } })).id;
    const login = await http(server.base, 'POST', '/api/v1/operator/login', { body: { email, password: 'operator-pass-123' } });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    staffToken = login.body.token;
  });

  after(async () => {
    globalThis.fetch = realFetch;
    await dropTenants(prisma, companies);
    if (operatorId) await prisma.operator.delete({ where: { id: operatorId } });
    await server?.close();
    await prisma?.$disconnect();
  });

  let n = 0;
  const ask = (c, query) => http(server.base, 'POST', `/api/v1/tenant-chat/${c.tenant.slug}/chat`, { apiKey: c.apiKey, body: { query, botType: 'sales' }, ip: freshIp() });
  const aiTurn = (c) => { n += 1; return ask(c, `How much does the Orbit Desk cost? (visitor ${n})`); };
  const staff = (method, path, body) => http(server.base, method, `/api/v1/tenants${path}`, { token: staffToken, body });
  const resetWindow = async () => {
    const { store, keys } = require('../../src/lib/sharedStore');
    for (const c of companies) await store().del(keys.rateLimit('tenant-chat', c.tenant.id));
  };

  test('greetings and small talk never use up the allowance', async () => {
    await resetWindow();
    for (let i = 0; i < 8; i++) {
      const r = await ask(companies[0], i % 2 ? 'hello' : 'thanks!');
      assert.equal(r.status, 200, `free turn ${i}: ${r.status} ${JSON.stringify(r.body)}`);
    }
    assert.equal(ai.calls, 0, 'none of them reached the AI');
  });

  test('AI turns from different visitors share the allowance: the 4th of 3 is refused', async () => {
    await resetWindow();
    for (let i = 0; i < 3; i++) {
      const r = await aiTurn(companies[0]);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.match(r.body.answer, /24,999/);
    }
    const over = await aiTurn(companies[0]);
    assert.equal(over.status, 429);
    assert.match(over.body.error, /Too many chat requests/);
  });

  test('when the cap is reached, another company is unaffected', async () => {
    const r = await aiTurn(companies[1]);
    assert.equal(r.status, 200, JSON.stringify(r.body));
  });

  test('cached answers are free: the same question asked again does not count', async () => {
    await resetWindow();
    answerCache.clear();
    const q = 'How much does the Orbit Desk cost? (asked by many)';
    const first = await ask(companies[0], q);
    assert.equal(first.status, 200);
    const before = ai.calls;
    for (let i = 0; i < 6; i++) {
      const again = await ask(companies[0], q);
      assert.equal(again.status, 200, `repeat ${i}: ${again.status}`);
      assert.match(again.body.answer, /24,999/);
    }
    assert.equal(ai.calls, before, 'served from the cache, no AI calls');
    // One AI turn used so far: two more fit, the next is refused.
    assert.equal((await aiTurn(companies[0])).status, 200);
    assert.equal((await aiTurn(companies[0])).status, 200);
    assert.equal((await aiTurn(companies[0])).status, 429);
  });

  test('a turn where the AI was down does not count', async () => {
    await resetWindow();
    ai.down = true;
    try {
      for (let i = 0; i < 5; i++) {
        const r = await aiTurn(companies[0]);
        assert.equal(r.status, 200, 'the visitor gets the polite outage reply');
      }
    } finally {
      ai.down = false;
    }
    for (let i = 0; i < 3; i++) assert.equal((await aiTurn(companies[0])).status, 200, `AI turn ${i} after the outage`);
  });

  test('staff see the cap in force; a company without its own uses the default', async () => {
    const r = await staff('GET', `/${companies[0].tenant.id}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.chatRateLimitMax, null);
    assert.deepEqual(r.body.chatCap, { max: 3, isDefault: true, windowMinutes: 10 });
    const list = await staff('GET', '');
    const row = list.body.find((t) => t.id === companies[0].tenant.id);
    assert.deepEqual(row.chatCap, { max: 3, isDefault: true, windowMinutes: 10 });
  });

  test('staff give one company its own cap; it applies at once and only to that company', async () => {
    await resetWindow();
    const set = await staff('PATCH', `/${companies[0].tenant.id}`, { chatRateLimitMax: 6 });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.equal(set.body.chatRateLimitMax, 6);
    assert.deepEqual(set.body.chatCap, { max: 6, isDefault: false, windowMinutes: 10 });
    for (let i = 0; i < 6; i++) assert.equal((await aiTurn(companies[0])).status, 200, `AI turn ${i + 1} of 6`);
    assert.equal((await aiTurn(companies[0])).status, 429);
    // The neighbour is still on the default of 3.
    for (let i = 0; i < 3; i++) assert.equal((await aiTurn(companies[1])).status, 200);
    assert.equal((await aiTurn(companies[1])).status, 429);
  });

  test('null puts the company back on the default', async () => {
    const back = await staff('PATCH', `/${companies[0].tenant.id}`, { chatRateLimitMax: null });
    assert.equal(back.status, 200);
    assert.equal(back.body.chatRateLimitMax, null);
    assert.equal(back.body.chatCap.isDefault, true);
    const row = await prisma.tenant.findUnique({ where: { id: companies[0].tenant.id } });
    assert.equal(row.chatRateLimitMax, null);
  });

  test('bad values are refused by the API, and by the database itself', async () => {
    for (const bad of [0, -5, 1.5, 100001, '50', true]) {
      const r = await staff('PATCH', `/${companies[0].tenant.id}`, { chatRateLimitMax: bad });
      assert.equal(r.status, 400, `${JSON.stringify(bad)} → ${r.status}`);
    }
    assert.equal((await prisma.tenant.findUnique({ where: { id: companies[0].tenant.id } })).chatRateLimitMax, null, 'nothing was written');
    await assert.rejects(
      prisma.tenant.update({ where: { id: companies[0].tenant.id }, data: { chatRateLimitMax: 0 } }),
      /Tenant_chatRateLimitMax_check|check constraint/i
    );
  });

  test('a company cannot set its own cap', async () => {
    const { signIn } = require('../support/realStack');
    const token = await signIn(server.base, companies[0]);
    const r = await http(server.base, 'PATCH', `/api/v1/tenants/${companies[0].tenant.id}`, { token, body: { chatRateLimitMax: 100000 } });
    assert.ok([401, 403].includes(r.status), `a company token on the staff route: ${r.status}`);
    assert.equal((await prisma.tenant.findUnique({ where: { id: companies[0].tenant.id } })).chatRateLimitMax, null);
  });
});
