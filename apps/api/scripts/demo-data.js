#!/usr/bin/env node
// Temporary demo data, so the dashboard can be looked at with realistic
// numbers. Everything lives under ONE throw-away company (slug below); removing
// that company deletes every demo row with it (all tables cascade from Tenant),
// and no real company's data is touched.
//
//   node scripts/demo-data.js seed [section]   add demo data (default: overview)
//   node scripts/demo-data.js remove           delete the demo company and all its data
//
// Sections so far: overview, documents. Re-running a section replaces its demo rows.
// No AI calls are made and nothing is sent anywhere.

require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const crypto = require('crypto');
const { PrismaClient } = require('@prisma/client');
const { hashPassword } = require('../src/utils/password');

const prisma = new PrismaClient();

const DEMO = {
  slug: 'demo-sunrise-dental',
  name: 'Sunrise Dental Care (DEMO)',
  industryLabel: 'Dental Clinic',
  email: 'demo@sunrise-dental.demo',
  password: 'DemoOrb@2026'
};

// Seeded randomness, so every run gives the same picture.
let seed = 42;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const between = (a, b) => a + Math.floor(rand() * (b - a + 1));

// A time `daysAgo` days back at an IST business-ish hour (more traffic midday/evening).
const IST_HOURS = [9, 10, 10, 11, 11, 11, 12, 12, 13, 14, 15, 16, 17, 17, 18, 18, 19, 19, 20, 21, 22];
function atIst(daysAgo, hour = pick(IST_HOURS), minute = between(0, 59)) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - daysAgo);
  d.setUTCHours(hour, minute, between(0, 59), 0);
  const at = new Date(d.getTime() - 330 * 60 * 1000); // IST → UTC
  // Never in the future: a chat "later today" moves into the last few hours.
  const latest = Date.now() - 30 * 60 * 1000;
  return at.getTime() > latest ? new Date(latest - between(0, 240) * 60 * 1000) : at;
}
const later = (date, seconds) => new Date(date.getTime() + seconds * 1000);

// ── Knowledge ────────────────────────────────────────────────────────────────
const DOCUMENTS = [
  { title: 'About Sunrise Dental Care', category: 'CORE_OVERVIEW', origin: 'website', sourceUrl: 'https://sunrise-dental.demo/about', addedVia: 'crawl', daysAgo: 40,
    content: '## Who we are\nSunrise Dental Care is a family dental clinic in Pune with 3 branches (Baner, Kothrud, Viman Nagar), open since 2012.\n\n## What we offer\nGeneral check-ups, cleaning, fillings, root canal treatment, braces and clear aligners, implants, teeth whitening and kids dentistry.\n\n## Contact\nCall +91 20 4000 1234 or email care@sunrise-dental.demo. Open Mon–Sat 9 am–9 pm, Sun 10 am–2 pm.' },
  { title: 'Treatment Prices 2026', category: 'CUSTOM_POLICY', origin: 'file', sourceFile: 'Price_List_2026.pdf', addedVia: 'upload', daysAgo: 35,
    content: '## Consultation\nFirst consultation ₹500, free with any treatment booked the same day.\n\n## Cleaning & whitening\nScaling and polishing ₹1,500. Teeth whitening ₹8,000 per session.\n\n## Root canal\nSingle sitting root canal ₹6,500 to ₹9,000 depending on the tooth. Crown extra from ₹5,000.\n\n## Braces & aligners\nMetal braces ₹35,000. Ceramic braces ₹55,000. Clear aligners from ₹1,20,000. EMI available for 6 to 12 months.\n\n## Implants\nSingle implant with crown from ₹28,000.' },
  { title: 'Appointments, Cancellations & Payments', category: 'CUSTOM_POLICY', origin: 'written', authorName: 'Dr. Meera Kulkarni', addedVia: 'write', daysAgo: 30,
    content: '## Booking\nBook by phone, WhatsApp or the website chat. Same-day slots are usually available before 12 pm.\n\n## Cancellation\nCancel or reschedule free up to 4 hours before. Late cancellations are charged ₹300.\n\n## Payments\nWe accept UPI, cards, cash and most dental insurance plans (Star Health, HDFC Ergo, ICICI Lombard).' },
  { title: 'Patient FAQ', category: 'FAQ', origin: 'written', authorName: 'Front desk', addedVia: 'write', daysAgo: 22,
    content: '## Does root canal hurt?\nIt is done under local anaesthesia, most patients feel only mild pressure.\n\n## How long do aligners take?\nUsually 6 to 18 months depending on the case.\n\n## Do you treat children?\nYes, kids dentistry from age 3 at all branches.\n\n## Is parking available?\nFree parking at Baner and Viman Nagar; paid parking next to Kothrud.' },
  { title: 'Aftercare Instructions', category: 'FAQ', origin: 'file', sourceFile: 'Aftercare_Guide.docx', addedVia: 'upload', daysAgo: 14,
    content: '## After extraction\nBite on gauze for 30 minutes, no hot food for 24 hours, no spitting or straws.\n\n## After root canal\nAvoid chewing on that side until the crown is fitted. Take prescribed medicines on time.\n\n## Swelling or bleeding\nIf bleeding does not stop after 2 hours or swelling grows after day 3, call the clinic.' },
  { title: 'Why choose Sunrise', category: 'CORE_OVERVIEW', origin: 'website', sourceUrl: 'https://sunrise-dental.demo/why-us', addedVia: 'crawl', daysAgo: 9,
    content: '## Why patients choose us\n12+ years, 25,000+ happy patients, 4.8★ on Google. Digital X-ray and painless laser options.\n\n## Compared with chain clinics\nThe same dentist sees you every visit, prices are written up front and EMI has no hidden fees.' }
];

