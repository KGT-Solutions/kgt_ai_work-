const { test, describe, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { skipReason, loadStack, startServer, http, createTenant, signIn, dropTenants } = require('../support/realStack');
// getTraffic caches its payload per tenant/variant (services/trafficInsights.js).
// These tests mutate rows and settings and immediately re-query the same
// tenant+window, so clear that process-wide cache before each test — and again
// mid-test wherever a mutation must be reflected by the very next request.
const { clearTrafficCache } = require('../../src/services/trafficInsights');

// GET /usage/traffic against a REAL database: the timezone shift happens in
// Postgres, only visitor questions count, the bot filter and the window hold,
// and one company never sees another's traffic.

describe('traffic insights (real PostgreSQL)', { skip: skipReason }, () => {
  let prisma, server, a, b, tokenA, tokenB;
  // 2 days ago at 20:30 UTC = 02:00 the next day in Asia/Kolkata (UTC+5:30).
  const at = new Date();
  at.setUTCDate(at.getUTCDate() - 2);
  at.setUTCHours(20, 30, 0, 0);
  const kolkataDow = new Date(at.getTime() + 5.5 * 3600e3).getUTCDay();

  before(async () => {
    const stack = loadStack();
    prisma = stack.prisma;
    server = await startServer(stack.app);
    a = await createTenant(prisma, { name: 'TrafficA' });
    b = await createTenant(prisma, { name: 'TrafficB' });
    tokenA = await signIn(server.base, a);
    tokenB = await signIn(server.base, b);
    await prisma.tenantEscalationSettings.create({ data: { tenantId: a.tenant.id, businessTimezone: 'Asia/Kolkata' } });

    const sales = await prisma.chatSession.create({ data: { tenantId: a.tenant.id, botType: 'sales' } });
    const support = await prisma.chatSession.create({ data: { tenantId: a.tenant.id, botType: 'support' } });
    const msgs = [];
    for (let i = 0; i < 3; i++) msgs.push({ sessionId: sales.id, role: 'user', content: 'q', botType: 'sales', createdAt: at });
    msgs.push({ sessionId: sales.id, role: 'assistant', content: 'a', botType: 'sales', createdAt: at }); // replies never count
    msgs.push({ sessionId: support.id, role: 'user', content: 'q', botType: 'support', createdAt: at });
    // 10 days old: inside 30d, outside 7d.
    msgs.push({ sessionId: support.id, role: 'user', content: 'old', botType: 'support', createdAt: new Date(Date.now() - 10 * 86400e3) });
    await prisma.chatMessage.createMany({ data: msgs });

    const other = await prisma.chatSession.create({ data: { tenantId: b.tenant.id, botType: 'sales' } });
    await prisma.chatMessage.create({ data: { sessionId: other.id, role: 'user', content: 'b', botType: 'sales', createdAt: at } });
  });

  beforeEach(() => clearTrafficCache());

  after(async () => {
    await dropTenants(prisma, [a, b]);
    await server?.close();
    await prisma?.$disconnect();
  });

  const get = (token, qs) => http(server.base, 'GET', `/api/v1/client/workspace/usage/traffic?${qs}`, { token });

  test('buckets in the business timezone; only visitor questions; visitors = distinct conversations', async () => {
    const r = await get(tokenA, 'days=7&tz=America/New_York'); // the business zone wins over the browser's
    assert.equal(r.status, 200);
    assert.equal(r.body.timezone, 'Asia/Kolkata');
    assert.deepEqual(r.body.grid[kolkataDow][2], { questions: 4, visitors: 2 });
    assert.equal(r.body.totals.questions, 4);
    assert.equal(r.body.totals.visitors, 2);
  });

  test('the window: 30 days includes the 10-day-old question, 7 does not', async () => {
    assert.equal((await get(tokenA, 'days=30')).body.totals.questions, 5);
    assert.equal((await get(tokenA, 'days=7')).body.totals.questions, 4);
  });

  test('the bot filter', async () => {
    assert.equal((await get(tokenA, 'days=7&bot=sales')).body.totals.questions, 3);
    assert.equal((await get(tokenA, 'days=7&bot=support')).body.totals.questions, 1);
  });

  test('no business zone: the browser zone is used, and a junk one falls back to UTC', async () => {
    const r = await get(tokenB, 'days=7&tz=Asia/Kolkata');
    assert.equal(r.body.timezone, 'Asia/Kolkata');
    assert.equal(r.body.grid[kolkataDow][2].questions, 1);
    const junk = await get(tokenB, `days=7&tz=${encodeURIComponent("UTC'--")}`);
    assert.equal(junk.status, 200);
    assert.equal(junk.body.timezone, 'UTC');
    assert.equal(junk.body.grid[at.getUTCDay()][20].questions, 1);
  });

  test('business hours with a blank timezone are UTC, so the card uses UTC (not the browser zone) — "outside hours" stays true', async () => {
    await prisma.tenantEscalationSettings.create({ data: { tenantId: b.tenant.id, businessHours: { mon: [['09:00', '17:00']] } } });
    try {
      const r = await get(tokenB, 'days=7&tz=Asia/Kolkata');
      assert.equal(r.body.timezone, 'UTC');
      assert.equal(r.body.grid[at.getUTCDay()][20].questions, 1);
    } finally {
      await prisma.tenantEscalationSettings.delete({ where: { tenantId: b.tenant.id } });
    }
  });

  test('a chat auto-paused as spam is not traffic; resumed or manually paused chats count', async () => {
    const spam = await prisma.chatSession.create({ data: { tenantId: b.tenant.id, botType: 'sales', pausedAt: new Date(), pauseReason: 'spam' } });
    const manual = await prisma.chatSession.create({ data: { tenantId: b.tenant.id, botType: 'sales', pausedAt: new Date(), pauseReason: 'manual' } });
    await prisma.chatMessage.createMany({ data: [
      ...Array.from({ length: 30 }, () => ({ sessionId: spam.id, role: 'user', content: 'buy now', botType: 'sales', createdAt: at })),
      { sessionId: manual.id, role: 'user', content: 'q', botType: 'sales', createdAt: at }
    ] });
    try {
      assert.equal((await get(tokenB, 'days=7')).body.totals.questions, 2, 'the 30 spam messages are left out');
      await prisma.chatSession.update({ where: { id: spam.id }, data: { pausedAt: null, pauseReason: null } }); // a person resumed it
      clearTrafficCache(); // the resume must show on the very next request, not after the TTL
      assert.equal((await get(tokenB, 'days=7')).body.totals.questions, 32);
    } finally {
      await prisma.chatSession.deleteMany({ where: { id: { in: [spam.id, manual.id] } } });
    }
  });

  test('tenant isolation: each company counts only its own visitors', async () => {
    assert.equal((await get(tokenB, 'days=30')).body.totals.questions, 1);
    assert.equal((await get(tokenA, 'days=30')).body.totals.questions, 5);
  });
});
