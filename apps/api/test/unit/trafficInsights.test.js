// "When visitors chat" (services/trafficInsights.js): the pure shaping of the
// weekday × hour counts into the Overview card's grid and plain-language facts.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://u:p@localhost:5432/db?schema=public';
const {
  buildTraffic, parseTrafficQuery, resolveTimezone, isOpenHour, MIN_QUESTIONS,
  getTraffic, clearTrafficCache, TRAFFIC_CACHE_TTL_MS
} = require('../../src/services/trafficInsights');

const opts = { days: 30, timezone: 'Asia/Kolkata', visitors: 9 };

describe('trafficInsights', () => {
  test('days is only 7 or 30 (retention keeps 30); bot only sales/support', () => {
    assert.deepEqual(parseTrafficQuery({ days: '7', bot: 'sales' }), { days: 7, bot: 'sales' });
    assert.deepEqual(parseTrafficQuery({ days: '90', bot: 'x' }), { days: 30, bot: null });
    assert.deepEqual(parseTrafficQuery({}), { days: 30, bot: null });
  });

  test('timezone: the first valid zone wins, junk is skipped, UTC last', () => {
    assert.equal(resolveTimezone(null, 'Asia/Kolkata'), 'Asia/Kolkata');
    assert.equal(resolveTimezone('Europe/London', 'Asia/Kolkata'), 'Europe/London');
    assert.equal(resolveTimezone("UTC'; DROP TABLE x;--", 'Not/AZone'), 'UTC');
    assert.equal(resolveTimezone(undefined, ''), 'UTC');
  });

  test('a 7 × 24 grid, zero-filled, with hour and day totals', () => {
    const t = buildTraffic([{ dow: 2, hour: 15, questions: 12, visitors: 5 }, { dow: 3, hour: 15, questions: 8, visitors: 4 }], opts);
    assert.equal(t.grid.length, 7);
    assert.ok(t.grid.every((r) => r.length === 24));
    assert.deepEqual(t.grid[2][15], { questions: 12, visitors: 5 });
    assert.deepEqual(t.grid[0][0], { questions: 0, visitors: 0 });
    assert.equal(t.byHour[15], 20);
    assert.equal(t.byDay[2], 12);
    assert.deepEqual(t.totals, { questions: 20, visitors: 9 });
    assert.equal(t.dayKeys[0], 'sun');
  });

  test(`under ${MIN_QUESTIONS} questions: no pattern is claimed`, () => {
    const t = buildTraffic([{ dow: 1, hour: 9, questions: MIN_QUESTIONS - 1, visitors: 3 }], opts);
    assert.equal(t.enough, false);
    assert.equal(t.insights, null);
  });

  test('the busiest stretch is a 3-hour window, and it wraps past midnight', () => {
    const rows = [
      { dow: 1, hour: 14, questions: 10, visitors: 1 }, { dow: 1, hour: 15, questions: 30, visitors: 1 }, { dow: 1, hour: 16, questions: 10, visitors: 1 },
      { dow: 2, hour: 9, questions: 25, visitors: 1 }
    ];
    const t = buildTraffic(rows, opts);
    assert.deepEqual(t.insights.peakWindow, { startHour: 14, endHour: 17, total: 50 });
    assert.equal(t.insights.peakHour, 15);
    assert.equal(t.insights.busiestDay, 1);
    assert.deepEqual(t.insights.peakCell, { day: 1, hour: 15, questions: 30 });

    const night = buildTraffic([{ dow: 5, hour: 23, questions: 20, visitors: 1 }, { dow: 6, hour: 0, questions: 20, visitors: 1 }, { dow: 6, hour: 1, questions: 20, visitors: 1 }], opts);
    assert.deepEqual(night.insights.peakWindow, { startHour: 23, endHour: 2, total: 60 });
  });

  test('outside business hours: share of questions while the team is closed', () => {
    const escalation = { businessTimezone: 'Asia/Kolkata', businessHours: { mon: [['09:00', '17:00']] } };
    const rows = [
      { dow: 1, hour: 10, questions: 15, visitors: 1 }, // Monday 10 AM — open
      { dow: 1, hour: 20, questions: 5, visitors: 1 }, // Monday 8 PM — closed
      { dow: 0, hour: 11, questions: 20, visitors: 1 } // Sunday — closed all day
    ];
    const t = buildTraffic(rows, { ...opts, escalation });
    assert.deepEqual(t.insights.outsideHours, { questions: 25, share: 25 / 40 });
    // No hours configured → no share claimed.
    assert.equal(buildTraffic(rows, { ...opts, escalation: { businessHours: {} } }).insights.outsideHours, null);
  });

  test('an hour counts as open when its midpoint is inside a range', () => {
    const hours = { tue: [['09:00', '17:30']] };
    assert.equal(isOpenHour(hours, 2, 8), false);
    assert.equal(isOpenHour(hours, 2, 9), true);
    assert.equal(isOpenHour(hours, 2, 17), false); // 17:30 is the close — midpoint excluded
    assert.equal(isOpenHour(hours, 3, 10), false); // Wednesday closed
  });

  test('malformed rows are ignored, never thrown on', () => {
    const t = buildTraffic([{ dow: 9, hour: 3, questions: 99 }, { dow: 1, hour: 30, questions: 99 }], opts);
    assert.equal(t.totals.questions, 0);
  });
});

