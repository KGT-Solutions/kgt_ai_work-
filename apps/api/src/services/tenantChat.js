const prisma = require('../lib/prisma');
const { logger } = require('../lib/logger');
const { getEngineAnswer } = require('../engine/chatEngine');
const { decideFormOffer } = require('../engine/formGate');
const { hasBuyingIntent } = require('../engine/salesIntent');
const { resolveLanguage } = require('../engine/language');
const { matchCatalogProducts } = require('./catalogIngest');
const { productIntent, isProductFollowUp } = require('./shared/productMatch');
const { store, keys } = require('../lib/sharedStore');
const { createTenantSupportProfile, createTenantSalesProfile } = require('../domains/tenantProfile');
const { countAiCalls } = require('../engine/aiCallScope');
const { pickFollowUps } = require('./followUps');
const { trackLeadActivity } = require('./leads');
const { recordTurn } = require('./chatSessions');
const { buildConnectForm } = require('./connectForm');
const { notifyIfNeedsAttention } = require('./teamAlerts');
const { randomUUID } = require('crypto');
const {
  runImageGuardrailPipeline, isImagePipelineEnabled, parseImageDataUrl,
  guardrailFallbackMessage, securityRefusalMessage
} = require('./shared/imageGuardrailPipeline');
const { looksLikeSpam, isSpamCheckpoint } = require('./shared/spamCheck');
const { persistChatImage, sessionImageCount, MAX_IMAGES_PER_SESSION } = require('./shared/chatImage');
const { instructionDirectiveFor } = require('./tenantInstructions');
const { escalationContextFor } = require('./escalation');
const { featureAccess } = require('./featureAccess');
const { getGuardrails } = require('./guardrails');
const { catalogSource } = require('./shared/docSource');
const { isBotDeployed, defaultBotFor, noteUndeployedBot, UNAVAILABLE_MESSAGE } = require('./botAccess');

// One chat turn for one tenant. Shared by every way a tenant's bots are
// reached — the embed widget (API key), the client dashboard (client JWT)
// and the staff console (operator JWT) — so all three get the same
// validation, rate limit, session scoping and engine. The caller has
// already authenticated and resolved `tenant`; everything below is scoped
// by tenant.id and never reads another tenant's rows.

const BOT_PROFILE_FACTORIES = { support: createTenantSupportProfile, sales: createTenantSalesProfile };
const MAX_QUERY_LEN = 1000;

// How long a session's last matched product cards stay available to carry
// forward onto a follow-up turn ("link as well", "show their images"). Long
// enough to cover a natural back-and-forth, short enough that a much later,
// unrelated question doesn't resurrect stale cards.
const PRODUCT_CONTEXT_TTL_MS = 30 * 60 * 1000;
// How long the form gate's per-session memory lives (engine/formGate.js): the
// running count of on-topic misses and the "already auto-offered" flag. Long
// enough to span one conversation, short enough to forget an abandoned one.
const FORM_GATE_TTL_MS = 6 * 60 * 60 * 1000;

// The per-company chat cap. Per company, not per visitor: it bounds each
// company's AI bill however many visitors its widget has (per-visitor limits
// are in routes/tenantChat.routes.js).
//
// It counts only turns that actually called the AI. A cached answer, a
// greeting or small talk costs nothing, so it never uses up the allowance:
// the cap exists for the bill, and counting free turns only locked busy sites
// out sooner (the load test showed every visitor on a busy site getting "Too
// many chat requests" at ~30 messages a minute, most of them free).
//
// How many: Tenant.chatRateLimitMax when KGT staff have set one for this
// company (PATCH /api/v1/tenants/:id), otherwise TENANT_CHAT_RATE_LIMIT_MAX
// (300), per TENANT_CHAT_RATE_LIMIT_WINDOW_MIN (10). The dashboard's own test
// chat draws from the same allowance.
//
// The check happens before the turn and the count after it, so a handful of
// turns arriving at the same instant can go a few over: it is a cost guard,
// not an exact quota.
const DEFAULT_CHAT_CAP = 300;
// The most staff can set for one company: a typo of an extra zero or two
// should not quietly remove the cost guard.
const MAX_CHAT_CAP = 100000;
function chatCapFor(tenant) {
  const own = Number(tenant?.chatRateLimitMax);
  if (Number.isInteger(own) && own > 0) return { max: own, isDefault: false, windowMinutes: chatCapWindowMinutes() };
  const env = Number(process.env.TENANT_CHAT_RATE_LIMIT_MAX);
  return { max: Number.isFinite(env) && env > 0 ? env : DEFAULT_CHAT_CAP, isDefault: true, windowMinutes: chatCapWindowMinutes() };
}
function chatCapWindowMinutes() {
  const n = Number(process.env.TENANT_CHAT_RATE_LIMIT_WINDOW_MIN);
  return Number.isFinite(n) && n > 0 ? n : 10;
}
const chatCapKey = (tenantId) => keys.rateLimit('tenant-chat', tenantId);