// ── Conversations ────────────────────────────────────────────────────────────
// [question, answer, answered?] per bot.
const SUPPORT_QA = [
  ['What are your timings on Sunday?', 'We are open on Sunday from 10 am to 2 pm at all three branches.', true],
  ['I have swelling after my extraction yesterday, is that normal?', 'Some swelling for 2–3 days is normal. If it keeps growing after day 3 or bleeding does not stop, please call us on +91 20 4000 1234.', true],
  ['Can I reschedule my appointment for tomorrow?', 'Yes, you can reschedule free up to 4 hours before your slot. Shall I help you raise a request for the front desk?', true],
  ['Do you accept Star Health insurance?', 'Yes, we accept Star Health, HDFC Ergo and ICICI Lombard dental plans.', true],
  ['What should I eat after root canal?', 'Eat soft food and avoid chewing on the treated side until your crown is fitted.', true],
  ['Is parking available at Kothrud?', 'Kothrud has paid parking right next to the clinic. Baner and Viman Nagar have free parking.', true],
  ['My crown came off, what do I do?', "I'm sorry about that! Please keep the crown safe and call the clinic so we can re-fix it quickly. I can also raise a ticket for our team.", false],
  ['Do you treat kids?', 'Yes, we offer kids dentistry from age 3 at every branch.', true],
  ['Can I get my X-ray report on email?', "I don't have that detail. Let me connect you with our team so they can share it.", false]
];
const SALES_QA = [
  ['How much do braces cost?', 'Metal braces are ₹35,000, ceramic ₹55,000, and clear aligners start at ₹1,20,000. EMI is available for 6–12 months.', true],
  ['What is the price of teeth whitening?', 'Teeth whitening is ₹8,000 per session.', true],
  ['Do you have EMI for implants?', 'Yes, EMI for 6 to 12 months is available. A single implant with crown starts at ₹28,000.', true],
  ['How much is a root canal?', 'A single-sitting root canal is ₹6,500–₹9,000 depending on the tooth; a crown starts at ₹5,000 extra.', true],
  ['Is the first consultation free?', 'The first consultation is ₹500, and it is free if you book a treatment the same day.', true],
  ['Why should I choose you over a chain clinic?', 'You see the same dentist each visit, prices are written up front, and our EMI has no hidden fees. We have 25,000+ patients and a 4.8★ rating.', true],
  ['How long do aligners take?', 'Usually 6 to 18 months, depending on your case. A consultation will give you an exact plan.', true],
  ['Do you offer a family package?', "I don't have details on family packages. Would you like our team to call you with an offer?", false]
];

