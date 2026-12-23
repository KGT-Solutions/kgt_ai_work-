const express = require('express');
const { logger } = require('../lib/logger');
const crypto = require('crypto');
const prisma = require('../lib/prisma');
const multer = require('multer');
const { crawlSite, CrawlerError, isFocusPath } = require('../services/shared/crawler');
const { pdfToDocuments, PdfIngestError } = require('../services/shared/pdfIngest');
const { parseCategory, suggestCategory } = require('../services/shared/documentCategory');
const { createIpRateLimiter } = require('../utils/ipRateLimit');
const { issueApiKey } = require('../utils/tenantApiKeys');
const { hashPassword } = require('../utils/password');
const { signClientToken } = require('../middleware/clientAuth');
const { crawlConsentRecord, hostOf } = require('../services/shared/crawlConsent');
const { scheduleFaqGeneration } = require('../services/tenantFaqs');
const { parseBotScope, parseBotPreference } = require('../services/shared/botScope');
const { parseBusinessCategory } = require('../services/shared/businessCategory');
const { claimVerification, ACCOUNT_EXISTS } = require('../services/verificationService');
const { maskAddress } = require('../services/mailer');
const { ingestUpload, FileIngestError, MAX_UPLOAD_BYTES } = require('../services/shared/fileIngest');
const { sanitizeBrand } = require('../services/shared/themeGenerator');
const { saveBrandKit } = require('../services/branding');

class UnverifiedEmail extends Error {}
const {
  auditKnowledge, recomputeReadiness, rememberWizardAudit, takeWizardAudit, saveTenantReadiness, scheduleTenantAudit, contentHash
} = require('../services/botAuditor');

// Gap items the visitor marked "Optional / Not applicable" in the wizard, kept
// in the saved report so the launched dashboard opens with the boosted scores.
// Soft-sanitised: a list of short strings, deduped, capped — never a hard error.
function parseIgnoredRequirements(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((v) => String(v || '').trim()).filter((v) => v && v.length <= 100))].slice(0, 50);
}

// Public self-serve registration wizard backend (apps/admin-web/pages/register.js).
// Deliberately unauthenticated — that's the entire point of self-serve — so
// everything here is IP-rate-limited and server-side capped instead of
// relying on a login. This is a materially different trust boundary from
// tenantAdmin.routes.js (operators only): anyone on the internet can call
// these two endpoints, so nothing here should assume good-faith input.
//
// Two-step split mirrors the wizard's own Step 2 (preview + edit) / Step 3
// (finalize) split: /analyze crawls (and /analyze-pdf parses an uploaded
// PDF) and returns pages WITHOUT creating
// anything (no tenant exists yet, so there's nothing to persist to or
// invalidate); /complete creates the Tenant + TenantDocument rows from
// whatever the visitor reviewed/edited in the browser — not a fresh crawl,
// so an edit made in Step 2 is exactly what gets trained on.
const router = express.Router();

const isAnalyzeRateLimited = createIpRateLimiter({ name: 'register-analyze', max: 8, windowMs: 10 * 60 * 1000 });
// Signups per IP per hour. Every attempt counts, including rejected ones, so
// the endpoint can't be used to probe which emails already have accounts.
const isCompleteRateLimited = createIpRateLimiter({ name: 'register-complete', max: Number(process.env.SIGNUP_RATE_LIMIT_MAX) || 3, windowMs: 60 * 60 * 1000 });
const isPdfRateLimited = createIpRateLimiter({ name: 'register-upload', max: 10, windowMs: 10 * 60 * 1000 });
// Each readiness check is an LLM call paid by us, on a public route. The wizard
// re-checks after every upload on its Training screen, hence room for a dozen.
const isAuditRateLimited = createIpRateLimiter({ name: 'register-audit', max: Number(process.env.PREFLIGHT_AUDIT_RATE_LIMIT_MAX) || 12, windowMs: 10 * 60 * 1000 });