async function overChatCap(tenant) {
  const cap = chatCapFor(tenant);
  const used = await store().countWindow(chatCapKey(tenant.id), cap.windowMinutes * 60 * 1000);
  return used >= cap.max;
}

async function countAiTurn(tenant) {
  await store().incrWindow(chatCapKey(tenant.id), chatCapFor(tenant).windowMinutes * 60 * 1000);
}

const BOT_TYPES = Object.keys(BOT_PROFILE_FACTORIES);

/**
 * Which bot a request is for. Accepts botType, or bot (the widget's
 * data-bot attribute name), case-insensitively; omitted means the company's
 * only deployed bot, or support when it runs both (services/botAccess.js).
 * An unrecognised value is an error rather than a silent fallback, so a
 * pricing page with a typo in its snippet doesn't quietly get the support persona.
 * @param {object} body
 * @param {object} [tenant] its botPreference picks the default bot
 * @returns {{ ok: true, value: string } | { ok: false, error: string }}
 */
function parseBotType(body, tenant = null) {
  const raw = body?.botType ?? body?.bot;
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: defaultBotFor(tenant) };
  const value = String(raw).trim().toLowerCase();
  return BOT_TYPES.includes(value)
    ? { ok: true, value }
    : { ok: false, error: `botType must be one of: ${BOT_TYPES.join(', ')}` };
}

class ChatRequestError extends Error {
  /** @param {object} [extra] fields added to the JSON error body (e.g. { botUnavailable: true }) */
  constructor(message, statusCode, extra = null) {
    super(message);
    this.statusCode = statusCode;
    this.extra = extra;
  }
}

/**
 * A live visitor may only reach a bot the company deploys (services/botAccess.js).
 * The dashboard sandbox is exempt — it writes nothing and only offers deployed bots.
 * @throws {ChatRequestError} 403 { botUnavailable: true }
 */
function assertBotDeployed({ tenant, botType, sandbox, route }) {
  if (sandbox || isBotDeployed(tenant, botType)) return;
  noteUndeployedBot(tenant, botType, route);
  throw new ChatRequestError(UNAVAILABLE_MESSAGE, 403, { botUnavailable: true });
}

/**
 * @param {{ tenant: object, body: object, sandbox?: boolean, imageDeps?: object }} args
 *   body: { query, image?, botType? (or bot), sessionId?, externalUserId?, language? }
 *   query and image are each optional on their own but one is required: the
 *   widget allows sending a photo with no text. image is a base64 data URL
 *   (png/jpeg/webp/gif) and is screened by the guardrail pipeline before any
 *   retrieval or generation.
 *   sandbox: the dashboard's test chat (client or staff), not a website visitor
 *   imageDeps: test-only injection for the guardrail's vision call; production never passes it
 * @returns {Promise<object>} the bot's result (without its confidence score) plus followUps
 *   (0-3 suggested next questions), sessionId and the botType that answered
 * @throws {ChatRequestError} for invalid input (400) or rate limiting (429)
 *
 * The turn counts toward the company's chat cap only if it called the AI (see
 * chatCapFor above), including a turn that failed after doing so.
 */
async function runTenantChat(args) {
  try {
    const { value, aiCalls } = await countAiCalls(() => runTenantChatTurn(args));
    if (aiCalls > 0) await countAiTurn(args.tenant);
    return value;
  } catch (err) {
    if (err?.aiCalls > 0) await countAiTurn(args.tenant).catch(() => {});
    throw err;
  }
}