const TICKETS = [
  { query: 'My crown came off after lunch, need it fixed urgently', kind: 'human_request', status: 'open', name: 'Rohit Sharma', email: 'rohit.s@example.com', phone: '+91 98200 11111', daysAgo: 0 },
  { query: 'Please email my X-ray report from last visit', kind: 'contact_request', status: 'open', name: 'Anita Desai', email: 'anita.d@example.com', daysAgo: 1 },
  { query: 'Severe pain after filling, want to talk to the doctor', kind: 'human_request', status: 'open', name: 'Karan Mehta', email: 'karan.m@example.com', phone: '+91 99300 22222', daysAgo: 2 },
  { query: 'Reschedule my Saturday appointment to Monday evening', kind: 'support_form', status: 'open', name: 'Priya Nair', email: 'priya.n@example.com', phone: '+91 90040 33333', daysAgo: 3, source: 'support_form' },
  { query: 'Insurance claim form needs clinic stamp', kind: 'support_form', status: 'open', name: 'Vikram Joshi', email: 'vikram.j@example.com', daysAgo: 5, source: 'support_form' },
  { query: 'Bleeding has not stopped after extraction', kind: 'human_request', status: 'answered', name: 'Sneha Patil', email: 'sneha.p@example.com', daysAgo: 7 },
  { query: 'Need a callback about my child’s braces appointment', kind: 'contact_request', status: 'answered', name: 'Farhan Shaikh', email: 'farhan.s@example.com', daysAgo: 10 },
  { query: 'Want to see the doctor before starting aligners', kind: 'demo_request', status: 'answered', name: 'Neha Gupta', email: 'neha.g@example.com', daysAgo: 13 },
  { query: 'Lost my prescription, please resend', kind: 'support_form', status: 'answered', name: 'Arjun Rao', email: 'arjun.r@example.com', daysAgo: 18, source: 'support_form' },
  { query: 'Billing shows double charge for scaling', kind: 'human_request', status: 'answered', name: 'Meghna Iyer', email: 'meghna.i@example.com', daysAgo: 24 }
];

// ── Helpers ──────────────────────────────────────────────────────────────────
async function getOrCreateTenant() {
  const existing = await prisma.tenant.findUnique({ where: { slug: DEMO.slug } });
  if (existing) return existing;
  const tenant = await prisma.tenant.create({
    data: {
      slug: DEMO.slug, name: DEMO.name, industryLabel: DEMO.industryLabel,
      businessCategory: 'healthcare', botPreference: 'both',
      createdAt: atIst(45, 11)
    }
  });
  await prisma.tenantUser.create({
    data: { tenantId: tenant.id, email: DEMO.email, name: 'Demo Owner', passwordHash: hashPassword(DEMO.password) }
  });
  return tenant;
}

// A sample training-check result. The real auditor builds the report from the
// demo documents, but the AI's verdict is this canned one: the model is never
// called, so it costs nothing.
const SAMPLE_AUDIT = {
  pillars: {
    identity: { score: 90, summary: 'Clear clinic profile, branches, hours and contact details.', gaps: [] },
    features: { score: 75, summary: 'All main treatments listed; some lack detail on duration.', gaps: ['How long each treatment takes'] },
    pricing: { score: 85, summary: 'Prices for every main treatment and EMI terms.', gaps: ['Family or membership packages'] },
    support: { score: 70, summary: 'Aftercare, booking and cancellation covered.', gaps: ['How to get reports and X-rays', 'Emergency after-hours number'] },
    sales: { score: 65, summary: 'Ratings and comparison with chains present.', gaps: ['Patient case studies or before/after results'] }
  },
  criticalGaps: { support: ['Emergency contact outside clinic hours'], sales: ['Package or membership offers'] },
  requirements: {
    support: ['Add how patients can get their X-ray and reports', 'Add an after-hours emergency number'],
    sales: ['Add family or membership packages', 'Add 2–3 patient success stories']
  }
};
async function seedReadiness(tenant, audit = SAMPLE_AUDIT) {
  const llm = require('../src/engine/llmClient');
  const saved = { configured: llm.isLlmConfigured, generate: llm.generateAnswer };
  llm.isLlmConfigured = () => true;
  llm.generateAnswer = async () => ({ text: JSON.stringify(audit), provider: 'demo', model: 'demo', usage: {} });
  try {
    const { auditKnowledge, saveTenantReadiness } = require('../src/services/botAuditor');
    const documents = await prisma.tenantDocument.findMany({
      where: { tenantId: tenant.id }, select: { id: true, title: true, content: true, category: true, botScope: true }
    });
    const report = await auditKnowledge({ company: tenant, documents, tenantId: null, botPreference: tenant.botPreference || 'both' });
    await saveTenantReadiness(tenant.id, report);
  } finally {
    llm.isLlmConfigured = saved.configured;
    llm.generateAnswer = saved.generate;
  }
}