// How many crawled/uploaded pages the signup wizard will persist at /complete.
// The crawler itself can return far more now (crawler.js CRAWLER_MAX_PAGES), so
// a thorough e-commerce crawl (e.g. GNC's ~150 pages) passes straight through.
// Configurable via WIZARD_MAX_PAGES, and clamped to the backend tenant doc cap
// (MAX_DOCUMENTS_PER_TENANT = 500): a brand-new tenant starts at zero docs, so
// keeping the wizard cap at/below 500 guarantees /complete can never breach it.
// When a crawl exceeds this, normalizePages keeps the highest-value pages
// rather than erroring (see pagePriority).
const WIZARD_DOC_CEILING = 500;
const MAX_PAGES_ON_COMPLETE = (() => {
  const v = Number(process.env.WIZARD_MAX_PAGES);
  return Math.min(Number.isInteger(v) && v > 0 ? v : 200, WIZARD_DOC_CEILING);
})();
// Upper bound on how many submitted entries we even inspect, so an abusive
// request on this unauthenticated route can't make us validate an unbounded
// array. Comfortably above any real crawl, and above the cap so prioritization
// still has a surplus to choose from.
const MAX_PAGES_TO_SCAN = 1000;
const MAX_PDF_BYTES = 10 * 1024 * 1024;

// Memory storage, not disk: the PDF is parsed and discarded within the
// request — nothing is persisted until /complete, same as a crawl. The
// buffer is capped by MAX_PDF_BYTES, and the rate limiter runs BEFORE multer
// so a blocked caller can't make the server buffer 10MB first.
const pdfUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PDF_BYTES, files: 1, fields: 0 },
  fileFilter: (_req, file, cb) => {
    // Some browsers/OSes send application/octet-stream for a .pdf; the
    // %PDF- magic-byte check in pdfToDocuments is the real gate.
    const looksPdf = file.mimetype === 'application/pdf' || /\.pdf$/i.test(file.originalname || '');
    if (looksPdf) cb(null, true);
    else cb(new PdfIngestError('Only PDF files are accepted', 400));
  }
});

async function pdfUploadMiddleware(req, res, next) {
  if (await isPdfRateLimited(req.ip)) {
    return res.status(429).json({ error: 'Too many uploads from this address. Please wait a few minutes and try again.' });
  }
  pdfUpload.single('file')(req, res, (err) => {
    if (!err) return next();
    if (err instanceof PdfIngestError) return res.status(err.statusCode).json({ error: err.message });
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ error: `That PDF is larger than ${MAX_PDF_BYTES / (1024 * 1024)}MB` });
      }
      return res.status(400).json({ error: 'Upload exactly one PDF in a field named "file"' });
    }
    next(err);
  });
}
const MAX_TITLE_LEN = 200;
const MAX_CONTENT_LEN = 20000; // per page — a hard ceiling regardless of what the client claims it sent

const MAX_SOURCE_URL_LEN = 2048;
const MAX_SOURCE_FILE_LEN = 255;
const MIN_PASSWORD_LEN = 10;

function makeSlug(name) {
  const base = String(name).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  // A random suffix, not just the company name, because this endpoint has
  // no auth to fall back on for a friendly "slug taken, try another" retry
  // loop — collisions must not be a public-facing self-serve dead end.
  return `${base || 'company'}-${crypto.randomBytes(3).toString('hex')}`;
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || ''));
}

// Which unique index a Prisma P2002 violated, normalized to field-ish strings.
// Postgres/Prisma may report either an array of field names (e.g. ['slug']) or a
// constraint name (e.g. 'Tenant_slug_key') — both are matched by the /slug/i and
// /email/i tests at the /complete catch. Empty when Prisma gave us nothing to go on.
function violatedTargets(e) {
  const t = e?.meta?.target;
  if (Array.isArray(t)) return t.map(String);
  if (typeof t === 'string') return [t];
  return [];
}

// Priority of a reviewed page when the wizard sends more than the cap. Genuine
// content directories (/products/, /collections/, /pages/, /blogs/) rank
// highest, then pages whose URL/title reads like real content, then everything
// else — so a large crawl keeps its valuable pages and sheds redundant index
// pages instead of blocking the signup. Pure + deterministic, so
// /preflight-audit and /complete select the identical subset (their content
// hashes must match).
const CONTENT_KEYWORDS = /(about|faq|pricing|plans?|support|help|contact|service|features?|products?|collections?|courses?|catalog|specs?|shipping|returns?|warranty|policy)/i;
function pagePriority(page) {
  if (page.sourceUrl) {
    try { if (isFocusPath(new URL(page.sourceUrl))) return 2; } catch { /* not a URL — fall through */ }
  }
  return CONTENT_KEYWORDS.test(`${page.sourceUrl || ''} ${page.title}`) ? 1 : 0;
}