async function runTenantChatTurn({ tenant, body, sandbox = false, imageDeps = undefined, guardrails = null }) {
  const query = String(body?.query || '').trim();
  // A photo on its own is a valid message — the widget says so ("either text
  // or an image is required") and sends one with no query — so a turn is
  // valid when it carries either. The image is a base64 data URL; its shape
  // and size are checked here so a malformed one is a 400 rather than a
  // polite "I can't read that" the caller can't act on.
  let image = typeof body?.image === 'string' && body.image.trim() ? body.image.trim() : null;
  if (!query && !image) throw new ChatRequestError('query or image is required', 400);
  if (query.length > MAX_QUERY_LEN) throw new ChatRequestError(`query must be ${MAX_QUERY_LEN} characters or fewer`, 400);
  if (image) {
    const shape = parseImageDataUrl(image);
    if (!shape.ok) throw new ChatRequestError(shape.error, 400);
  }

  // Same tenant, same knowledge base, different persona/gating per bot —
  // see domains/tenantProfile.js. Defaults to support.
  const bot = parseBotType(body, tenant);
  if (!bot.ok) throw new ChatRequestError(bot.error, 400);
  const botType = bot.value;
  assertBotDeployed({ tenant, botType, sandbox, route: body?.source === 'voice' ? 'voice-chat' : 'chat' });

  // How the turn was sent — 'voice' for a Speech-to-Speech turn
  // (services/voiceChat.js), 'text' otherwise. Written onto both persisted rows
  // so Chat Logs and the CSV can tag voice turns (Feature 4). Only 'voice' is
  // honoured; anything else is 'text'.
  const source = body?.source === 'voice' ? 'voice' : 'text';

  // Which language the bot must answer in. The UI's top-level selector
  // (body.language) is authoritative: on Hindi the reply is Hindi even for an
  // English question, and vice versa. Only a caller that sends no selector
  // falls back to detecting the message's own language (engine/language.js).
  // Echoed back in the response so the UI knows which language this turn used.
  const language = resolveLanguage(body?.language, query);

  if (await overChatCap(tenant)) {
    throw new ChatRequestError('Too many chat requests. Please wait a few minutes and try again.', 429);
  }

  // A sessionId from another tenant simply isn't found, and a new session starts.
  const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : null;
  // The dashboard's test chat (sandbox) must leave no trace: it never creates a
  // chat_sessions row and never writes chat_messages, so an owner trying their
  // own bots can't inflate analytics, pollute real transcripts, or raise live
  // tickets (the ticket guard is in engine/ticketing.js, keyed on ctx.sandbox).
  // The full engine still runs for a faithful test — only the writes are
  // skipped. A synthetic, unpersisted session id keeps the product-context
  // carryover (a TTL cache, not the DB) consistent within a single test.
  let session;
  if (sandbox) {
    session = { id: sessionId || `sandbox-${randomUUID()}` };
  } else {
    session = sessionId
      ? await prisma.chatSession.findFirst({ where: { id: sessionId, tenantId: tenant.id } })
      : null;
    // One conversation = one bot, so the sales and support counts stay exact
    // (services/conversationStats.js). A sessionId that belongs to the OTHER
    // bot (an API caller reusing one id for both) starts a fresh conversation
    // for this bot instead of being folded into the first bot's count. The
    // widget already keeps a separate sessionId per bot. A legacy row with no
    // botType is adopted by the first bot that answers it (recordTurn).
    if (session && session.botType && session.botType !== botType) session = null;
    if (!session) {
      const externalUserId = typeof body?.externalUserId === 'string' ? body.externalUserId.slice(0, 200) : null;
      // Tagged with its bot from the start, so it is never counted as "other".
      session = await prisma.chatSession.create({ data: { tenantId: tenant.id, externalUserId, botType } });
    }
  }

  // A paused conversation (spam auto-pause below, or a human from Chat Logs)
  // gets no bot reply: the visitor's message is still recorded so staff can see
  // what kept coming, but the engine never runs. Sandbox chats are never paused.
  if (!sandbox && session.pausedAt) {
    return pausedTurn({ session, botType, language, userContent: query || '(image attached)', source });
  }

  // What the transcript records for this turn: the visitor's own words, or a
  // marker when they sent only a photo. Never the text a model read out of the
  // image — the transcript is what the visitor said.
  const userContent = query || '(image attached)';

  // ── Image guardrail (services/shared/imageGuardrailPipeline.js) ──
  // An attached photo goes through the 3-tier pipeline BEFORE any retrieval or
  // generation. That ordering is the point: an unusable or irrelevant image is
  // answered from here and never reaches the chat LLM, which is the token
  // saving the pipeline exists for, and an injection signature in the image's
  // metadata or in the text rendered inside it is a hard refusal. It runs after
  // the session exists so a refusal still returns a sessionId and is recorded,
  // and it never throws — a vision outage degrades to "treat as relevant".
  // Images can be turned off per tenant (dashboard → Guardrails). When they are,
  // an attached photo is ignored: a turn with text still answers on the text,
  // and a photo-only turn is politely declined. The widget hides its attach
  // button when disabled; this is the server-side backstop. The dashboard's own
  // test chat (sandbox) is gated the SAME way, so the owner previews exactly what
  // a visitor gets — handleChat loads the real guardrails + entitlements for it.
  // "Enabled" here means the subscription entitles image upload AND the tenant
  // hasn't switched it off (services/featureAccess.js).
  const imagesAllowed = featureAccess(tenant, guardrails).imageUpload;
  if (image && !imagesAllowed) {
    if (!query) return refuseImageTurn({ session, botType, language, userContent, answer: imagesOffMessage(language), sandbox, source });
    image = null; // fall through and answer the text alone
  }

  // Content keys of the images stored for THIS turn, written onto the user
  // message below and surfaced in Chat Logs and lead alerts.
  let storedImageKeys = [];

  let imageText = '';
  let imageProductText = '';
  if (image && isImagePipelineEnabled()) {
    // imageDeps is a test seam, like fetchImpl elsewhere: it lets a unit test
    // supply the vision classifier so nothing reaches a provider. Production
    // callers (handleChat) never pass it.
    const verdict = await runImageGuardrailPipeline({ dataUrl: image, userText: query, tenant, deps: imageDeps || {} });
    if (verdict.outcome === 'rejected') {
      // A security hit gets a deliberately generic refusal that never says what
      // was detected; everything else gets the polite "send a relevant photo".
      const answer = verdict.security ? securityRefusalMessage(language) : guardrailFallbackMessage(language);
      return refuseImageTurn({ session, botType, language, userContent, answer, sandbox, source });
    }
    imageText = String(verdict.text || '').trim();
    imageProductText = String(verdict.productText || '').trim();

    // The image cleared the guardrail: store it (EXIF stripped) so it shows in
    // Chat Logs and lead alerts. Sandbox leaves no trace; a conversation keeps
    // at most MAX_IMAGES_PER_SESSION images; best-effort, so a storage failure
    // never costs the visitor their answer.
    if (!sandbox) {
      const already = await sessionImageCount({ sessionId: session.id });
      if (already < MAX_IMAGES_PER_SESSION) {
        const key = await persistChatImage({ tenantId: tenant.id, dataUrl: image });
        if (key) storedImageKeys = [key];
      }
    }
  }

  // A photo-only turn still needs a question to retrieve and answer against.
  // The label/issue text the vision tier read IS that question here, so the bot
  // answers about what it was actually sent. With no query and nothing read
  // from the image (vision off or unavailable), there is nothing to answer, so
  // ask for a description rather than guess.
  const visionQuery = [imageProductText, imageText].filter(Boolean).join(' — ').slice(0, MAX_QUERY_LEN);
  if (!query && !visionQuery) {
    return refuseImageTurn({ session, botType, language, userContent, answer: guardrailFallbackMessage(language), sandbox, source });
  }
  const effectiveQuery = query || visionQuery;
  // The engine and retrieval see what the photo showed, clearly labelled, so an
  // answer can speak to it. The visitor's own text stays first and unmodified.
  const engineQuery = query && visionQuery ? `${query}\n\n[Attached photo shows: ${visionQuery}]` : effectiveQuery;

  // A sandbox session has no persisted messages, so there is no history to read.
  const recentTurns = sandbox ? [] : await prisma.chatMessage.findMany({
    where: { sessionId: session.id },
    orderBy: { createdAt: 'desc' },
    take: 6
  });

  // ── Spam auto-pause ──
  // At a few escalating visitor-message counts (services/shared/spamCheck.js),
  // ask the model whether this visitor is spamming/abusing the widget. A spam
  // verdict pauses the conversation and answers this turn with the paused
  // notice instead of a generated reply — so the check runs BEFORE the engine,
  // and a flagged flood costs nothing further. Fails open (never pauses on a
  // classifier error), and never runs for the dashboard's own test chat.
  // session.messageCount counts both roles (2 per recorded turn), so the number
  // of this incoming visitor message is messageCount/2 + 1.
  if (!sandbox && guardrails?.spamCheckEnabled) {
    const visitorMessageNumber = Math.floor(session.messageCount / 2) + 1;
    if (isSpamCheckpoint(visitorMessageNumber)) {
      const spam = await looksLikeSpam({
        // recentTurns is newest-first; reverse a copy to chronological, then this turn last.
        messages: [...[...recentTurns].reverse().map((m) => ({ role: m.role, content: m.content })), { role: 'user', content: userContent }]
      });
      if (spam) {
        session = await prisma.chatSession.update({
          where: { id: session.id }, data: { pausedAt: new Date(), pauseReason: 'spam' }
        });
        return pausedTurn({ session, botType, language, userContent, source });
      }
    }
  }

  // The business owner's tone/style/length preferences for this assistant
  // (Feature 11). Appended to the system prompt subordinate to the locked rules
  // (services/tenantInstructions.js + domains/tenantProfile.js); never throws,
  // so chat falls back to the stock persona on any lookup failure.
  const clientInstructions = await instructionDirectiveFor(tenant.id, botType);

  // Human Escalation (Feature 5): the tenant's trigger keywords + the reply-ETA
  // sentence for right now, precomputed in the turn's language. Drives the
  // handoff.keyword action and the ETA appended to a handoff reply
  // (domains/handoffActions.js). Never throws — chat falls back to no triggers
  // and no ETA on any lookup failure.
  const escalation = await escalationContextFor(tenant.id, { lang: language });

  const profile = BOT_PROFILE_FACTORIES[botType](tenant);
  const result = await getEngineAnswer({
    profile,
    query: engineQuery,
    ctx: {
      tenantId: tenant.id,
      sessionId: session.id, // tickets and an email left later are tied to this conversation
      sandbox, // a dashboard test chat: engine/ticketing.js skips filing real tickets
      recentTurns: recentTurns.reverse().map((m) => ({ role: m.role, content: m.content })),
      language, // pins the reply language (engine/promptBuilder.js)
      clientInstructions, // tone/style/length only — subordinate to the grounding rules
      escalation // trigger keywords + reply ETA (Feature 5)
    }
  });

  // Earlier questions in this conversation (so chips don't repeat them) and
  // this bot's FAQs, read before this turn's messages are written.
  // The form gate's per-session memory (engine/formGate.js), kept in the shared
  // store so it doesn't need a column or a per-test prisma mock: how many
  // on-topic misses this conversation has already had, and whether the bot has
  // already offered the connect form on its own. Best-effort — a store hiccup
  // just means the gate treats the turn as the first (fails toward conversing,
  // not toward nagging).
  const gateKeys = sandbox ? null : {
    misses: keys.connectFormMisses(tenant.id, session.id),
    offered: keys.connectFormOffered(tenant.id, session.id)
  };
  const [askedRows, faqRow, priorGapMisses, alreadyOffered] = await Promise.all([
    // No persisted messages in a sandbox session — skip the (always empty) read.
    sandbox ? Promise.resolve([]) : prisma.chatMessage.findMany({
      where: { sessionId: session.id, role: 'user' }, orderBy: { createdAt: 'desc' }, take: 50, select: { content: true }
    }),
    prisma.tenantFaq.findUnique({
      where: { tenantId: tenant.id },
      select: { supportFaqs: true, salesFaqs: true, supportFaqsHi: true, salesFaqsHi: true }
    }),
    sandbox ? Promise.resolve(0) : store().get(gateKeys.misses).then((v) => Number(v) || 0).catch(() => 0),
    sandbox ? Promise.resolve(false) : store().get(gateKeys.offered).then((v) => !!v).catch(() => false)
  ]);

  // The confidence score is stored here (and on tickets) for staff and
  // tenant review, never sent to the chat client; neither is the answered flag.
  // offTopic only steers the team alert below. missReason (why a reply missed:
  // no_answer / outage / budget) is stored on the ChatMessage for Improvements.
  // sources (which documents the answer used) are the tenant's review data too:
  // stored on the ChatMessage, and returned only to the dashboard's test chat.
  // missingInfo (what a partial answer couldn't cover) is review data too.
  const { confidence, answered, offTopic, missReason, missingInfo, sources: answerFrom, ...reply } = result;

  // Catalog-aware scope correction + product cards. A tenant's own product and
  // brand queries ("list products", "do you have Pranaa?") must be answered
  // from the catalog, never dismissed as off-topic. We match the catalog
  // directly from the database (not via retrieval), so a product is found even
  // when the generic engine missed it. If we found items but the engine did
  // NOT answer (off-topic redirect or low-confidence fallback — not a human
  // handoff), replace that rejection with a short catalog lead-in; the cards
  // carry the detail. Done before the message is stored so the transcript
  // matches what the visitor saw.
  // One product-intent read for the turn, English or Hindi (shared/productMatch.js):
  // 'listing' tops the cards up from the catalog; 'named' or 'listing' keeps
  // cards under a gap/partial answer (below).
  const intent = productIntent(effectiveQuery);
  const wantsCatalog = intent === 'listing';
  const productKey = keys.productContext(tenant.id, session.id);
  let products = [];
  if (!reply.handoff && !reply.awaitingContact) {
    try {
      const matchText = [effectiveQuery, reply.answer, imageProductText].filter(Boolean).join('\n');
      products = await matchCatalogProducts(tenant.id, matchText, { listIntent: wantsCatalog });
    } catch (err) {
      logger.warn(`[tenantChat] product match failed for tenant ${tenant.id}: ${err.message}`);
    }
    // Multi-turn carryover: the visitor named no product this turn, but the
    // message refers back to ones we just showed ("link as well", "show
    // images of those"). Reattach the previous turn's cards so the follow-up
    // renders links/images instead of being rejected as off-topic.
    if (!products.length && isProductFollowUp(effectiveQuery)) {
      try {
        const prev = await store().get(productKey);
        if (Array.isArray(prev) && prev.length) products = prev;
      } catch (err) {
        logger.warn(`[tenantChat] product context read failed for tenant ${tenant.id}: ${err.message}`);
      }
    }
  }
  // A real knowledge gap is NOT corrected into a sales pitch: the model read the
  // documents and found no answer to an on-topic question ("is your whey safe
  // in pregnancy?", "are you halal certified?"). Product cards don't answer
  // that, and swapping the "can our team follow up?" reply for "here are some
  // great options" also erased the gap from Improvements. The correction stays
  // for what it was built for: an off-topic/low-score dismissal of a product
  // query, or a visitor asking to see or buy products.
  const knowledgeGap = missReason === 'no_answer' && !offTopic;
  const asksForProducts = intent !== null;
  if (knowledgeGap && !asksForProducts && !answered) products = [];
  // Same for a partial answer: cards under "I can't confirm it's safe in
  // pregnancy" read as a pitch. Kept when the visitor asked about products.
  if (answered && missingInfo && !asksForProducts) products = [];
  const correctedScope = products.length > 0 && !answered && !reply.handoff && !reply.awaitingContact;
  if (correctedScope) reply.answer = catalogLeadIn(botType, language);
  const finalAnswered = !!answered || correctedScope;
  const partialGap = !!answered && !correctedScope && !!missingInfo;

  // ── Form gate (engine/formGate.js) ──
  // The engine has decided whether this reply *invites* contact (reply.handoff /
  // awaitingContact / missReason). The gate decides whether that surfaces a
  // connect form on THIS turn, so the form is earned by the conversation rather
  // than opening at the start or on every single miss. Capture stays form-only;
  // this only picks the moment. An explicit "talk to a human" ask or an outage
  // opens it immediately; an on-topic knowledge gap waits for the 2nd miss; a
  // sales visitor showing buying intent on an answered turn earns it once warmed
  // up. Off-topic turns never reach here with an invite, so they can't trigger it.
  const formDecision = decideFormOffer({
    // missReason was destructured out of `reply` above; the gate needs it to tell
    // an explicit ask from a knowledge gap from an outage, so hand it back.
    reply: { ...reply, missReason }, sandbox, botType,
    priorUserTurns: askedRows.length,
    priorGapMisses,
    buyingIntent: botType === 'sales' && finalAnswered && hasBuyingIntent(effectiveQuery),
    alreadyOffered
  });
  // A buying-intent offer rides on a turn the bot already answered, so it has no
  // contact invite of its own — add a one-line lead-in; the card renders beneath.
  if (formDecision.source === 'buying_intent') {
    reply.answer = `${reply.answer}\n\n${profile.handoffCopy(language).offerForm}`;
  }
  // A knowledge gap the gate is holding back this turn (first miss, or before the
  // engagement minimum): the engine's bridge reply asks "would you like our team
  // to follow up?", but no form is surfacing, so that question has nothing to
  // answer it — a dead end the pre-gate code never had, since the form used to
  // open on every gap. Swap it for a gap-neutral line: no dead-end question, no
  // promise of a form that isn't there. The follow-up chips below keep the
  // conversation going, and the 2nd miss (which does open the form) keeps the
  // engine's original ask, now answered by the card beneath it. Not when the turn
  // was corrected into a catalog answer (finalAnswered) — that reply stands.
  if (knowledgeGap && !formDecision.offer && !finalAnswered) {
    const gapRetry = profile.handoffCopy?.(language)?.gapRetry;
    if (gapRetry) reply.answer = gapRetry;
  }
  // Keep the reply's own flag in step with what the visitor actually sees: the
  // form shows iff the gate said so. This also drives follow-up suppression below.
  reply.awaitingContact = formDecision.offer;
  // What this reply was drawn from: the documents behind a knowledge answer,
  // plus the product catalog when cards were shown. Nothing on a non-answer.
  // A catalog-only reply (correctedScope) lists just the catalog.
  let sources = null;
  if (finalAnswered) {
    const docs = correctedScope ? [] : (answerFrom || []);
    const list = products.length ? [...docs, catalogSource(products.length)] : docs;
    sources = list.length ? list : null;
  }

  // Sandbox test chats persist nothing: no messages, no session bookkeeping,
  // no lead, no alert — see the sandbox note above.
  if (!sandbox) {
    await prisma.chatMessage.createMany({
      data: [
        { sessionId: session.id, role: 'user', content: userContent, botType, imageKeys: storedImageKeys, source },
        { sessionId: session.id, role: 'assistant', content: reply.answer, confidence: confidence ?? null, botType, answered: finalAnswered, source,
          // An answer that left part of the question uncovered is 'partial':
          // still answered for the visitor, listed in Improvements with what's missing.
          missReason: finalAnswered ? (partialGap ? 'partial' : null) : (missReason || null),
          ...(partialGap ? { missingInfo } : {}), ...(sources ? { sources } : {}) }
      ]
    });
    // After the messages are written, so the lead's transcript and the alert include this turn.
    await recordTurn({ session, botType });
  }
  // Team alerts are for real visitors, not the team testing its own bots.
  const alertTeam = !sandbox;
  // Contact details are captured only by the in-chat connect form
  // (services/connectForm.js), which files the Lead / SupportTicket directly —
  // the chat no longer reads emails out of the conversation text. This call now
  // just re-schedules the summaries of any lead already saved for this session.
  if (!sandbox) await trackLeadActivity({ tenant, botType, sessionId: session.id, alertTeam, query: effectiveQuery });
  // A handoff to a person: tell the team now (throttled; not awaited).
  // A query we answered from the catalog instead is not a miss, so don't alert on it.
  if (alertTeam && !correctedScope) notifyIfNeedsAttention({ tenant, botType, sessionId: session.id, query: effectiveQuery, result });

  // No suggested questions while the bot is waiting for an email: the reply
  // just asked for one, and chips would pull the visitor away from answering.
  // Suggested chips in the active language: the Hindi FAQ list under a Hindi
  // conversation, the English one otherwise (the *Hi arrays fall back to the
  // English question where a translation was missing — services/tenantFaqs.js).
  const faqKey = `${botType === 'sales' ? 'sales' : 'support'}Faqs${language === 'hi' ? 'Hi' : ''}`;
  const followUps = reply.awaitingContact ? [] : pickFollowUps({
    botType,
    faqs: faqRow?.[faqKey] || [],
    asked: askedRows.map((m) => m.content),
    query: effectiveQuery,
    answer: reply.answer,
    language
  });
  // Remember what we showed so the next turn can carry it forward. Writing on
  // a carried-forward turn too refreshes the TTL, so a chain of follow-ups
  // ("link as well" → "and the images?") keeps working. Best-effort: a store
  // hiccup must never fail the reply the visitor already has.
  if (products.length) {
    try {
      await store().set(productKey, products, PRODUCT_CONTEXT_TTL_MS);
    } catch (err) {
      logger.warn(`[tenantChat] product context write failed for tenant ${tenant.id}: ${err.message}`);
    }
  }
  // Advance the form gate's per-session memory: count this on-topic miss so a
  // later gap can offer on the 2nd one, and remember when the bot has offered on
  // its own so it doesn't nag again (an explicit ask or an outage is exempt —
  // those always open the form, so they don't consume the one auto-offer).
  if (gateKeys) {
    try {
      if (knowledgeGap) await store().set(gateKeys.misses, priorGapMisses + 1, FORM_GATE_TTL_MS);
      if (formDecision.offer && (formDecision.source === 'gap' || formDecision.source === 'buying_intent')) {
        await store().set(gateKeys.offered, true, FORM_GATE_TTL_MS);
      }
    } catch (err) {
      logger.warn(`[tenantChat] form-gate state write failed for tenant ${tenant.id}: ${err.message}`);
    }
  }

  // When the form gate decided to offer contact on this turn (reply.awaitingContact
  // now mirrors that decision), tell the widget to render the connect form —
  // "Book consultancy" (sales) / "Raise a ticket" (support). This is the one and
  // only way a visitor gives their details; the form submission
  // (services/connectForm.js) creates the record.
  const form = reply.awaitingContact
    ? buildConnectForm({ botType })
    : undefined;

  // noMatch: the bot could not answer this turn from the company's knowledge
  // (fallback, handoff or off-topic redirect). Sent to every client so the UI
  // can mark the reply; the confidence score itself stays private.
  const noMatch = !finalAnswered;
  // Why a reply missed (no_answer / off_topic / outage / budget), or 'partial'
  // for an answer that left part of the question uncovered. Review data, so
  // only the dashboard's test chat gets it, like "Answered from".
  const matchReason = finalAnswered ? (partialGap ? 'partial' : null) : (missReason || 'no_answer');
  // The dashboard's test chat shows "Answered from" under each reply; the
  // public widget never receives it.
  return { ...reply, ...(form ? { form } : {}), ...(sandbox ? { sources: sources || [], missingInfo: partialGap ? missingInfo : null, matchReason } : {}), noMatch, followUps, sessionId: session.id, botType, language, products };
}