describe('trafficInsights: getTraffic caching', () => {
  // A stub that counts every DB round-trip: getTraffic fires two $queryRaw (the
  // heatmap scan + the distinct-visitor count) plus one escalation lookup per
  // uncached call, so each real computation costs 3 hits.
  const stubPrisma = (counter) => ({
    tenantEscalationSettings: { findUnique: async () => { counter.n++; return null; } },
    $queryRaw: async () => { counter.n++; return []; }
  });
  const HITS = 3; // escalation + two aggregate scans

  test('a repeat request inside the TTL is served from cache (no new DB hits)', async () => {
    clearTrafficCache();
    const counter = { n: 0 };
    const prisma = stubPrisma(counter);
    let now = 1_000_000;
    const clock = () => now;

    await getTraffic('t1', { days: 7, prisma, clock });
    assert.equal(counter.n, HITS, 'first call hits the DB');
    await getTraffic('t1', { days: 7, prisma, clock });
    assert.equal(counter.n, HITS, 'second identical call is cached');

    // A different variant (window / bot / zone) is a separate key.
    await getTraffic('t1', { days: 30, prisma, clock });
    assert.equal(counter.n, HITS * 2, 'a different window recomputes');
    await getTraffic('t1', { days: 7, bot: 'sales', prisma, clock });
    assert.equal(counter.n, HITS * 3, 'a bot filter is its own key');
  });

  test('an entry expires after the TTL, and clearTrafficCache drops it at once', async () => {
    clearTrafficCache();
    const counter = { n: 0 };
    const prisma = stubPrisma(counter);
    let now = 5_000_000;
    const clock = () => now;

    await getTraffic('t2', { days: 7, prisma, clock });
    assert.equal(counter.n, HITS);
    now += TRAFFIC_CACHE_TTL_MS - 1; // still inside the window
    await getTraffic('t2', { days: 7, prisma, clock });
    assert.equal(counter.n, HITS, 'just under the TTL: still cached');
    now += 2; // now past it
    await getTraffic('t2', { days: 7, prisma, clock });
    assert.equal(counter.n, HITS * 2, 'past the TTL: recomputed');

    clearTrafficCache();
    await getTraffic('t2', { days: 7, prisma, clock });
    assert.equal(counter.n, HITS * 3, 'clearTrafficCache forces a recompute');
  });

  test('one tenant\'s cached payload never answers another tenant', async () => {
    clearTrafficCache();
    const counter = { n: 0 };
    const prisma = stubPrisma(counter);
    const clock = () => 1;
    await getTraffic('tenantA', { days: 7, prisma, clock });
    await getTraffic('tenantB', { days: 7, prisma, clock });
    assert.equal(counter.n, HITS * 2, 'each tenant computes independently');
  });
});