/**
 * The submitted pages, validated and intelligently capped exactly as they'd be
 * saved — shared by /preflight-audit and /complete, so an audit's content hash
 * matches the pages /complete then creates. When more than MAX_PAGES_ON_COMPLETE
 * valid pages are submitted, the highest-value ones are kept (pagePriority)
 * rather than returning an error; `discovered` reports the pre-cap count so the
 * caller can tell the user "trained on N of M".
 * @returns {{ ok: true, pages: object[], discovered: number } | { ok: false, error: string }}
 */
function normalizePages(rawPages) {
  const valid = [];
  for (const p of (Array.isArray(rawPages) ? rawPages : []).slice(0, MAX_PAGES_TO_SCAN)) {
    // Omitted category -> CORE_OVERVIEW and omitted botScope -> AUTO (older
    // clients); an unknown value is rejected rather than silently re-filed.
    const category = parseCategory(p?.category);
    if (!category.ok) return { ok: false, error: category.error };
    const botScope = parseBotScope(p?.botScope);
    if (!botScope.ok) return { ok: false, error: botScope.error };
    // Only a web page counts as a source: hostOf alone also accepts
    // "javascript://host/%0A…", which the dashboards render as a clickable
    // "Page" / "Open page" link — including in the KGT staff console.
    const sourceUrl = typeof p?.sourceUrl === 'string' && /^https?:\/\//i.test(p.sourceUrl.trim()) && hostOf(p.sourceUrl.trim())
      ? p.sourceUrl.trim().slice(0, MAX_SOURCE_URL_LEN) : null;
    const sourceFile = !sourceUrl && typeof p?.sourceFile === 'string' && p.sourceFile.trim() ? p.sourceFile.trim().slice(0, MAX_SOURCE_FILE_LEN) : null;
    // The PDF's page total from /analyze-file or /analyze-pdf, sent back by the
    // wizard. Display only; kept only for a .pdf file and a sane whole number
    // (same bounds as the column's CHECK), otherwise dropped rather than refused.
    const pageCount = Number(p?.pageCount);
    const sourcePageCount = sourceFile && /\.pdf$/i.test(sourceFile) && Number.isInteger(pageCount) && pageCount >= 1 && pageCount <= 10000
      ? pageCount : null;
    const page = {
      title: String(p?.title || '').trim().slice(0, MAX_TITLE_LEN),
      content: String(p?.content || '').trim().slice(0, MAX_CONTENT_LEN),
      category: category.value,
      botScope: botScope.value,
      sourceUrl,
      // Where it came from (services/shared/docSource.js): a crawled page, an
      // uploaded file's section, or an entry typed in the wizard.
      origin: sourceUrl ? 'website' : sourceFile ? 'file' : 'written',
      sourceFile,
      sourcePageCount,
      addedVia: 'signup'
    };
    if (page.title && page.content) valid.push(page);
  }

  const discovered = valid.length;
  // Under the cap: keep every page, in submitted order. Over the cap:
  // prioritize high-value pages, keep the top MAX_PAGES_ON_COMPLETE, then
  // restore their original order so the saved set still reads naturally.
  let pages = valid;
  if (discovered > MAX_PAGES_ON_COMPLETE) {
    pages = valid
      .map((p, i) => ({ p, i, score: pagePriority(p) }))
      .sort((a, b) => b.score - a.score || a.i - b.i)
      .slice(0, MAX_PAGES_ON_COMPLETE)
      .sort((a, b) => a.i - b.i)
      .map((x) => x.p);
  }
  return { ok: true, pages, discovered };
}