async function seedOverview(tenant) {
  const tenantId = tenant.id;
  // Replace this section's rows so a re-run doesn't double them.
  await prisma.$transaction([
    prisma.chatSession.deleteMany({ where: { tenantId } }),
    prisma.usageLog.deleteMany({ where: { tenantId } }),
    prisma.supportTicket.deleteMany({ where: { tenantId } }),
    prisma.tenantApiKey.deleteMany({ where: { tenantId } }),
    prisma.tenantDocument.deleteMany({ where: { tenantId } })
  ]);

  // Documents
  for (const d of DOCUMENTS) {
    const at = atIst(d.daysAgo, 11);
    await prisma.tenantDocument.create({
      data: {
        tenantId, title: d.title, content: d.content, category: d.category, origin: d.origin,
        sourceUrl: d.sourceUrl || null, sourceFile: d.sourceFile || null, authorName: d.authorName || null,
        addedVia: d.addedVia, createdAt: at, updatedAt: at
      }
    });
  }

  // API keys: one live (widget seen on the site), one revoked. The plaintext is
  // thrown away at once, so neither key can be used to call the API.
  const key = () => `tk_${crypto.randomBytes(24).toString('hex')}`;
  const live = key(); const old = key();
  await prisma.tenantApiKey.createMany({
    data: [
      { tenantId, keyHash: crypto.createHash('sha256').update(live).digest('hex'), keyPrefix: live.slice(0, 9), label: 'Website',
        createdAt: atIst(38, 12), lastUsedAt: atIst(0, 18), widgetSeenAt: atIst(0, 18), widgetUrl: 'https://sunrise-dental.demo/',
        allowedOrigins: ['https://sunrise-dental.demo'] },
      { tenantId, keyHash: crypto.createHash('sha256').update(old).digest('hex'), keyPrefix: old.slice(0, 9), label: 'Old test key',
        createdAt: atIst(44, 15), lastUsedAt: atIst(39, 16), revokedAt: atIst(38, 12) }
    ]
  });

  // Conversations over the last 30 days, growing towards today, with one
  // UsageLog per AI answer (some served from cache).
  let sessions = 0; let questions = 0;
  for (let daysAgo = 29; daysAgo >= 0; daysAgo--) {
    const weekend = new Date(atIst(daysAgo, 12)).getUTCDay() % 6 === 0;
    const count = Math.max(1, Math.round((3 + (29 - daysAgo) * 0.25) * (weekend ? 0.6 : 1)) + between(-1, 2));
    for (let i = 0; i < count; i++) {
      const botType = rand() < 0.55 ? 'support' : 'sales';
      const bank = botType === 'support' ? SUPPORT_QA : SALES_QA;
      const turns = between(1, 3);
      const start = atIst(daysAgo);
      const messages = []; const usage = [];
      let t = start;
      for (let n = 0; n < turns; n++) {
        const [q, a, answered] = pick(bank);
        messages.push({ role: 'user', content: q, botType, createdAt: t });
        t = later(t, between(2, 6));
        messages.push({ role: 'assistant', content: a, botType, answered, confidence: answered ? 0.55 + rand() * 0.4 : 0.32,
          missReason: answered ? null : 'no_answer', createdAt: t });
        const cacheHit = answered && rand() < 0.2;
        const promptTokens = cacheHit ? 0 : between(900, 1800); const completionTokens = cacheHit ? 0 : between(60, 220);
        usage.push({ tenantId, botType, provider: cacheHit ? 'cache' : 'groq', model: cacheHit ? 'cache' : 'llama-3.3-70b-versatile',
          promptTokens, completionTokens, estimatedCostUsd: cacheHit ? 0 : (promptTokens * 0.59 + completionTokens * 0.79) / 1e6,
          cacheHit, savedTokens: cacheHit ? 1400 : 0, savedCostUsd: cacheHit ? 0.0009 : 0, createdAt: t });
        t = later(t, between(20, 180));
        questions++;
      }
      await prisma.chatSession.create({
        data: {
          tenantId, botType, startedAt: start, lastMessageAt: messages[messages.length - 1].createdAt,
          messageCount: messages.length, externalUserId: `visitor-${crypto.randomBytes(4).toString('hex')}`,
          endedAt: daysAgo > 0 ? later(t, 60) : null,
          messages: { create: messages }
        }
      });
      await prisma.usageLog.createMany({ data: usage });
      sessions++;
    }
  }

  // Support tickets (the Tickets page shows only the support bot's follow-up kinds).
  for (const tk of TICKETS) {
    const at = atIst(tk.daysAgo);
    await prisma.supportTicket.create({
      data: {
        tenantId, query: tk.query, kind: tk.kind, botType: 'support', status: tk.status,
        visitorName: tk.name, contactEmail: tk.email, contactPhone: tk.phone || null, source: tk.source || 'chat',
        transcript: [{ role: 'user', content: tk.query }, { role: 'assistant', content: 'I have passed this to our team, they will get back to you shortly.' }],
        createdAt: at
      }
    });
  }

  await seedReadiness(tenant);
  return { documents: DOCUMENTS.length, apiKeys: 2, sessions, questions, tickets: TICKETS.length };
}

