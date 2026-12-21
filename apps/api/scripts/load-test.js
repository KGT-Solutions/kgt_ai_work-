#!/usr/bin/env node
/* eslint-disable no-console */
// Load test: the real API (src/server.js) as its own process, a real Postgres,
// and a local stand-in for the AI provider with realistic latency, driven by
// many simulated website visitors and dashboard users at once. Ends with a
// SIGTERM while traffic is still flowing, the way a deploy stops a container.
//
//   TEST_DATABASE_URL=postgresql://kgt:kgt@localhost:5458/kgt_test?schema=public \
//     node scripts/load-test.js --visitors 150 --duration 60 --tenants 5 --llm-ms 1500
//
// Nothing leaves the machine: the provider is a local HTTP server reached via
// OPENAI_BASE_URL (chat completions and embeddings), every other provider key
// is blanked, and mail goes to the dev log. The database name must contain
// "test"; the tenants this creates are deleted at the end.
//
// The API gets the same Postgres pool it gets in production
// (connection_limit=10, docker-entrypoint.sh), so pool pressure is real.
//
// Prints a report and writes it to eval/reports/load-<time>.md. Exit code 1
// if any pass condition fails (listed at the end of the report).

const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { monitorEventLoopDelay } = require('perf_hooks');

// ── Options ──────────────────────────────────────────────────────────────────
function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? Number(process.argv[i + 1]) : fallback;
}
const VISITORS = arg('visitors', 150);
const DURATION_S = arg('duration', 60);
const TENANTS = arg('tenants', 5);
const LLM_MS = arg('llm-ms', 1500);
const POOL = arg('pool', 10);

const TEST_URL = process.env.TEST_DATABASE_URL || '';
const dbName = (() => { try { return new URL(TEST_URL).pathname.slice(1); } catch { return ''; } })();
if (!TEST_URL || !/test/i.test(dbName)) {
  console.error('Set TEST_DATABASE_URL to a database whose name contains "test" (see the header of this file).');
  process.exit(2);
}
const API_DB_URL = `${TEST_URL}${TEST_URL.includes('?') ? '&' : '?'}connection_limit=${POOL}`;

// The seeding side of this script talks to the database directly.
process.env.DATABASE_URL = TEST_URL;
const prisma = require('../src/lib/prisma');
const { createTenant } = require('../test/support/realStack');