// A crawl-only knowledge set — every page came from the website scan, nothing was
// uploaded — trains the Sales Bot well (products, pricing, pitch) but starves the
// Support Bot (manuals, FAQs, hours, returns), which drags a "both" readiness down
// to the Support Bot's low floor. When the caller did NOT explicitly choose a
// preference, default such signups to the Sales Bot so onboarding reflects the
// product catalog; Support stays a one-click toggle in the dashboard afterwards.
// An explicit choice (including "both") is always respected.
// @param {*} rawValue req.body.botPreference as sent; @param {string} parsedValue its validated value;
// @param {Array<{sourceUrl?: string|null}>} pages the normalized pages.
function inferBotPreference(rawValue, parsedValue, pages) {
  const explicit = rawValue !== undefined && rawValue !== null && String(rawValue).trim() !== '';
  if (!explicit && pages.length > 0 && pages.every((p) => p.sourceUrl)) return 'sales';
  return parsedValue;
}

// Pre-flight readiness audit of the pages in the wizard, before anything is
// created (services/botAuditor.js). One LLM call per request on an
// unauthenticated route, so it's rate-limited per IP; the report is kept
// briefly by content hash so /complete can store it without auditing again.
router.post('/preflight-audit', async (req, res) => {
  if (await isAuditRateLimited(req.ip)) {
    return res.status(429).json({ error: 'Too many readiness checks from this address. Please wait a few minutes and try again.' });
  }
  const normalized = normalizePages(req.body?.pages);
  if (!normalized.ok) return res.status(400).json({ error: normalized.error });
  if (!normalized.pages.length) return res.status(400).json({ error: 'Add at least one website page or document to audit' });

  const company = {
    name: String(req.body?.companyName || '').trim().slice(0, 120) || 'this company',
    industryLabel: String(req.body?.industryLabel || '').trim().slice(0, 120) || 'business',
    // Soft input on this unauthenticated route: an unknown value simply yields no
    // category steering (parseBusinessCategory → null), never a 400.
    businessCategory: parseBusinessCategory(req.body?.businessCategory).value || null
  };
  // botPreference: which bots will be deployed (the wizard's "Choose your AI workforce" step).
  const botPreference = parseBotPreference(req.body?.botPreference);
  if (!botPreference.ok) return res.status(400).json({ error: botPreference.error });
  // Pure crawl with no explicit choice → audit as the Sales Bot (see inferBotPreference).
  const effectiveBotPreference = inferBotPreference(req.body?.botPreference, botPreference.value, normalized.pages);
  const report = await auditKnowledge({ company, documents: normalized.pages, botPreference: effectiveBotPreference });
  await rememberWizardAudit(report);
  res.json(report);
});

router.post('/analyze', async (req, res) => {
  if (await isAnalyzeRateLimited(req.ip)) {
    return res.status(429).json({ error: 'Too many analysis requests from this address. Please wait a few minutes and try again.' });
  }

  const url = String(req.body?.url || '').trim();
  if (!url) return res.status(400).json({ error: 'url is required' });
  // Enforced here, not just by the wizard's checkbox: no crawl without it.
  // It's recorded permanently (TenantConsent) at /complete, once a tenant exists.
  if (req.body?.authorized !== true) {
    return res.status(400).json({ error: 'You must confirm you are authorized to let us crawl this domain' });
  }

  try {
    // Static-only on purpose: no browserFallback on this unauthenticated
    // route (see crawlerBrowser.js). A JS-only site's 422 here leads the
    // visitor to the PDF upload instead.
    const result = await crawlSite(url);
    res.json({
      baseHost: result.baseHost,
      crawled: result.crawled,
      skipped: result.skipped,
      // Logo + colours from the homepage (Theme Studio). The wizard sends it
      // back to /complete, which re-validates it; null when nothing was readable.
      branding: result.brand ? sanitizeBrand(result.brand) : null,
      // category is a suggestion for which wizard tab the page starts in;
      // the visitor can move it, and /complete saves whatever they chose.
      pages: result.pages.map((p) => ({
        title: p.title,
        content: p.markdown,
        url: p.url,
        category: suggestCategory({ title: p.title, url: p.url, markdown: p.markdown, source: 'crawl' })
      }))
    });
  } catch (e) {
    if (e instanceof CrawlerError) return res.status(e.statusCode).json({ error: e.message });
    throw e; // an unexpected failure — let the global error handler log and 500 it
  }
});