// ── Documents page ───────────────────────────────────────────────────────────
// Every kind of source the page can show: website (import + sync), uploaded
// files, written by the team (Write tab, a ticket answer, an Improvements fix),
// the product catalog, and one old unlabelled document. Some are pinned to one
// bot so the "Sales bot" / "Support bot" / "Both bots" badges appear.
const SCOPES = { 'About Sunrise Dental Care': 'BOTH', 'Treatment Prices 2026': 'SALES', 'Aftercare Instructions': 'SUPPORT' };
const MORE_DOCUMENTS = [
  { title: 'Kids Dentistry', category: 'CORE_OVERVIEW', origin: 'website', sourceUrl: 'https://sunrise-dental.demo/kids', addedVia: 'sync', daysAgo: 5,
    content: '## Kids dentistry\nGentle check-ups for children from age 3, fluoride varnish, sealants and milk-tooth fillings.\n\n## First visit\nThe first kids visit is a short, fun "meet the dentist" session, ₹300.' },
  { title: 'Dental Insurance & Claims', category: 'CUSTOM_POLICY', origin: 'file', sourceFile: 'Insurance_Claims_Guide.pdf', addedVia: 'upload', daysAgo: 3, botScope: 'SUPPORT',
    content: '## Cashless\nCashless treatment for Star Health, HDFC Ergo and ICICI Lombard dental plans. Bring your policy card and a photo ID.\n\n## Reimbursement\nFor other insurers we give a stamped bill, prescription and treatment summary within 2 working days.' },
  { title: 'Emergency & After-hours Care', category: 'FAQ', origin: 'written', authorName: 'Dr. Meera Kulkarni', addedVia: 'write', daysAgo: 2, botScope: 'SUPPORT',
    content: '## Dental emergency after hours\nCall the on-call dentist on +91 98220 55555 (8 pm–9 am and Sunday afternoons).\n\n## What counts as an emergency\nSevere pain, a knocked-out tooth, heavy bleeding or facial swelling.' },
  { title: 'How to get your X-ray and reports', category: 'FAQ', origin: 'written', authorName: 'Front desk', addedVia: 'ticket', daysAgo: 1,
    content: '## X-ray and reports\nReports are emailed within 24 hours of your visit. If you did not get them, write to care@sunrise-dental.demo with your name and visit date.' },
  { title: 'Family Dental Plan', category: 'CUSTOM_POLICY', origin: 'written', authorName: 'Dr. Meera Kulkarni', addedVia: 'improvement', daysAgo: 0, botScope: 'SALES',
    content: '## Family plan\n₹4,999 a year for up to 4 family members: 2 check-ups and 2 cleanings each, plus 15% off every other treatment.' },
  { title: 'Clinic Brochure (old)', category: 'CORE_OVERVIEW', origin: null, addedVia: null, daysAgo: 60,
    content: '## Sunrise Dental Care\nFamily dentistry in Pune since 2012. Visit us at Baner or Kothrud.' }
];
const PRODUCTS = [
  { name: 'Teeth Whitening Session', sku: 'WHT-01', price: '₹8,000', category: 'Cosmetic', description: 'One in-clinic laser whitening session, about 60 minutes.' },
  { name: 'Metal Braces', sku: 'BRC-MET', price: '₹35,000', category: 'Orthodontics', description: 'Full treatment with monthly adjustments. EMI available.' },
  { name: 'Clear Aligners', sku: 'ALN-01', price: 'From ₹1,20,000', category: 'Orthodontics', description: 'Invisible aligners, 6 to 18 months. EMI available.' },
  { name: 'Single Implant with Crown', sku: 'IMP-01', price: 'From ₹28,000', category: 'Implants', description: 'Titanium implant and ceramic crown.' },
  { name: 'Family Dental Plan', sku: 'PLAN-FAM', price: '₹4,999 / year', category: 'Plans', description: 'Up to 4 members: 2 check-ups and 2 cleanings each, 15% off treatments.' }
];
const DOCS_AUDIT = {
  pillars: {
    identity: { score: 92, summary: 'Clear clinic profile, branches, hours and contact details.', gaps: [] },
    features: { score: 85, summary: 'Treatments, kids dentistry and products are well described.', gaps: ['How long each treatment takes'] },
    pricing: { score: 90, summary: 'Prices, EMI, a family plan and a product catalog.', gaps: [] },
    support: { score: 85, summary: 'Aftercare, emergencies, insurance and reports are covered.', gaps: ['Wheelchair access at each branch'] },
    sales: { score: 70, summary: 'Ratings, comparison and offers present.', gaps: ['Patient case studies or before/after results'] }
  },
  criticalGaps: { support: [], sales: ['Patient success stories'] },
  requirements: {
    support: ['Add accessibility details for each branch'],
    sales: ['Add 2–3 patient success stories', 'Add how long each treatment takes']
  }
};