/**
 * Answer a turn from the image guardrail alone: the photo was unusable,
 * irrelevant or hostile, so no retrieval, generation, catalog match, lead
 * capture or team alert runs — that short-circuit is the whole point of a
 * guardrail. The turn is still written to the transcript, so a conversation
 * read later shows what the visitor sent and what they were told, and the
 * sessionId still comes back so the widget keeps the same conversation.
 * @returns {Promise<object>} the same response shape as a normal turn
 */
async function refuseImageTurn({ session, botType, language, userContent, answer, sandbox = false, source = 'text' }) {
  // Sandbox test chats leave no trace — mirror the main turn's persistence guard.
  if (!sandbox) {
    await prisma.chatMessage.createMany({
      data: [
        { sessionId: session.id, role: 'user', content: userContent, botType, source },
        // answered: false — the visitor's question was not answered, so this
        // turn counts as a miss in the dashboard rather than a success.
        { sessionId: session.id, role: 'assistant', content: answer, confidence: null, botType, answered: false, source }
      ]
    });
    await recordTurn({ session, botType });
  }
  // A refused photo is not an answer from the knowledge base.
  return { answer, followUps: [], sessionId: session.id, botType, language, products: [], noMatch: true };
}

// Shown when a visitor attaches a photo but the tenant has turned image uploads
// off, and there is no text to answer instead. In the active language.
function imagesOffMessage(language) {
  return language === 'hi'
    ? 'क्षमा करें, इस चैट में तस्वीरें नहीं भेजी जा सकतीं। कृपया अपना सवाल टेक्स्ट में लिखें।'
    : 'Sorry, image uploads aren’t available in this chat. Please describe your question in text.';
}