// Same response shape as /analyze (pages[].title/content/url), so the
// wizard merges uploaded-PDF pages into the same review list as crawled
// ones. url is null — a PDF has no page to link back to.
router.post('/analyze-pdf', pdfUploadMiddleware, async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Attach a PDF in a field named "file"' });

  try {
    const result = await pdfToDocuments(req.file.buffer, req.file.originalname);
    res.json({
      title: result.title,
      pdfPageCount: result.pdfPageCount,
      truncated: result.truncated,
      pages: result.pages.map((p) => ({
        title: p.title,
        content: p.markdown,
        url: null,
        // Same as /analyze-file, so a page sent back on /complete is saved as
        // a file with its PDF's page total.
        sourceFile: req.file.originalname,
        pageCount: result.pdfPageCount || null,
        category: suggestCategory({ title: p.title, markdown: p.markdown, source: 'pdf' })
      }))
    });
  } catch (e) {
    if (e instanceof PdfIngestError) return res.status(e.statusCode).json({ error: e.message });
    throw e;
  }
});

// Any supported file — PDF, Word (.docx), .txt, .md, or a .zip of them —
// parsed and returned as pages, like /analyze-pdf; nothing is saved.
// files[] says what happened to each file (inside a zip, some may be skipped).
const fileUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 0 } });

async function fileUploadMiddleware(req, res, next) {
  if (await isPdfRateLimited(req.ip)) {
    return res.status(429).json({ error: 'Too many uploads from this address. Please wait a few minutes and try again.' });
  }
  fileUpload.single('file')(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: `Uploads are limited to ${MAX_UPLOAD_BYTES / (1024 * 1024)}MB` });
      return res.status(400).json({ error: 'Upload exactly one file in a field named "file"' });
    }
    next(err);
  });
}

router.post('/analyze-file', fileUploadMiddleware, async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Attach a file in a field named "file"' });
  try {
    const { pages, files } = await ingestUpload(req.file.buffer, req.file.originalname);
    res.json({
      files,
      pages: pages.map((p) => ({
        title: p.title,
        content: p.markdown,
        url: null,
        sourceFile: p.sourceFile,
        pageCount: p.sourcePageCount, // PDFs only (null otherwise); send it back with the page on /complete
        category: suggestCategory({ title: p.title, markdown: p.markdown, source: 'pdf' })
      }))
    });
  } catch (e) {
    if (e instanceof FileIngestError || e instanceof PdfIngestError) return res.status(e.statusCode).json({ error: e.message });
    throw e;
  }
});