async function seedDocuments(tenant) {
  const tenantId = tenant.id;
  await prisma.$transaction([
    prisma.productCatalog.deleteMany({ where: { tenantId } }),
    prisma.tenantDocument.deleteMany({ where: { tenantId } })
  ]);
  for (const d of [...DOCUMENTS, ...MORE_DOCUMENTS]) {
    const at = atIst(d.daysAgo, 11);
    await prisma.tenantDocument.create({
      data: {
        tenantId, title: d.title, content: d.content, category: d.category, origin: d.origin,
        sourceUrl: d.sourceUrl || null, sourceFile: d.sourceFile || null, authorName: d.authorName || null,
        addedVia: d.addedVia, botScope: d.botScope || SCOPES[d.title] || 'AUTO', createdAt: at, updatedAt: at
      }
    });
  }
  // Product catalog: its own document (shown on the Documents tab) + the rows
  // on the Product catalog tab.
  const catAt = atIst(12, 16);
  const catalogText = '## Product catalog\n' + PRODUCTS.map((p) => `- ${p.name} (SKU ${p.sku}) — ${p.price}. ${p.description}`).join('\n');
  const catalogDoc = await prisma.tenantDocument.create({
    data: { tenantId, title: 'Product catalog', content: catalogText, category: 'CUSTOM_POLICY', origin: 'catalog', addedVia: 'catalog', createdAt: catAt, updatedAt: catAt }
  });
  await prisma.productCatalog.createMany({
    data: PRODUCTS.map((p, i) => ({ tenantId, documentId: catalogDoc.id, ...p, createdAt: later(catAt, i), updatedAt: later(catAt, i) }))
  });

  const docs = await prisma.tenantDocument.findMany({ where: { tenantId } });
  const crawl = await seedWebsiteSync(tenantId);
  const improvements = await seedImprovements(tenantId, docs);
  await seedReadiness(tenant, DOCS_AUDIT);
  return { documents: docs.length, products: PRODUCTS.length, ...crawl, ...improvements };
}