const API_DIR = path.join(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (xs) => xs[Math.floor(Math.random() * xs.length)];

// ── Knowledge and questions ──────────────────────────────────────────────────
const DOCS = [
  { title: 'Desks', content: 'The Orbit Desk costs Rs 24,999 and ships in 5 working days. It has a 2-year warranty and comes in oak, walnut and white.' },
  { title: 'Chairs', content: 'The Halo Chair costs Rs 12,499 with free delivery in Bengaluru. It has adjustable lumbar support and a 3-year warranty.' },
  { title: 'Returns', content: 'To return a damaged item, email returns@lumen.example within 30 days of delivery with a photo. We arrange a free pickup and a full refund.' },
  { title: 'Shipping', content: 'We ship across India. Metro cities get delivery in 3 to 5 working days; other cities in 7 to 10 working days. Shipping is free above Rs 10,000.' }
];
const KNOWN = [
  ['How much does the Orbit Desk cost?', 'The Orbit Desk costs Rs 24,999.'],
  ['What is the price of the Halo Chair?', 'The Halo Chair costs Rs 12,499.'],
  ['How do I return a damaged item?', 'Email returns@lumen.example within 30 days with a photo.'],
  ['How long does delivery take?', 'Metro cities get delivery in 3 to 5 working days.'],
  ['What colours does the Orbit Desk come in?', 'Oak, walnut and white.'],
  ['Is shipping free?', 'Shipping is free above Rs 10,000.']
];
const UNKNOWN = ['Do you sell aquarium supplies?', 'Can I pay with bitcoin?', 'Do you have a showroom in Pune?'];
const SMALL_TALK = ['hi', 'hello', 'thanks!'];

// ── Stand-in AI provider (OpenAI-compatible) ─────────────────────────────────
const llmStats = { chat: 0, embeddings: 0 };
function fakeProvider() {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', async () => {
      const send = (status, obj) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
      let data = {};
      try { data = JSON.parse(body || '{}'); } catch { /* empty */ }
      if (req.url.endsWith('/embeddings')) {
        llmStats.embeddings += 1;
        const inputs = [].concat(data.input || []);
        await sleep(rand(40, 120));
        return send(200, {
          data: inputs.map((text, index) => {
            const seed = crypto.createHash('sha256').update(String(text)).digest();
            const v = Array.from({ length: 1536 }, (_, i) => ((seed[i % 32] / 255) - 0.5) * (1 + (i % 7) / 7));
            const norm = Math.hypot(...v) || 1;
            return { index, embedding: v.map((x) => x / norm) };
          }),
          usage: { prompt_tokens: 10, total_tokens: 10 }
        });
      }
      if (req.url.endsWith('/models')) return send(200, { data: [{ id: data.model || 'gpt-4o-mini' }] });
      if (!req.url.endsWith('/chat/completions')) return send(404, {});
      llmStats.chat += 1;
      const system = (data.messages || []).find((m) => m.role === 'system')?.content || '';
      const user = (data.messages || []).find((m) => m.role === 'user')?.content || '';
      await sleep(rand(LLM_MS * 0.6, LLM_MS * 1.4));
      let text = null;
      if (/spam and abuse filter/.test(system)) text = 'OK';
      else if (/reference material only/.test(user)) {
        const hit = KNOWN.find(([q]) => user.includes(q));
        text = hit ? `${hit[1]}\nSOURCE_EXCERPT: 1` : 'NO_ANSWER_IN_TENANT_KB';
      }
      if (text === null) return send(503, { error: { message: 'unavailable' } });
      return send(200, { choices: [{ message: { content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 400, completion_tokens: 40 } });
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

// ── Measurements ─────────────────────────────────────────────────────────────
const samples = new Map(); // kind -> [{ ms, status, start, end }]
const refusals = new Map(); // "status: message" -> count, for the non-2xx answers
function record(kind, start, status, message) {
  if (!samples.has(kind)) samples.set(kind, []);
  const end = Date.now();
  samples.get(kind).push({ ms: end - start, status, start, end });
  if (message) refusals.set(`${status}: ${message}`, (refusals.get(`${status}: ${message}`) || 0) + 1);
}
const pct = (xs, p) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]; };

let base = '';
let ipCounter = 0;
const nextIp = () => { ipCounter += 1; return `198.51.${Math.floor(ipCounter / 250) % 250}.${(ipCounter % 250) + 1}`; };

async function call(kind, method, urlPath, { body, token, apiKey, ip } = {}) {
  const started = Date.now();
  try {
    const res = await fetch(base + urlPath, {
      method,
      headers: {
        'content-type': 'application/json', 'x-forwarded-for': ip || nextIp(),
        ...(token ? { authorization: `Bearer ${token}` } : {}), ...(apiKey ? { 'x-tenant-api-key': apiKey } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    record(kind, started, res.status, res.status >= 300 ? String(json?.error || text).slice(0, 120) : null);
    return { status: res.status, body: json };
  } catch (err) {
    record(kind, started, `net:${err.cause?.code || err.name}`);
    return { status: 0, body: null };
  }
}

// ── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  const provider = await fakeProvider();
  const providerUrl = `http://127.0.0.1:${provider.address().port}/v1`;
  const port = 41000 + Math.floor(Math.random() * 15000);
  base = `http://127.0.0.1:${port}`;

  const env = {
    PATH: process.env.PATH, HOME: process.env.HOME, PORT: String(port),
    DATABASE_URL: API_DB_URL, JWT_SECRET: 'load-test-secret-not-for-production', ENCRYPTION_KEY: 'load-test-encryption-key',
    NODE_ENV: 'test', DEPLOY_ENV: 'test', TRUST_PROXY_HOPS: '1', LOG_LEVEL: 'info',
    // The per-company cap (300 messages / 10 min by default, services/tenantChat.js)
    // is a cost guard, not capacity: lifted here so this measures the server.
    // --company-cap N puts it back to see what visitors get when it is hit.
    TENANT_CHAT_RATE_LIMIT_MAX: String(arg('company-cap', 1000000)),
    LLM_PRIMARY: 'openai', LLM_FALLBACK: '', OPENAI_API_KEY: 'load-test-fake-key', OPENAI_BASE_URL: providerUrl,
    GROQ_API_KEY: '', ANTHROPIC_API_KEY: '', SMTP_HOST: '', RESEND_API_KEY: '', ERROR_ALERT_EMAIL: '',
    RETENTION_SWEEP_ENABLED: 'false', KNOWLEDGE_SYNC_ENABLED: 'false', SHARED_STORE: 'memory', SHUTDOWN_GRACE_MS: '30000'
  };
  const logPath = path.join(API_DIR, 'eval', 'reports', `load-${new Date().toISOString().replace(/[:.]/g, '-')}.server.log`);
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  const log = fs.createWriteStream(logPath);
  const child = spawn(process.execPath, ['src/server.js'], { cwd: API_DIR, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.pipe(log);
  child.stderr.pipe(log);
  const exited = new Promise((r) => child.on('exit', (code, signal) => r({ code, signal })));

  for (let i = 0; ; i++) {
    try { if ((await fetch(`${base}/health`)).ok) break; } catch { /* starting */ }
    if (i > 150) throw new Error(`server did not start; see ${logPath}`);
    await sleep(100);
  }

  // Seed: companies straight in the database, knowledge through the API (so it
  // is chunked and embedded as in production), a dashboard login each.
  console.log(`seeding ${TENANTS} companies...`);
  const companies = [];
  for (let i = 0; i < TENANTS; i++) {
    const c = await createTenant(prisma, { name: `Load ${i}`, botPreference: 'both' });
    const login = await call('seed', 'POST', '/api/v1/client/login', { body: { email: c.email, password: c.password } });
    if (login.status !== 200) throw new Error(`login failed: ${JSON.stringify(login.body)}`);
    c.token = login.body.token;
    for (const d of DOCS) {
      const r = await call('seed', 'POST', '/api/v1/client/workspace/documents', { token: c.token, body: d });
      if (r.status >= 300) throw new Error(`document upload failed: ${r.status} ${JSON.stringify(r.body)}`);
    }
    companies.push(c);
  }
  samples.delete('seed');

  // Monitors: server memory, a /health probe (event-loop responsiveness), DB connections.
  const mon = { rss: [], health: [], db: [] };
  const rssOf = () => { try { return Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${child.pid}/status`, 'utf8'))[1]) / 1024; } catch { return null; } };
  let monitoring = true;
  // The /health probe runs in its own process: measured from here, it would
  // also count this process's own delays (it drives every visitor and plays
  // the AI provider), and blame them on the API.
  const probe = spawn(process.execPath, ['-e', `
    const url = process.argv[1];
    (async () => { for (;;) { const t = Date.now(); try { await fetch(url); console.log(Date.now() - t); } catch {} await new Promise((r) => setTimeout(r, 250)); } })();
  `, `${base}/health`], { stdio: ['ignore', 'pipe', 'ignore'] });
  probe.stdout.on('data', (d) => { for (const n of String(d).split('\n')) if (n.trim()) mon.health.push(Number(n)); });
  const ownLag = monitorEventLoopDelay({ resolution: 20 });
  ownLag.enable();
  const monitors = [
    (async () => { while (monitoring) { const m = rssOf(); if (m) mon.rss.push(m); await sleep(1000); } })(),
    (async () => {
      while (monitoring) {
        try {
          const [row] = await prisma.$queryRawUnsafe('SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database()');
          mon.db.push(row.n);
        } catch { /* ignore */ }
        await sleep(1000);
      }
    })()
  ];

  console.log(`running ${VISITORS} visitors + ${TENANTS} dashboard users for ${DURATION_S}s (AI latency ~${LLM_MS}ms)...`);
  const rssStart = rssOf();
  const deadline = Date.now() + DURATION_S * 1000;
  let stopping = false;
  const turnsBySession = new Map();

  async function visitor(n) {
    const c = companies[n % companies.length];
    const ip = nextIp();
    let sessionId;
    await sleep(rand(0, 3000)); // ramp up
    while (!stopping && Date.now() < deadline) {
      const roll = Math.random();
      const query = roll < 0.6 ? pick(KNOWN)[0] : roll < 0.85 ? pick(UNKNOWN) : pick(SMALL_TALK);
      const botType = Math.random() < 0.5 ? 'sales' : 'support';
      const kind = roll < 0.6 ? 'chat: answered' : roll < 0.85 ? 'chat: not in docs' : 'chat: small talk';
      const r = await call(kind, 'POST', `/api/v1/tenant-chat/${c.tenant.slug}/chat`, { apiKey: c.apiKey, ip, body: { query, botType, ...(sessionId ? { sessionId } : {}) } });
      if (r.status === 200 && r.body?.sessionId) {
        sessionId = r.body.sessionId;
        turnsBySession.set(sessionId, (turnsBySession.get(sessionId) || 0) + 1);
      }
      if (Math.random() < 0.08) sessionId = undefined; // the visitor leaves; a new one arrives
      // Reading the reply and typing the next message. People don't send more
      // than a few messages a minute, and the platform caps one visitor at 20 a
      // minute per company (TENANT_CHAT_VISITOR_RATE_LIMIT_MAX): a faster loop
      // measures that limit, not the API. For more load, add visitors.
      await sleep(rand(4000, 10000));
    }
  }

  async function dashboard(c) {
    const paths = ['/sessions', '/sessions/counts', '/usage', '/leads', '/improvements?botType=sales', '/documents'];
    while (!stopping && Date.now() < deadline) {
      await call('dashboard', 'GET', `/api/v1/client/workspace${pick(paths)}`, { token: c.token });
      await sleep(rand(2000, 5000));
    }
  }

  const workers = [...Array.from({ length: VISITORS }, (_, i) => visitor(i)), ...companies.map(dashboard)];

  // The deploy: SIGTERM with requests in flight, 5s before the end.
  await sleep(Math.max(0, DURATION_S * 1000 - 5000));
  const signalAt = Date.now();
  child.kill('SIGTERM');
  const result = await exited;
  stopping = true;
  const drainMs = Date.now() - signalAt;
  probe.kill();
  ownLag.disable();
  await Promise.all(workers);
  monitoring = false;
  await Promise.all(monitors);

  // ── Report ─────────────────────────────────────────────────────────────────
  const lines = [];
  const out = (s = '') => { lines.push(s); console.log(s); };
  // Steady load = everything that finished before the signal.
  const isLoad = (s) => s.end < signalAt;
  for (const xs of samples.values()) for (const s of xs) s.phase = isLoad(s) ? 'load' : s.start < signalAt ? 'in-flight' : 'after';
  const loadSamples = [...samples.values()].flat().filter((s) => s.phase === 'load');
  const elapsed = DURATION_S - 5;
  out(`# Load test — ${new Date().toISOString()}`);
  out();
  out(`${VISITORS} visitors + ${TENANTS} dashboard users, ${TENANTS} companies, ${elapsed}s of steady load, AI latency ~${LLM_MS}ms (±40%), API Postgres pool ${POOL}.`);
  out();
  out('| Request | Count | p50 ms | p95 ms | p99 ms | max ms | Non-2xx |');
  out('|---|---:|---:|---:|---:|---:|---|');
  for (const [kind, all] of [...samples].sort()) {
    const xs = all.filter((s) => s.phase === 'load');
    if (!xs.length) continue;
    const ms = xs.map((s) => s.ms);
    const bad = {};
    for (const s of xs) if (!(typeof s.status === 'number' && s.status < 300)) bad[s.status] = (bad[s.status] || 0) + 1;
    out(`| ${kind} | ${xs.length} | ${pct(ms, 50)} | ${pct(ms, 95)} | ${pct(ms, 99)} | ${Math.max(...ms)} | ${Object.entries(bad).map(([k, v]) => `${k}×${v}`).join(', ') || '—'} |`);
  }
  out();
  const total = loadSamples.length;
  const serverErrors = loadSamples.filter((s) => typeof s.status !== 'number' || s.status >= 500).length;
  const limited = loadSamples.filter((s) => s.status === 429).length;
  out(`Throughput: ${(total / elapsed).toFixed(1)} requests/s (${total} requests). Server errors or dropped connections: ${serverErrors}. Rate-limited (429): ${limited}.`);
  for (const [what, n] of [...refusals].sort((a, b) => b[1] - a[1]).slice(0, 5)) out(`  ${n}× ${what}`);
  out(`AI provider calls: ${llmStats.chat} chat, ${llmStats.embeddings} embeddings. Conversations: ${turnsBySession.size}.`);
  out(`/health while under load (separate probe process): p50 ${pct(mon.health, 50)}ms, p99 ${pct(mon.health, 99)}ms, max ${Math.max(0, ...mon.health)}ms.`);
  out(`Load generator's own event-loop delay (not the API): p99 ${(ownLag.percentile(99) / 1e6).toFixed(0)}ms, max ${(ownLag.max / 1e6).toFixed(0)}ms. Host load average at the end: ${os.loadavg()[0].toFixed(1)} on ${os.cpus().length} CPUs.`);
  out(`API memory (RSS): ${rssStart?.toFixed(0)}MB at start, peak ${Math.max(...mon.rss).toFixed(0)}MB, ${mon.rss.at(-1)?.toFixed(0)}MB at end.`);
  const tenths = Array.from({ length: 10 }, (_, i) => mon.rss[Math.floor(((i + 1) / 10) * (mon.rss.length - 1))]?.toFixed(0));
  out(`API memory over the run, each tenth (MB): ${tenths.join(' → ')}.`);
  out(`Postgres connections to the test DB (API + this script): peak ${Math.max(0, ...mon.db)}.`);
  out();

  // Drain: every request in flight when SIGTERM arrived must get its answer.
  // A request sent after it may be answered (on a connection already open)
  // or refused (a new connection: nginx sends that to the other replica);
  // anything else is a request cut off mid-way.
  const all = [...samples.values()].flat();
  const inFlight = all.filter((s) => s.phase === 'in-flight');
  const after = all.filter((s) => s.phase === 'after');
  const ok = (s) => typeof s.status === 'number' && s.status < 500;
  const cutOff = [...inFlight.filter((s) => !ok(s)), ...after.filter((s) => !ok(s) && !/ECONNREFUSED/.test(s.status))];
  out(`Deploy (SIGTERM under load): the process exited with code ${result.code} after ${drainMs}ms. ` +
    `${inFlight.filter(ok).length} of ${inFlight.length} requests in flight at the signal were answered; ` +
    `of ${after.length} sent after it, ${after.filter(ok).length} were answered and ${after.filter((s) => /ECONNREFUSED/.test(s.status)).length} refused a new connection ` +
    `(nginx sends those to the other replica); ${cutOff.length} cut off mid-request` +
    `${cutOff.length ? ` (${[...new Set(cutOff.map((s) => s.status))].join(', ')})` : ''}.`);
  out();

  const answeredP95 = pct((samples.get('chat: answered') || []).filter((s) => s.phase === 'load' && s.status === 200).map((s) => s.ms), 95);
  const checks = [
    ['no server errors or dropped connections under load', serverErrors === 0],
    [`answered chat p95 ≤ ${LLM_MS * 2 + 1500}ms (two AI calls at most, plus 1.5s)`, answeredP95 <= LLM_MS * 2 + 1500],
    ['/health p99 under 250ms (the event loop never stalls)', pct(mon.health, 99) < 250],
    ['the deploy cut no request off mid-flight', cutOff.length === 0],
    ['the process exited cleanly (code 0) after SIGTERM', result.code === 0]
  ];
  const saturated = ownLag.max / 1e6 > 500;
  if (saturated) {
    out(`WARNING: this machine was saturated (the load generator itself stalled for ${(ownLag.max / 1e6).toFixed(0)}ms). ` +
      'Latency and drain results measure the host, not the API: run again with fewer visitors or on a bigger machine.');
    out();
  }
  out('Pass conditions:');
  for (const [name, ok] of checks) out(`- ${ok ? 'PASS' : 'FAIL'}: ${name}`);

  const reportPath = logPath.replace(/\.server\.log$/, '.md');
  fs.writeFileSync(reportPath, `${lines.join('\n')}\n`);
  console.log(`\nreport: ${reportPath}\nserver log: ${logPath}`);

  // Clean up the companies this run created.
  await prisma.tenant.deleteMany({ where: { id: { in: companies.map((c) => c.tenant.id) } } });
  await prisma.$disconnect();
  provider.close();
  process.exit(checks.every(([, ok]) => ok) ? 0 : 1);
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect().catch(() => {});
  process.exit(1);
});