router.post('/complete', async (req, res) => {
  // Every refusal is logged with its reason: a signup that silently never
  // completes otherwise looks, later, like a login bug ("Invalid email or password").
  const refuse = (status, body) => {
    logger.warn(`[register] signup refused (${status}) for ${maskAddress(String(req.body?.email || '').trim().toLowerCase())}: ${body.code || body.error}`);
    return res.status(status).json(body);
  };
  if (await isCompleteRateLimited(req.ip)) {
    return refuse(429, {
      error: 'Too many signup attempts from this address. Please try again later, or reach out to us directly.'
    });
  }

  const companyName = String(req.body?.companyName || '').trim().slice(0, 120);
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const contactName = String(req.body?.contactName || '').trim().slice(0, 120) || null;
  const industryLabel = String(req.body?.industryLabel || '').trim().slice(0, 120);
  const rawPages = Array.isArray(req.body?.pages) ? req.body.pages : [];
  const botPreference = parseBotPreference(req.body?.botPreference); // support | sales | both (default)
  if (!botPreference.ok) return refuse(400, { error: botPreference.error });
  const businessCategory = parseBusinessCategory(req.body?.businessCategory); // ecommerce | saas | ... | null
  if (!businessCategory.ok) return refuse(400, { error: businessCategory.error });
  const ignoredRequirements = parseIgnoredRequirements(req.body?.ignoredRequirements);

  if (!companyName) return refuse(400, { error: 'companyName is required' });
  if (!isValidEmail(email)) return refuse(400, { error: 'A valid business email is required' });
  if (password.length < MIN_PASSWORD_LEN) {
    return refuse(400, { error: `Choose a password of at least ${MIN_PASSWORD_LEN} characters` });
  }
  if (!industryLabel) return refuse(400, { error: 'industryLabel is required' });
  if (!rawPages.length) return refuse(400, { error: 'Add at least one website page or document to train on' });
  if (await prisma.tenantUser.findUnique({ where: { email }, select: { id: true } })) {
    return refuse(409, { error: ACCOUNT_EXISTS });
  }

  const normalized = normalizePages(rawPages);
  if (!normalized.ok) return refuse(400, { error: normalized.error });
  const { pages } = normalized;
  if (!pages.length) return refuse(400, { error: 'None of the submitted pages had both a title and content' });

  // A pure website crawl with no explicit choice is provisioned as a Sales Bot
  // (see inferBotPreference), so the tenant launches on its strong catalog score
  // rather than the Support Bot's empty one. Matches what /preflight-audit scored,
  // so the reviewed wizard report is reused below rather than re-run.
  const effectiveBotPreference = inferBotPreference(req.body?.botPreference, botPreference.value, pages);

  // Crawled content (pages carrying a sourceUrl) can only be saved alongside
  // the crawl authorization, which is recorded as a TenantConsent row.
  const consent = req.body?.websiteConsent;
  const consentHost = consent?.authorized === true ? hostOf(String(consent.url || '')) : null;
  if (pages.some((p) => p.sourceUrl) && !consentHost) {
    return refuse(400, { error: 'Crawled pages require websiteConsent: { authorized: true, url }' });
  }

  // Tenant, its first API key, documents, crawl consent and the client's
  // login are created together or not at all.
  //
  // makeSlug appends a random suffix, so a slug clash is our own rare collision,
  // NOT a duplicate account — regenerate it and retry a few times rather than
  // mislabeling it "an account already exists". An email/signupEmail unique
  // violation IS a duplicate account and maps to ACCOUNT_EXISTS. P2002.meta.target
  // tells the two apart (violatedTargets); the slug is re-rolled on each attempt
  // because makeSlug runs fresh inside the transaction below.
  const MAX_SLUG_RETRIES = 3;
  let created;
  for (let attempt = 0; attempt <= MAX_SLUG_RETRIES && !created; attempt++) {
    try {
      created = await prisma.$transaction(async (tx) => {
        // The email must have been verified by OTP (POST /api/v1/public/auth/verify-otp).
        // Claimed here, inside the transaction: consumed only if the account is
        // created, and one verification creates one account.
        if (!(await claimVerification(tx, email, req.body?.emailVerificationToken))) throw new UnverifiedEmail();
        const tenant = await tx.tenant.create({
          data: { name: companyName, slug: makeSlug(companyName), industryLabel, signupEmail: email, botPreference: effectiveBotPreference, businessCategory: businessCategory.value }
        });
        const { key } = await issueApiKey(tx, tenant.id, 'Website widget');
        // authorName: the person signing up added every page in the wizard.
        await tx.tenantDocument.createMany({ data: pages.map((p) => ({ tenantId: tenant.id, ...p, authorName: (contactName || email).slice(0, 120) })) });
        if (consentHost) {
          await tx.tenantConsent.create({
            data: { tenantId: tenant.id, ...crawlConsentRecord({ url: String(consent.url), email, req }) }
          });
        }
        const user = await tx.tenantUser.create({
          data: { tenantId: tenant.id, email, name: contactName, passwordHash: hashPassword(password), lastLoginAt: new Date() }
        });
        return { tenant, apiKey: key, user };
      });
    } catch (e) {
      if (e instanceof UnverifiedEmail) {
        return refuse(403, { error: 'Verify your email address first — request a code and enter it in the wizard.', code: 'EMAIL_NOT_VERIFIED' });
      }
      if (e.code === 'P2002') {
        const targets = violatedTargets(e);
        const slugOnly = targets.length > 0 && targets.every((t) => /slug/i.test(t));
        // Our random slug clashed: re-roll and retry (astronomically unlikely to loop).
        if (slugOnly && attempt < MAX_SLUG_RETRIES) continue;
        if (slugOnly) {
          return refuse(503, { error: 'Could not allocate a unique workspace address. Please try again.' });
        }
        // An email/signupEmail duplicate (or a same-email race) — or an unknown
        // unique index, which we conservatively treat as an existing account.
        return refuse(409, { error: ACCOUNT_EXISTS });
      }
      throw e;
    }
  }
  logger.info(`[register] account created for ${maskAddress(email)} (tenant ${created.tenant.slug})`);
  // Brand kit + the three widget designs (Theme Studio). `branding` is what
  // /analyze returned, sent back by the wizard — untrusted like everything in
  // this body, so saveBrandKit re-validates every field. With real brand
  // colours the first design goes live at once; without, the widget keeps its
  // classic look until one is applied. Best-effort: never blocks a signup.
  const brand = req.body?.branding && typeof req.body.branding === 'object' ? req.body.branding : null;
  await saveBrandKit(created.tenant, {
    brand,
    source: brand ? 'website' : 'fallback',
    sourceUrl: consentHost ? `https://${consentHost}` : null,
    autoSelect: true
  }).catch((err) => logger.warn(`[register] tenant ${created.tenant.id}: could not save the brand kit: ${err.message}`));
  // No invalidateTenantKnowledge call needed — this tenant's knowledge
  // cache has never been populated, so there's nothing stale to clear.
  // Warm the knowledge cache, which also kicks off the background build of the
  // semantic index (DocumentChunk rows + embeddings) for the pages just created,
  // off the response path — so a slow/unreachable embedding provider never
  // delays or fails signup (hybridRetriever falls back to lexical until it lands).
  require('../domains/tenantProfile')
    .loadTenantKnowledge(created.tenant.id)
    .catch((err) => logger.warn(`[register] tenant ${created.tenant.id}: initial knowledge warm failed: ${err.message}`));
  // Starter questions are written in the background, usually before the
  // new client reaches the Test Bots page.
  scheduleFaqGeneration(created.tenant.id);
  // The readiness report the visitor reviewed in the wizard, if it was for
  // exactly these pages; otherwise (skipped, edited after, or a restart in
  // between) a fresh audit runs in the background.
  const reviewedRaw = await takeWizardAudit(contentHash(pages, effectiveBotPreference));
  // Apply the visitor's dismissals so the saved report (and the dashboard) opens
  // with the boosted scores; recompute is pure, so no second audit is paid for.
  const reviewed = reviewedRaw && ignoredRequirements.length ? recomputeReadiness(reviewedRaw, ignoredRequirements) : reviewedRaw;
  let readiness = null;
  if (reviewed) {
    readiness = { score: reviewed.readinessScore, level: reviewed.readinessLevel };
    await saveTenantReadiness(created.tenant.id, reviewed).catch((err) => {
      logger.warn(`[register] tenant ${created.tenant.id}: could not save the readiness report: ${err.message}`);
      scheduleTenantAudit(created.tenant.id);
    });
  } else {
    scheduleTenantAudit(created.tenant.id);
  }

  res.status(201).json({
    tenantId: created.tenant.id,
    slug: created.tenant.slug,
    name: created.tenant.name,
    apiKey: created.apiKey, // shown once, on the dashboard's welcome banner
    documentsCreated: pages.length,
    // How many valid pages the visitor submitted vs. how many we trained on.
    // Equal unless the crawl exceeded MAX_PAGES_ON_COMPLETE, in which case the
    // highest-value pages were kept — the wizard surfaces "trained on N of M".
    pagesDiscovered: normalized.discovered,
    pagesTrained: pages.length,
    readiness, // { score, level } when the reviewed audit was kept; null while a fresh one runs
    botPreference: botPreference.value,
    // Signed straight in: the wizard lands the new client on /testorb (Orb console).
    token: signClientToken(created.user)
  });
});

// Exposed for unit tests only — attaching to the router object does not change
// the Express mount (app.use still receives the router).
router.normalizePages = normalizePages;
router.inferBotPreference = inferBotPreference;
router.violatedTargets = violatedTargets;
router.MAX_PAGES_ON_COMPLETE = MAX_PAGES_ON_COMPLETE;

module.exports = router;