// Website sync tab: the site to keep in sync (weekly on) and four past runs,
// one of them failed, each with its page-by-page change report.
const SITE = 'https://sunrise-dental.demo';
async function seedWebsiteSync(tenantId) {
  await prisma.$transaction([
    prisma.tenantCrawlRun.deleteMany({ where: { tenantId } }),
    prisma.tenantCrawlSource.deleteMany({ where: { tenantId } })
  ]);
  const page = (path, title, status, error) => ({ url: `${SITE}${path}`, title, status, ...(error ? { error } : {}) });
  const runs = [
    { daysAgo: 40, trigger: 'manual', status: 'completed', pages: [
      page('/', 'Sunrise Dental Care — Home', 'added'), page('/about', 'About Sunrise Dental Care', 'added'),
      page('/treatments', 'Treatments', 'added'), page('/why-us', 'Why choose Sunrise', 'added'),
      page('/contact', 'Contact & branches', 'added'), page('/blog/diwali-offer', 'Diwali whitening offer', 'added')] },
    { daysAgo: 26, trigger: 'scheduled', status: 'completed', pages: [
      page('/', 'Sunrise Dental Care — Home', 'unchanged'), page('/about', 'About Sunrise Dental Care', 'unchanged'),
      page('/treatments', 'Treatments', 'updated'), page('/why-us', 'Why choose Sunrise', 'unchanged'),
      page('/contact', 'Contact & branches', 'unchanged'), page('/blog/diwali-offer', 'Diwali whitening offer', 'unchanged')] },
    { daysAgo: 12, trigger: 'scheduled', status: 'failed', error: `Could not read ${SITE}/sitemap.xml — the site did not answer within 30 seconds.` },
    { daysAgo: 5, trigger: 'scheduled', status: 'completed', pages: [
      page('/', 'Sunrise Dental Care — Home', 'unchanged'), page('/about', 'About Sunrise Dental Care', 'unchanged'),
      page('/treatments', 'Treatments', 'unchanged'), page('/why-us', 'Why choose Sunrise', 'updated'),
      page('/contact', 'Contact & branches', 'unchanged'), page('/kids', 'Kids Dentistry', 'added'),
      page('/blog/diwali-offer', 'Diwali whitening offer', 'removed'),
      page('/careers', 'Careers', 'error', 'The page returned 404 Not Found')] }
  ];
  let last = null;
  for (const r of runs) {
    const startedAt = atIst(r.daysAgo, 3, 30); // weekly runs happen at night
    const pages = r.pages || [];
    const n = (s) => pages.filter((p) => p.status === s).length;
    const counts = { discovered: pages.length, added: n('added'), updated: n('updated'), removed: n('removed'), unchanged: n('unchanged'), errors: n('error') };
    last = await prisma.tenantCrawlRun.create({
      data: {
        tenantId, sourceUrl: SITE, trigger: r.trigger, status: r.status,
        pagesDiscovered: counts.discovered, pagesAdded: counts.added, pagesUpdated: counts.updated,
        pagesRemoved: counts.removed, pagesUnchanged: counts.unchanged, errorsCount: r.error ? 1 : counts.errors,
        report: r.error ? { error: r.error, counts } : { counts, pages, sitemaps: [`${SITE}/sitemap.xml`] },
        startedAt, finishedAt: later(startedAt, r.error ? 30 : between(25, 70))
      }
    });
  }
  await prisma.tenantCrawlSource.create({
    data: { tenantId, url: SITE, weeklyEnabled: true, lastRunAt: last.finishedAt, lastRunId: last.id, lastStatus: last.status, createdAt: atIst(40, 3) }
  });
  return { syncRuns: runs.length };
}