// The notice a visitor sees once their conversation is paused (spam
// auto-detection, or a human from Chat Logs). Deliberately neutral — it does
// not say "spam" — and in the active language.
function pausedNotice(language) {
  return language === 'hi'
    ? 'यह बातचीत फ़िलहाल रोक दी गई है। कृपया बाद में दोबारा कोशिश करें।'
    : 'This conversation has been paused. Please try again later.';
}

/**
 * Answer a turn with no bot reply because the conversation is paused. The
 * visitor's message is still recorded (so staff see what continued to arrive),
 * but nothing is generated, no lead/alert fires, and the paused notice is
 * returned. Mirrors refuseImageTurn's persistence. Never runs in a sandbox.
 * @returns {Promise<object>} the same response shape as a normal turn
 */
async function pausedTurn({ session, botType, language, userContent, source = 'text' }) {
  const answer = pausedNotice(language);
  await prisma.chatMessage.createMany({
    data: [
      { sessionId: session.id, role: 'user', content: userContent, botType, source },
      { sessionId: session.id, role: 'assistant', content: answer, confidence: null, botType, answered: false, source }
    ]
  });
  await recordTurn({ session, botType });
  return { answer, followUps: [], sessionId: session.id, botType, language, products: [], noMatch: false, paused: true, pauseReason: session.pauseReason || 'manual' };
}

