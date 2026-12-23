const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http_ = require('http');
const crypto = require('crypto');
const { skipReason, loadStack, startServer, http, uid, freshIp } = require('../support/realStack');

// The whole product, as a customer meets it, for each bot choice — Sales only,
// Support only, and Both — over HTTP against the real app and a real database:
//
//   email code → website scan → file upload → signup → written entry + catalog
//   → training check → starter questions → API key → widget (theme, ping)
//   → chat (answered, partial, unanswered, other bot refused) → connect form
//   → lead or ticket → emails → conversations, summary, improvements → usage
//   → retention → settings (escalation, guardrails, paid features, alerts)
//   → KGT admin console (metrics, entitlements, deactivate)
//
// plus, on the Both company: HubSpot lead sync + signed status webhook,
// Freshdesk ticket mirroring, answer-cache invalidation and an AI outage.
//
// Nothing leaves the machine. The website is a local server; Groq, HubSpot and
// Freshdesk are answered by a fetch stand-in inside this process, so the real
// llmClient, prompt building, reply parsing and CRM/helpdesk code all run; the
// mailer is replaced so every email is captured instead of sent.

// ── Environment the app reads at load ────────────────────────────────────────
Object.assign(process.env, {
  CRAWLER_ALLOW_PRIVATE_HOSTS: 'true', // the "company website" is on 127.0.0.1
  CRM_SYNC_RETRY_DELAYS_MS: '0,0,0',
  ENCRYPTION_KEY: 'journey-test-encryption-key',
  DASHBOARD_URL: 'https://app.kgt.test',
  OTP_SEND_IP_MAX: '50'
});

// ── Captured email ───────────────────────────────────────────────────────────
const mailer = require('../../src/services/mailer');
const mail = [];
mailer.sendMail = async (m) => { mail.push(m); return { sent: true, via: 'journey-test' }; };
const mailTo = (addr) => mail.filter((m) => [].concat(m.to).includes(addr));

// ── Outside services, answered in-process ────────────────────────────────────
const llm = { down: false, calls: [] };
// Exact visitor questions → the reply a grounded model gives. Anything else in
// the answer prompt gets the "not in the documents" code.
const SCRIPT = new Map([
  ['How much does the Orbit Desk cost?', 'The Orbit Desk costs Rs 24,999 and ships in 5 working days.\nSOURCE_EXCERPT: 1'],
  ['What is the price of the Orbit Desk?', 'The Orbit Desk is priced at Rs 24,999.\nSOURCE_EXCERPT: 1'],
  ['How do I return a damaged chair?', 'Email returns@lumen.example within 30 days with a photo of the damage and we arrange a free pickup.\nSOURCE_EXCERPT: 1'],
  ['Can I return a damaged chair after delivery?', 'Yes. Email returns@lumen.example within 30 days with a photo and we collect it for free.\nSOURCE_EXCERPT: 1'],
  ['Does the Orbit Desk have a warranty and free installation?', 'The Orbit Desk has a 2-year warranty.\nMISSING_INFO: free installation\nSOURCE_EXCERPT: 1']
]);
const AUDIT = {
  pillars: {
    identity: { score: 85, summary: 'Lumen Furniture is described.', gaps: [] },
    features: { score: 80, summary: 'Products are listed.', gaps: [] },
    pricing: { score: 80, summary: 'Prices are listed.', gaps: [] },
    support: { score: 85, summary: 'Returns are covered.', gaps: [] },
    sales: { score: 80, summary: 'Benefits are described.', gaps: [] }
  },
  criticalGaps: { support: [], sales: [] },
  requirements: { support: [], sales: [] }
};
const SUMMARY = 'Intent: Wants to return a damaged chair.\nKey questions:\n• How returns work.\nOutcome: Ticket raised.\nFollow-up actions:\n• Arrange the pickup.';
const STARTERS = { support: [{ en: 'How do I return a chair?', hi: 'कुर्सी कैसे लौटाऊं?' }], sales: [{ en: 'How much is the Orbit Desk?', hi: 'ऑर्बिट डेस्क की कीमत?' }] };