// Improvements tab: conversations where a bot missed, one of each kind the
// page shows: no answer, partly answered, low confidence, AI outage, budget
// reached. Good answers in the same chats carry "Answered from" sources.
// Their visitor ids are fixed (IMPROVE_VISITORS) so a re-run replaces only them.
const IMPROVEMENT_CHATS = [
  { bot: 'support', daysAgo: 0, turns: [
    ['Is parking available at Kothrud?', 'Kothrud has paid parking right next to the clinic. Baner and Viman Nagar have free parking.', { src: 'Patient FAQ' }],
    ['Do you have wheelchair access at Kothrud?', "I don't have that detail. Would you like me to connect you with our team?", { miss: 'no_answer', conf: 0.18 }]] },
  { bot: 'sales', daysAgo: 1, turns: [
    ['How long does teeth whitening last?', 'Teeth whitening is ₹8,000 per session and is done in the clinic in about an hour. I could not find how long the results last.', { miss: 'partial', conf: 0.72, missingInfo: 'how long whitening results last', src: 'Treatment Prices 2026' }]] },
  { bot: 'sales', daysAgo: 2, turns: [
    ['Do you have before and after photos of aligner patients?', "I don't have before/after photos to share. Our team can show you real cases at a consultation.", { miss: 'no_answer', conf: 0.22 }],
    ['Any discount for students?', "I don't have details on student discounts. Shall I ask our team to call you?", { miss: 'no_answer', conf: 0.15 }]] },
  { bot: 'support', daysAgo: 3, turns: [
    ['Can I get a medical certificate for leave from office?', 'You can ask the front desk at your visit; they can help with visit papers.', { answered: true, conf: 0.34 }]] },
  { bot: 'support', daysAgo: 5, turns: [
    ['What should I do after an extraction?', 'Bite on gauze for 30 minutes, avoid hot food for 24 hours, and do not spit or use straws.', { src: 'Aftercare Instructions' }],
    ['Which doctor is at Viman Nagar on Saturdays?', "I don't have the doctors' schedule. Let me connect you with our team.", { miss: 'no_answer', conf: 0.2 }]] },
  { bot: 'sales', daysAgo: 6, turns: [
    ['How many sittings does an implant take?', 'A single implant with crown starts at ₹28,000. I could not find how many sittings it needs.', { miss: 'partial', conf: 0.68, missingInfo: 'number of sittings and total time for an implant', src: 'Treatment Prices 2026' }]] },
  { bot: 'support', daysAgo: 8, turns: [
    ['Is the clinic open on Diwali?', "Sorry, I'm having trouble answering right now. Please try again in a moment or call +91 20 4000 1234.", { miss: 'outage', conf: 0.56 }]] },
  { bot: 'sales', daysAgo: 9, turns: [
    ['Do you do gum surgery?', 'Sorry, I can’t answer right now. Please leave your number and our team will call you.', { miss: 'budget', conf: 0.61 }]] },
  { bot: 'support', daysAgo: 11, turns: [
    ['Do you accept Star Health insurance?', 'Yes, we accept Star Health, HDFC Ergo and ICICI Lombard dental plans.', { src: 'Dental Insurance & Claims' }],
    ['Do you offer sedation for anxious patients?', "I don't have that information. Our team can help — shall I connect you?", { miss: 'no_answer', conf: 0.12 }]] }
];
const IMPROVE_VISITORS = IMPROVEMENT_CHATS.map((_, i) => `visitor-${(0x5e1a90 + i * 7919).toString(16)}`);
async function seedImprovements(tenantId, docs) {
  await prisma.chatSession.deleteMany({ where: { tenantId, externalUserId: { in: IMPROVE_VISITORS } } });
  const sourceOf = (title) => {
    const d = docs.find((x) => x.title === title);
    return d ? [{ documentId: d.id, title: d.title, section: null, origin: d.origin, sourceUrl: d.sourceUrl, sourceFile: d.sourceFile,
      authorName: d.authorName, category: d.category, cited: true }] : null;
  };
  let misses = 0;
  for (const [i, chat] of IMPROVEMENT_CHATS.entries()) {
    const start = atIst(chat.daysAgo);
    let t = start;
    const messages = [];
    for (const [q, a, o] of chat.turns) {
      messages.push({ role: 'user', content: q, botType: chat.bot, createdAt: t });
      t = later(t, between(2, 6));
      const isMiss = !!o.miss || o.conf < 0.4;
      if (isMiss) misses++;
      messages.push({
        role: 'assistant', content: a, botType: chat.bot, createdAt: t,
        answered: o.miss ? o.miss === 'partial' : true,
        confidence: o.conf === undefined ? 0.6 + rand() * 0.3 : o.conf,
        missReason: o.miss || null, missingInfo: o.missingInfo || null,
        sources: o.src ? sourceOf(o.src) : undefined
      });
      t = later(t, between(30, 120));
    }
    await prisma.chatSession.create({
      data: {
        tenantId, botType: chat.bot, externalUserId: IMPROVE_VISITORS[i], startedAt: start,
        lastMessageAt: messages[messages.length - 1].createdAt, messageCount: messages.length,
        endedAt: chat.daysAgo > 0 ? later(t, 60) : null, messages: { create: messages }
      }
    });
  }
  return { improvementChats: IMPROVEMENT_CHATS.length, missedAnswers: misses };
}

const SECTIONS = { overview: seedOverview, documents: seedDocuments };

async function main() {
  const [cmd, section = 'overview'] = process.argv.slice(2);
  if (cmd === 'remove') {
    const { count } = await prisma.tenant.deleteMany({ where: { slug: DEMO.slug } });
    console.log(count ? `Removed the demo company "${DEMO.name}" and all its data.` : 'No demo company found — nothing to remove.');
    return;
  }
  if (cmd !== 'seed' || !SECTIONS[section]) {
    console.log(`Usage: node scripts/demo-data.js seed [${Object.keys(SECTIONS).join('|')}] | remove`);
    process.exitCode = 1;
    return;
  }
  const tenant = await getOrCreateTenant();
  const result = await SECTIONS[section](tenant);
  console.log(`Seeded "${section}" for ${DEMO.name}:`, result);
  console.log(`Log in to the dashboard with  ${DEMO.email}  /  ${DEMO.password}`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