// A short, persona-appropriate lead-in used when we answer a product/listing
// query from the catalog (the product cards carry the detail), in the active
// language. Sales leans into value/urgency; Support stays warm and advisory.
function catalogLeadIn(botType, language) {
  const hi = language === 'hi';
  if (botType === 'sales') {
    return hi
      ? 'ये रहे कुछ बेहतरीन विकल्प जो आपके लिए एकदम सही हैं — देखिए और आज ही अपना पसंदीदा चुनिए:'
      : 'Here are some great options I’d genuinely recommend — take a look and grab the one that fits:';
  }
  return hi
    ? 'यहाँ कुछ विकल्प हैं जो आपके लिए अच्छे रहेंगे — देखिए कौन-सा आपकी ज़रूरत के मुताबिक़ है:'
    : 'Here are a few that could be a good fit for you — see which suits your needs best:';
}

// Express helper: run a turn and map input errors to their status codes.
async function handleChat(req, res, next) {
  try {
    // req.actor is set only behind the dashboard's gatekeepers; the widget route has none.
    const sandbox = !!req.actor;
    let tenant = req.tenant;
    // req.guardrails is loaded by the widget route's middleware (spam auto-pause
    // reads it). The dashboard / operator test-chat mounts don't set it, so load
    // the tenant's real guardrails + subscription entitlements here: the test bot
    // must honour the same photo / voice feature toggles as the live website bot
    // (services/featureAccess.js), not bypass them.
    let guardrails = req.guardrails || null;
    if (sandbox) {
      const [g, ent] = await Promise.all([
        getGuardrails(tenant.id),
        tenant.entImageUpload === undefined
          ? prisma.tenant.findUnique({ where: { id: tenant.id }, select: { entImageUpload: true, entVoiceInput: true, entSpeechToSpeech: true } })
          : null
      ]);
      guardrails = g;
      if (ent) tenant = { ...tenant, ...ent };
    }
    res.json(await runTenantChat({ tenant, body: req.body, sandbox, guardrails }));
  } catch (err) {
    if (err instanceof ChatRequestError) return res.status(err.statusCode).json({ error: err.message, ...(err.extra || {}) });
    next(err);
  }
}

module.exports = {
  assertBotDeployed,
  runTenantChat,
  handleChat,
  parseBotType,
  ChatRequestError,
  MAX_QUERY_LEN,
  BOT_TYPES,
  chatCapFor,
  MAX_CHAT_CAP
};
