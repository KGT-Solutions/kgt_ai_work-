// "When visitors chat" (Overview traffic card). Plain counting, no AI: every
// visitor question (ChatMessage role 'user') of one tenant over the last 7 or
// 30 days, bucketed by weekday × hour in the company's own timezone, turned
// into a heatmap grid plus a few plain-language facts (busiest stretch, busiest
// day, share of questions outside business hours). Dashboard test chats are
// never stored (services/tenantChat.js), so only real visitors are counted.
// Only counts leave this module — never message text or visitor ids.
const { Prisma } = require('@prisma/client');
const defaultPrisma = require('../lib/prisma');
const { DAY_KEYS, hasBusinessHours, getEscalationSettings } = require('./escalation');

const ALLOWED_DAYS = [7, 30];
const BOTS = ['sales', 'support'];
// The Overview card re-fetches this on every dashboard load, refresh and tab
// switch, and both the 7- and 30-day views are reached from the same screen —
// each an uncached pair of 30-day GROUP BY scans over ChatMessage ⋈ ChatSession
// (the busiest table in the schema). A weekday × hour heatmap of the last week
// or month doesn't change meaningfully minute to minute, so a short per-tenant
// cache collapses that repeat work with no visible staleness. In-process and
// per-replica (mirroring the themeCache idiom in services/branding.js) — there
// is no cheap cross-replica invalidation hook here since every chat turn writes
// a ChatMessage, so the TTL alone bounds staleness, independently on each
// replica. Keyed by every input to getTraffic (tenant, window, bot, fallback
// zone); the resolved timezone and business hours fold into the payload, so a
// settings change shows after at most one TTL.
const TRAFFIC_CACHE_TTL_MS = 10 * 60 * 1000;
const TRAFFIC_CACHE_MAX = 5000; // tenant/variant entries; the oldest goes first
const trafficCache = new Map(); // key -> { at, value }

/** Empty this process's traffic cache (tests). */
function clearTrafficCache() {
  trafficCache.clear();
}
// Below this many questions a "busiest hour" is noise, so the card shows an
// empty state instead of a pattern.
const MIN_QUESTIONS = 20;
// The busiest / quietest stretch is a 3-hour window: one spiky hour says less
// than "2–5 PM".
const WINDOW_HOURS = 3;

const isTimezone = (tz) => {
  if (!tz || typeof tz !== 'string' || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

/** The first valid IANA timezone among the candidates, else 'UTC'. */
function resolveTimezone(...candidates) {
  return candidates.find(isTimezone) || 'UTC';
}

function parseTrafficQuery(query = {}) {
  const n = Number.parseInt(query.days, 10);
  const days = ALLOWED_DAYS.includes(n) ? n : 30;
  const bot = BOTS.includes(query.bot) ? query.bot : null;
  return { days, bot };
}

const toMinutes = (hhmm) => {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + m;
};

/** Whether the hour starting at `hour` on weekday `dow` (0 = Sunday) is open.
 *  An hour counts as open when its midpoint falls inside a configured range. */
function isOpenHour(businessHours, dow, hour) {
  const ranges = businessHours?.[DAY_KEYS[dow]];
  if (!Array.isArray(ranges)) return false;
  const mid = hour * 60 + 30;
  return ranges.some(([start, end]) => mid >= toMinutes(start) && mid < toMinutes(end));
}

/** The circular WINDOW_HOURS-hour stretch with the highest (or lowest) total. */
function bestWindow(byHour, pick) {
  let best = null;
  for (let start = 0; start < 24; start++) {
    let total = 0;
    for (let i = 0; i < WINDOW_HOURS; i++) total += byHour[(start + i) % 24];
    if (!best || (pick === 'max' ? total > best.total : total < best.total)) best = { startHour: start, endHour: (start + WINDOW_HOURS) % 24, total };
  }
  return best;
}

const argmax = (arr) => arr.reduce((bi, v, i) => (v > arr[bi] ? i : bi), 0);

/**
 * Shape the aggregate rows into the card's payload. Pure.
 * @param {Array<{dow:number, hour:number, questions:number, visitors:number}>} rows  dow 0 = Sunday
 * @param {{days:number, bot:string|null, timezone:string, visitors:number, escalation?:object}} opts
 */
function buildTraffic(rows, { days, bot = null, timezone, visitors = 0, escalation = null }) {
  const grid = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => ({ questions: 0, visitors: 0 })));
  for (const r of rows) {
    const d = Number(r.dow);
    const h = Number(r.hour);
    if (!(d >= 0 && d < 7 && h >= 0 && h < 24)) continue;
    grid[d][h] = { questions: Number(r.questions) || 0, visitors: Number(r.visitors) || 0 };
  }
  const byHour = Array.from({ length: 24 }, (_, h) => grid.reduce((a, row) => a + row[h].questions, 0));
  const byDay = grid.map((row) => row.reduce((a, c) => a + c.questions, 0));
  const questions = byDay.reduce((a, n) => a + n, 0);
  const enough = questions >= MIN_QUESTIONS;

  let peakCell = null;
  for (let d = 0; d < 7; d++) {
    for (let h = 0; h < 24; h++) {
      if (grid[d][h].questions > 0 && (!peakCell || grid[d][h].questions > peakCell.questions)) peakCell = { day: d, hour: h, questions: grid[d][h].questions };
    }
  }

  let outsideHours = null;
  if (escalation && hasBusinessHours(escalation) && questions > 0) {
    let closed = 0;
    for (let d = 0; d < 7; d++) for (let h = 0; h < 24; h++) if (!isOpenHour(escalation.businessHours, d, h)) closed += grid[d][h].questions;
    outsideHours = { questions: closed, share: closed / questions };
  }

  return {
    days,
    bot,
    timezone,
    // Each grid row is a weekday, Sunday first (DAY_KEYS order); each column an hour 0–23.
    dayKeys: DAY_KEYS,
    grid,
    byHour,
    byDay,
    totals: { questions, visitors },
    enough,
    minQuestions: MIN_QUESTIONS,
    insights: enough ? {
      peakHour: argmax(byHour),
      peakWindow: bestWindow(byHour, 'max'),
      quietWindow: bestWindow(byHour, 'min'),
      busiestDay: argmax(byDay),
      peakCell,
      outsideHours
    } : null
  };
}