function llmReply(system, user) {
  if (/spam and abuse filter/.test(system)) return 'OK';
  if (/You audit the knowledge base/.test(system)) return JSON.stringify(AUDIT);
  if (/You write internal follow-up notes/.test(system)) return SUMMARY;
  if (/You write starter questions/.test(system)) return JSON.stringify(STARTERS);
  if (!/reference material only/.test(user)) return null; // bridge replies, translation: "unavailable" → fixed fallback
  for (const [q, a] of SCRIPT) if (user.includes(q)) return a;
  return 'NO_ANSWER_IN_TENANT_KB';
}

const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const hubspot = { contacts: [], notes: 0 };
const freshdesk = { tickets: [] };
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, opts = {}) => {
  const url = String(input instanceof Request ? input.url : input);
  const body = typeof opts.body === 'string' ? opts.body : null;
  if (url.startsWith('https://api.groq.com/')) {
    const data = JSON.parse(body);
    const system = data.messages.find((m) => m.role === 'system')?.content || '';
    const user = data.messages.find((m) => m.role === 'user')?.content || '';
    llm.calls.push({ system: system.slice(0, 80), user });
    const text = llm.down ? null : llmReply(system, user);
    if (text === null) return reply(503, { error: { message: 'unavailable' } });
    return reply(200, { choices: [{ message: { content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 120, completion_tokens: 30 } });
  }
  if (url.startsWith('https://api.hubapi.com/')) {
    if (url.endsWith('/crm/v3/objects/contacts/batch/upsert')) {
      const input0 = JSON.parse(body).inputs[0];
      hubspot.contacts.push(input0);
      return reply(200, { results: [{ id: `hs-${hubspot.contacts.length}`, new: true }] });
    }
    if (url.endsWith('/crm/v3/objects/notes')) { hubspot.notes += 1; return reply(201, { id: 'note' }); }
    return reply(404, {});
  }
  if (/^https:\/\/[a-z0-9-]+\.freshdesk\.com\/api\/v2\/tickets/.test(url)) {
    if ((opts.method || 'GET') === 'GET') return reply(200, []);
    freshdesk.tickets.push(JSON.parse(body));
    return reply(201, { id: 7000 + freshdesk.tickets.length });
  }
  return realFetch(input, opts);
};

// ── The company website ──────────────────────────────────────────────────────
const page = (title, body) => `<!doctype html><html><head><title>${title} | Lumen Furniture</title></head><body>
<nav><a href="/">Home</a> <a href="/pricing">Pricing</a> <a href="/care">Care</a></nav><main><h1>${title}</h1>${body}</main></body></html>`;
const SITE = {
  '/': page('About Lumen Furniture', '<p>Lumen Furniture makes ergonomic office furniture in Bengaluru since 2012. Over 9,000 offices use our desks and chairs.</p><p>Write to hello@lumen.example for anything else.</p>'),
  '/pricing': page('Pricing', '<p>The Orbit Desk costs Rs 24,999 and ships in 5 working days. The Orbit Desk has a 2-year warranty.</p><p>The Halo Chair costs Rs 12,499 with free delivery in Bengaluru.</p>'),
  '/care': page('Care and assembly', '<p>Assemble the Orbit Desk with the included hex key in about 20 minutes. Clean the desk top with a dry cloth.</p>')
};
const RETURNS_MD = '# Returns policy\n\nHow do I return a damaged chair? Email returns@lumen.example within 30 days of delivery with a photo of the damage. We arrange a free pickup and a full refund or replacement.\n';

// ── Helpers ──────────────────────────────────────────────────────────────────
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, { tries = 60, every = 100 } = {}) {
  for (let i = 0; i < tries; i++) {
    const v = await fn();
    if (v) return v;
    await sleep(every);
  }
  throw new Error(`timed out waiting for ${what}`);
}

describe('system: the product journey, per bot choice', { skip: skipReason }, () => {
  let server, prisma, site, siteUrl, operatorToken;
  const tenantIds = [];
  const companies = {};

  before(async () => {
    const stack = loadStack();
    prisma = stack.prisma;
    // After loadStack (which blanks every provider key): only Groq, which the
    // stand-in answers; no fallback; no embeddings (lexical retrieval).
    Object.assign(process.env, { GROQ_API_KEY: 'journey-fake-key', LLM_PRIMARY: 'groq', LLM_FALLBACK: '' });
    server = await startServer(stack.app);
    site = http_.createServer((req, res) => {
      const path = (req.url || '/').split('?')[0];
      if (path === '/robots.txt') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('User-agent: *\nAllow: /\n'); }
      const html = SITE[path];
      res.writeHead(html ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html || page('Not found', '<p>No such page.</p>'));
    });
    await new Promise((r) => site.listen(0, '127.0.0.1', r));
    siteUrl = `http://127.0.0.1:${site.address().port}/`;

    const { hashPassword } = require('../../src/utils/password');
    const opEmail = `${uid('op')}@kgt.test`;
    await prisma.operator.create({ data: { email: opEmail, name: 'Journey Operator', passwordHash: hashPassword('operator-pass-123') } });
    const login = await http(server.base, 'POST', '/api/v1/operator/login', { body: { email: opEmail, password: 'operator-pass-123' } });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    operatorToken = login.body.token;
  });

  after(async () => {
    if (tenantIds.length) await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
    await prisma.operator.deleteMany({ where: { name: 'Journey Operator' } });
    await new Promise((r) => site?.close(r));
    await server?.close();
    await prisma?.$disconnect();
    globalThis.fetch = realFetch;
  });

  const api = (method, path, opts) => http(server.base, method, path, opts);
  const ws = (c, method, path, body) => api(method, `/api/v1/client/workspace${path}`, { token: c.token, body });
  const widget = (c, method, path, body, headers) => api(method, `/api/v1/tenant-chat/${c.slug}${path}`, { apiKey: c.apiKey, body, headers });

  /** Email code → scan → upload → signup, exactly as the wizard does it. */
  async function signUp(botPreference) {
    const email = `${uid(`owner-${botPreference}`)}@example.test`;
    const password = 'owner-password-123';

    let r = await api('POST', '/api/v1/public/auth/send-otp', { body: { email } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const code = mailTo(email).at(-1)?.subject?.match(/^\d{6}/)?.[0];
    assert.ok(code, 'the verification email carries a 6-digit code');
    const wrong = await api('POST', '/api/v1/public/auth/verify-otp', { body: { email, otp: code === '000000' ? '111111' : '000000' } });
    assert.equal(wrong.status, 400);
    assert.equal(typeof wrong.body.attemptsLeft, 'number');
    r = await api('POST', '/api/v1/public/auth/verify-otp', { body: { email, otp: code } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const verificationToken = r.body.verificationToken;
    assert.ok(verificationToken);

    const scan = await api('POST', '/api/v1/public/register/analyze', { body: { url: siteUrl, authorized: true } });
    assert.equal(scan.status, 200, JSON.stringify(scan.body));
    assert.deepEqual(scan.body.pages.map((p) => new URL(p.url).pathname).sort(), ['/', '/care', '/pricing']);

    const form = new FormData();
    form.append('file', new Blob([RETURNS_MD], { type: 'text/markdown' }), 'returns-policy.md');
    const upRes = await fetch(`${server.base}/api/v1/public/register/analyze-file`, { method: 'POST', body: form, headers: { 'x-forwarded-for': freshIp() } });
    const upload = await upRes.json();
    assert.equal(upRes.status, 200, JSON.stringify(upload));
    assert.ok(upload.pages.length >= 1);

    const pages = [
      ...scan.body.pages.map((p) => ({ title: p.title, content: p.content, sourceUrl: p.url, category: p.category })),
      ...upload.pages.map((p) => ({ title: p.title, content: p.content, sourceFile: p.sourceFile, category: p.category }))
    ];
    const done = await api('POST', '/api/v1/public/register/complete', {
      body: {
        companyName: `Lumen ${botPreference}`, email, password, contactName: 'Asha Rao', industryLabel: 'Office furniture',
        botPreference, pages, websiteConsent: { authorized: true, url: siteUrl }, emailVerificationToken: verificationToken
      }
    });
    assert.equal(done.status, 201, JSON.stringify(done.body));
    assert.equal(done.body.botPreference, botPreference);
    assert.equal(done.body.documentsCreated, pages.length);
    assert.match(done.body.apiKey, /^tk_/);
    tenantIds.push(done.body.tenantId);

    // The same code cannot open a second account.
    const again = await api('POST', '/api/v1/public/register/complete', {
      body: { companyName: 'Copy', email, password, industryLabel: 'x', pages, websiteConsent: { authorized: true, url: siteUrl }, emailVerificationToken: verificationToken }
    });
    assert.equal(again.status, 409);

    return { email, password, token: done.body.token, slug: done.body.slug, tenantId: done.body.tenantId, apiKey: done.body.apiKey, botPreference };
  }

  for (const choice of ['sales', 'support', 'both']) {
    describe(`${choice} bot`, () => {
      let c;
      const deployed = choice === 'both' ? ['sales', 'support'] : [choice];
      const refused = ['sales', 'support'].filter((b) => !deployed.includes(b));
      const sessions = {};

      test('signs up from a verified email, a website scan and an uploaded file', async () => {
        c = await signUp(choice);
        companies[choice] = c;
        const me = await api('GET', '/api/v1/client/me', { token: c.token });
        assert.equal(me.status, 200);
        const relogin = await api('POST', '/api/v1/client/login', { body: { email: c.email, password: c.password } });
        assert.equal(relogin.status, 200);
      });

      test('adds a written entry and a catalog product; documents carry their source', async () => {
        const doc = await ws(c, 'POST', '/documents', { title: 'Showroom hours', content: 'Our Bengaluru showroom is open 10am to 7pm, Monday to Saturday.' });
        assert.equal(doc.status, 201, JSON.stringify(doc.body));
        const product = await ws(c, 'POST', '/catalog/products', { name: 'Halo Chair', sku: 'HALO-1', price: 'Rs 12,499', description: 'Ergonomic mesh chair' });
        assert.equal(product.status, 201, JSON.stringify(product.body));
        const docs = await ws(c, 'GET', '/documents');
        assert.equal(docs.status, 200);
        const origins = new Set(docs.body.map((d) => d.origin));
        for (const o of ['website', 'file', 'written', 'catalog']) assert.ok(origins.has(o), `a ${o} document is listed`);
        const dist = await ws(c, 'GET', '/knowledge/distribution');
        assert.equal(dist.body.botPreference, choice);
      });

      test('the training check scores the knowledge; starter questions are written', async () => {
        const audit = await ws(c, 'POST', '/preflight-audit');
        assert.equal(audit.status, 200, JSON.stringify(audit.body));
        assert.equal(typeof audit.body.readinessScore, 'number');
        const saved = await ws(c, 'GET', '/readiness');
        assert.ok(saved.body.report, 'the report is saved');
        const faqs = await until(async () => {
          const r = await ws(c, 'GET', '/faqs');
          return r.body.status === 'ready' ? r.body : null;
        }, 'starter questions');
        assert.ok(faqs.supportFaqs.length + faqs.salesFaqs.length > 0);
      });

      test('a second API key can be issued; keys are never listed in plain text', async () => {
        const issued = await ws(c, 'POST', '/api-keys', { label: 'Staging' });
        assert.equal(issued.status, 201);
        assert.match(issued.body.apiKey, /^tk_/);
        const list = await ws(c, 'GET', '/api-keys');
        assert.equal(list.body.length, 2);
        assert.ok(!JSON.stringify(list.body).includes(issued.body.apiKey));
        assert.ok(!JSON.stringify(list.body).includes(c.apiKey));
      });

      test('the widget shows only the deployed bots and reports its install', async () => {
        const theme = await widget(c, 'GET', '/theme');
        assert.equal(theme.status, 200);
        assert.deepEqual([...theme.body.bots].sort(), [...deployed].sort());
        assert.equal((await widget(c, 'POST', '/ping', { url: 'https://lumen.example/' })).status, 204);
        await until(async () => (await ws(c, 'GET', '/install-status')).body.installed, 'install status');
        const bad = await api('GET', `/api/v1/tenant-chat/${c.slug}/theme`, { apiKey: 'tk_wrong' });
        assert.equal(bad.status, 401);
      });

      test('each deployed bot answers from the documents, with nothing internal leaked', async () => {
        const asks = { sales: 'How much does the Orbit Desk cost?', support: 'How do I return a damaged chair?' };
        for (const bot of deployed) {
          const r = await widget(c, 'POST', '/chat', { query: asks[bot], botType: bot });
          assert.equal(r.status, 200, JSON.stringify(r.body));
          assert.equal(r.body.botType, bot);
          assert.match(r.body.answer, bot === 'sales' ? /24,999/ : /returns@lumen\.example/);
          assert.ok(!/SOURCE_EXCERPT|NO_ANSWER|MISSING_INFO/.test(r.body.answer), r.body.answer);
          assert.equal(r.body.confidence, undefined, 'the % is never sent to a visitor');
          assert.equal(r.body.sources, undefined);
          sessions[bot] = r.body.sessionId;
        }
      });

      test('a bot the company did not choose is refused on chat and on the form', async () => {
        for (const bot of refused) {
          const chat = await widget(c, 'POST', '/chat', { query: 'hello', botType: bot });
          assert.equal(chat.status, 403);
          assert.equal(chat.body.botUnavailable, true);
          const form = await widget(c, 'POST', '/form', { botType: bot, email: 'v@example.test', message: 'hi' });
          assert.equal(form.status, 403);
        }
      });

      test('a question the documents do not answer is handed off and listed in Improvements', async () => {
        const bot = deployed.includes('support') ? 'support' : 'sales';
        const r = await widget(c, 'POST', '/chat', { query: 'Do you sell pet food or aquarium supplies?', botType: bot, sessionId: sessions[bot] });
        assert.equal(r.status, 200);
        assert.ok(!r.body.answered);
        if (bot === 'support') {
          assert.equal(r.body.handoff, true);
          // The form is earned (engine/formGate.js): not on the first miss, on the second.
          assert.equal(r.body.form, undefined, 'no form on the first miss');
          const second = await widget(c, 'POST', '/chat', { query: 'Do you sell garden hoses?', botType: bot, sessionId: sessions[bot] });
          assert.equal(second.body.form?.kind, 'ticket', 'the second miss offers Raise a ticket');
        }
        const imp = await until(async () => {
          const x = await ws(c, 'GET', '/improvements');
          return x.body.sessions.flatMap((s) => s.weak).find((w) => /pet food/.test(w.question || '')) || null;
        }, 'the miss in Improvements');
        assert.equal(imp.missReason, 'no_answer');
      });

      if (deployed.includes('sales')) {
        test('a partial sales answer reaches Improvements with what was missing', async () => {
          const r = await widget(c, 'POST', '/chat', { query: 'Does the Orbit Desk have a warranty and free installation?', botType: 'sales', sessionId: sessions.sales });
          assert.equal(r.status, 200);
          assert.match(r.body.answer, /2-year warranty/);
          assert.ok(!/MISSING_INFO/.test(r.body.answer));
          const gap = await until(async () => {
            const x = await ws(c, 'GET', '/improvements?botType=sales');
            return x.body.sessions.flatMap((s) => s.weak).find((w) => w.missingInfo) || null;
          }, 'the partial answer in Improvements');
          assert.match(gap.missingInfo, /free installation/);
        });

        test('Book consultancy creates one lead and alerts the team', async () => {
          const before = mail.length;
          const r = await widget(c, 'POST', '/form', {
            botType: 'sales', name: 'Ravi Kumar', email: `ravi.${choice}@example.test`, phone: '+91 98450 00000',
            message: 'Need 40 Orbit Desks for our new office', sessionId: sessions.sales
          });
          assert.deepEqual([r.status, r.body.kind], [200, 'consultancy']);
          const leads = await ws(c, 'GET', '/leads');
          assert.equal(leads.body.leads.length, 1);
          assert.equal(leads.body.counts.fromForm, 1);
          assert.equal(leads.body.leads[0].email, `ravi.${choice}@example.test`);
          const tickets = await ws(c, 'GET', '/tickets');
          assert.equal(tickets.body.length, 0, 'a sales form never becomes a ticket');
          await until(() => mail.slice(before).some((m) => [].concat(m.to).includes(c.email)), 'the new-lead alert to the owner');
        });
      }

      if (deployed.includes('support')) {
        test('Raise a ticket creates one ticket (no lead) and alerts the team', async () => {
          const before = mail.length;
          const leadsBefore = (await ws(c, 'GET', '/leads')).body.leads.length;
          const body = { botType: 'support', name: 'Meera', email: `meera.${choice}@example.test`, message: 'My chair arrived with a broken wheel', sessionId: sessions.support };
          const r = await widget(c, 'POST', '/form', body);
          assert.deepEqual([r.status, r.body.kind], [200, 'ticket']);
          const dup = await widget(c, 'POST', '/form', body); // a double click
          assert.equal(dup.status, 200);
          const tickets = await ws(c, 'GET', '/tickets');
          const formTickets = tickets.body.filter((t) => t.source === 'support_form');
          assert.equal(formTickets.length, 1, 'a double submit files one ticket');
          assert.equal(formTickets[0].contactEmail, `meera.${choice}@example.test`);
          const leads = await ws(c, 'GET', '/leads');
          assert.equal(leads.body.leads.length, leadsBefore, 'a ticket never becomes a lead');
          await until(() => mail.slice(before).some((m) => [].concat(m.to).includes(c.email)), 'the ticket alert to the owner');
        });

        test('a conversation can be summarized on demand', async () => {
          const r = await ws(c, 'POST', `/sessions/${sessions.support}/summarize`);
          assert.equal(r.status, 202);
          const s = await until(async () => {
            const x = await ws(c, 'GET', `/sessions/${sessions.support}`);
            return x.body.summaryStatus === 'ready' ? x.body : null;
          }, 'the summary');
          assert.match(s.summary, /Intent:/);
        });
      }

      test('conversations, usage and counts add up', async () => {
        const list = await ws(c, 'GET', '/sessions');
        assert.equal(list.status, 200);
        assert.equal(list.body.sessions.length, deployed.length);
        const counts = await ws(c, 'GET', '/sessions/counts');
        for (const bot of deployed) assert.equal(counts.body[bot], 1, `${bot} conversations`);
        for (const bot of refused) assert.equal(counts.body[bot], 0);
        const usage = await ws(c, 'GET', '/usage');
        assert.ok(usage.body.calls >= deployed.length, `AI answers counted (${usage.body.calls})`);
        assert.equal(usage.body.conversations, deployed.length);
        const detail = await ws(c, 'GET', `/sessions/${sessions[deployed[0]]}`);
        assert.ok(detail.body.messages.some((m) => m.role === 'assistant' && typeof m.confidence === 'number'), 'the owner sees the % in the transcript');
      });

      test('retention is the fixed 30 days and a purge defaults to a dry run', async () => {
        const r = await ws(c, 'GET', '/retention');
        assert.equal(r.body.retentionDays, 30);
        const purge = await ws(c, 'POST', '/retention/purge', {});
        assert.equal(purge.body.purged, false, JSON.stringify([purge.status, purge.body]));
        assert.equal((await ws(c, 'GET', '/sessions')).body.sessions.length, deployed.length);
      });

      test('settings: escalation, guardrails, paid features and team alerts', async () => {
        const esc = await ws(c, 'PUT', '/escalation', { triggerKeywords: ['manager'], replyEtaMinutes: 60 });
        assert.equal(esc.status, 200);
        assert.deepEqual((await ws(c, 'GET', '/escalation')).body.triggerKeywords, ['manager']);

        const g = await ws(c, 'PATCH', '/guardrails', { blockedCountries: ['KP'] });
        assert.equal(g.status, 200, JSON.stringify(g.body));
        const blocked = await widget(c, 'GET', '/theme', undefined, { 'cf-ipcountry': 'KP' });
        assert.deepEqual([blocked.status, blocked.body.blocked], [403, 'country']);
        assert.equal((await widget(c, 'GET', '/theme', undefined, { 'cf-ipcountry': 'IN' })).status, 200);
        await ws(c, 'PATCH', '/guardrails', { blockedCountries: [] });

        const f = await ws(c, 'PATCH', '/features', { voiceInputEnabled: false, entVoiceInput: true });
        assert.equal(f.status, 200);
        assert.equal(f.body.voiceInput, false);
        assert.equal((await widget(c, 'GET', '/theme')).body.voiceInputEnabled, false);
        await ws(c, 'PATCH', '/features', { voiceInputEnabled: true });

        const n = await ws(c, 'PATCH', '/notifications', { teamEmail: 'sales@lumen.example' });
        assert.deepEqual(n.body.recipients, ['sales@lumen.example']);
        await ws(c, 'PATCH', '/notifications', { teamEmail: '' });
      });

      test('KGT admin console: metrics, entitlements and deactivation', async () => {
        const one = await api('GET', `/api/v1/tenants/${c.tenantId}`, { token: operatorToken });
        assert.equal(one.status, 200);
        assert.equal(one.body.botPreference, choice);
        assert.ok(one.body.metrics.documents >= 5);
        assert.equal(one.body.metrics.conversations, deployed.length);
        assert.equal(one.body.metrics.activeKeys, 2);

        const ent = await api('PATCH', `/api/v1/tenants/${c.tenantId}`, { token: operatorToken, body: { entImageUpload: false } });
        assert.equal(ent.body.entImageUpload, false);
        assert.equal((await widget(c, 'GET', '/theme')).body.imagesEnabled, false, 'the plan gate wins over the tenant\'s own switch');
        const selfGrant = await ws(c, 'PATCH', '/features', { entImageUpload: true });
        assert.equal(selfGrant.status, 400, 'entitlement keys are not the tenant\'s to set');
        assert.equal((await ws(c, 'GET', '/features')).body.imageUpload, false, 'a tenant cannot grant itself a paid feature');

        await api('PATCH', `/api/v1/tenants/${c.tenantId}`, { token: operatorToken, body: { active: false } });
        assert.equal((await widget(c, 'POST', '/chat', { query: 'hi', botType: deployed[0] })).status, 401, 'a deactivated company\'s widget stops');
        await api('PATCH', `/api/v1/tenants/${c.tenantId}`, { token: operatorToken, body: { active: true, entImageUpload: true } });

        assert.equal((await api('GET', `/api/v1/tenants/${c.tenantId}`, { token: c.token })).status, 401, 'a client token is not an operator token');
      });
    });
  }

  describe('integrations and resilience (Both company)', () => {
    const c = () => companies.both;

    test('HubSpot: a consultancy lead becomes a contact; a signed status change comes back', async () => {
      const { encrypt } = require('../../src/utils/encryption');
      Object.assign(process.env, { CRM_SYNC_ENABLED: 'true', HUBSPOT_CLIENT_ID: 'journey-hub', HUBSPOT_CLIENT_SECRET: 'journey-hub-secret' });
      const portalId = String(crypto.randomInt(1e6, 9e6));
      await prisma.tenantCRMIntegration.create({
        data: {
          tenantId: c().tenantId, provider: 'HUBSPOT', isEnabled: true, portalId, fieldMapping: {},
          accessToken: encrypt('hub-access'), refreshToken: encrypt('hub-refresh'), tokenExpiry: new Date(Date.now() + 3600e3)
        }
      });
      const status = await ws(c(), 'GET', '/crm/hubspot');
      assert.equal(status.body.connected, true);
      assert.ok(!JSON.stringify(status.body).includes('hub-access'));

      const chat = await widget(c(), 'POST', '/chat', { query: 'What is the price of the Orbit Desk?', botType: 'sales' });
      const email = 'priya.hubspot@example.test';
      const r = await widget(c(), 'POST', '/form', { botType: 'sales', name: 'Priya', email, message: 'Quote for 10 desks', sessionId: chat.body.sessionId });
      assert.equal(r.status, 200);
      const lead = await until(() => prisma.lead.findFirst({ where: { tenantId: c().tenantId, email, crmRecordId: { not: null } } }), 'the HubSpot sync');
      assert.equal(lead.crmProvider, 'HUBSPOT');
      assert.ok(hubspot.contacts.some((x) => x.id === email && x.properties.lifecyclestage === 'lead'));

      const events = JSON.stringify([{ portalId: Number(portalId), objectId: lead.crmRecordId, propertyName: 'hs_lead_status', propertyValue: 'IN_PROGRESS' }]);
      const sig = crypto.createHash('sha256').update('journey-hub-secret' + events).digest('hex');
      const forged = await api('POST', '/api/v1/webhooks/hubspot', { body: events, headers: { 'x-hubspot-signature': 'bad' } });
      assert.equal(forged.status, 401);
      const hook = await api('POST', '/api/v1/webhooks/hubspot', { body: events, headers: { 'x-hubspot-signature': sig } });
      assert.deepEqual([hook.status, hook.body.updated], [200, 1]);
      const leads = await ws(c(), 'GET', '/leads');
      assert.equal(leads.body.leads.find((l) => l.email === email).status, 'CONTACTED');
    });

    test('Freshdesk: connecting verifies the key; a support ticket is mirrored there', async () => {
      const domain = `lumen-${crypto.randomBytes(3).toString('hex')}`;
      const conn = await ws(c(), 'POST', '/helpdesk/connect', { provider: 'freshdesk', freshdeskDomain: domain, apiKey: 'fd-journey-key' });
      assert.equal(conn.status, 200, JSON.stringify(conn.body));
      const status = await ws(c(), 'GET', '/helpdesk');
      assert.equal(status.body.connected, true);
      assert.ok(!JSON.stringify(status.body).includes('fd-journey-key'));

      const chat = await widget(c(), 'POST', '/chat', { query: 'Can I return a damaged chair after delivery?', botType: 'support' });
      const email = 'nisha.freshdesk@example.test';
      const r = await widget(c(), 'POST', '/form', { botType: 'support', email, message: 'The armrest is cracked', sessionId: chat.body.sessionId });
      assert.equal(r.status, 200);
      const ticket = await until(() => prisma.supportTicket.findFirst({ where: { tenantId: c().tenantId, contactEmail: email, helpdeskTicketId: { not: null } } }), 'the Freshdesk mirror');
      assert.equal(ticket.helpdeskProvider, 'freshdesk');
      assert.ok(freshdesk.tickets.some((t) => t.email === email && /armrest is cracked/.test(t.description)));
    });

    test('a repeated question is served from the cache until the knowledge changes', async () => {
      const q = 'How much does the Orbit Desk cost?';
      const asked = () => llm.calls.filter((x) => x.user.includes(q)).length;
      await widget(c(), 'POST', '/chat', { query: q, botType: 'sales' }); // fills the cache (operator edits earlier cleared it)
      const n0 = asked();
      const again = await widget(c(), 'POST', '/chat', { query: q, botType: 'sales' });
      assert.match(again.body.answer, /24,999/);
      assert.equal(asked(), n0, 'no AI call for a cached answer');
      await ws(c(), 'POST', '/documents', { title: 'Desk colours', content: 'The Orbit Desk comes in oak, walnut and white.' });
      await widget(c(), 'POST', '/chat', { query: q, botType: 'sales' });
      assert.equal(asked(), n0 + 1, 'a knowledge change drops the cached answer');
      const usage = await ws(c(), 'GET', '/usage');
      assert.ok(usage.body.cacheHits >= 1);
    });

    test('an AI outage gives the visitor a polite reply and lands in Improvements', async () => {
      llm.down = true;
      try {
        const r = await widget(c(), 'POST', '/chat', { query: 'How do I return a damaged chair? It is urgent.', botType: 'support' });
        assert.equal(r.status, 200);
        assert.ok(r.body.answer && !/error|exception|groq/i.test(r.body.answer), r.body.answer);
        assert.equal(r.body.handoff, true);
      } finally {
        llm.down = false;
      }
      const miss = await until(async () => {
        const x = await ws(c(), 'GET', '/improvements?botType=support');
        return x.body.sessions.flatMap((s) => s.weak).find((w) => w.missReason === 'outage') || null;
      }, 'the outage in Improvements');
      assert.ok(miss);
    });

    test('one company can never read another\'s records', async () => {
      const sales = companies.sales;
      const both = c();
      const theirLead = (await ws(both, 'GET', '/leads')).body.leads[0];
      assert.equal((await ws(sales, 'PATCH', `/leads/${theirLead.id}`, { status: 'CONTACTED' })).status, 404);
      const theirSession = (await ws(both, 'GET', '/sessions')).body.sessions[0];
      assert.equal((await ws(sales, 'GET', `/sessions/${theirSession.id}`)).status, 404);
      assert.equal((await api('POST', `/api/v1/tenant-chat/${both.slug}/chat`, { apiKey: sales.apiKey, body: { query: 'hi' } })).status, 401, 'one company\'s key cannot open another\'s widget');
    });
  });
});