// A chat auto-paused as spam is not visitor traffic: one flood would otherwise
// paint a fake "busiest hour". A chat a person resumed (pauseReason cleared)
// counts again; a manual pause is still a real visitor and counts.
const NOT_SPAM = Prisma.sql`AND NOT (s."pausedAt" IS NOT NULL AND s."pauseReason" = 'spam')`;

/**
 * The traffic payload for one tenant. `tz` is the browser's fallback zone.
 * Cached per tenant/variant for TRAFFIC_CACHE_TTL_MS (above); `clock` is
 * injectable so tests can drive expiry.
 */
async function getTraffic(tenantId, { days = 30, bot = null, tz = null, prisma = defaultPrisma, clock = Date.now } = {}) {
  const key = `${tenantId}\u0000${days}\u0000${bot || ''}\u0000${tz || ''}`;
  const hit = trafficCache.get(key);
  if (hit && clock() - hit.at < TRAFFIC_CACHE_TTL_MS) return hit.value;

  const value = await computeTraffic(tenantId, { days, bot, tz, prisma });
  if (trafficCache.size >= TRAFFIC_CACHE_MAX && !trafficCache.has(key)) trafficCache.delete(trafficCache.keys().next().value);
  trafficCache.set(key, { at: clock(), value });
  return value;
}

/** The uncached traffic payload — the two aggregate scans and shaping. */
async function computeTraffic(tenantId, { days = 30, bot = null, tz = null, prisma = defaultPrisma } = {}) {
  const escalation = await getEscalationSettings(tenantId, { prisma });
  // Business hours with no timezone are UTC (Escalation settings: "leave blank
  // for UTC", and handoffs read them so). The grid must sit in the same zone
  // as the hours, or "outside business hours" is off by the viewer's offset —
  // so the browser's zone is only a fallback when no hours are set at all.
  const timezone = resolveTimezone(escalation.businessTimezone, hasBusinessHours(escalation) ? 'UTC' : tz);
  const botFilter = bot ? Prisma.sql`AND m."botType" = ${bot}` : Prisma.empty;
  // createdAt is stored as UTC without a zone: read it as UTC, then shift.
  const local = Prisma.sql`((m."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${timezone})`;
  const [rows, totals] = await Promise.all([
    prisma.$queryRaw`
      SELECT EXTRACT(DOW FROM ${local})::int AS dow, EXTRACT(HOUR FROM ${local})::int AS hour,
             COUNT(*)::int AS questions, COUNT(DISTINCT m."sessionId")::int AS visitors
      FROM "ChatMessage" m JOIN "ChatSession" s ON s.id = m."sessionId"
      WHERE s."tenantId" = ${tenantId} AND m.role = 'user' ${NOT_SPAM}
        AND m."createdAt" >= (now() AT TIME ZONE 'UTC') - make_interval(days => ${days}::int)
        ${botFilter}
      GROUP BY 1, 2`,
    prisma.$queryRaw`
      SELECT COUNT(DISTINCT m."sessionId")::int AS visitors
      FROM "ChatMessage" m JOIN "ChatSession" s ON s.id = m."sessionId"
      WHERE s."tenantId" = ${tenantId} AND m.role = 'user' ${NOT_SPAM}
        AND m."createdAt" >= (now() AT TIME ZONE 'UTC') - make_interval(days => ${days}::int)
        ${botFilter}`
  ]);
  return buildTraffic(rows, { days, bot, timezone, visitors: totals[0]?.visitors || 0, escalation });
}

module.exports = { getTraffic, buildTraffic, parseTrafficQuery, resolveTimezone, isOpenHour, MIN_QUESTIONS, clearTrafficCache, TRAFFIC_CACHE_TTL_MS };
