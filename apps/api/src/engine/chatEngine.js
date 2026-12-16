// The one core chat controller every tenant's Support and Sales bot runs
// through. It knows nothing
// about pricing objections, return policies, or a specific tenant's
// business — everything domain-specific arrives via the DomainProfile
// passed in (see domainProfile.js) and the action registry.
//
// Confidence gating, HITL ticketing, and usage tracking (engine/confidence.js,
// ticketing.js, usageTracking.js) are opt-in per profile — a profile that
// doesn't set minConfidence/ticketing/usageTracking behaves exactly as
// before. The tenant profiles (domains/tenantProfile.js) opt in to all three.

const { loadKnowledgeBase } = require('./knowledgeLoader');
const { logger } = require('../lib/logger');
const { retrieve } = require('./retriever');
const { retrieveHybrid } = require('./hybridRetriever');
const { translateQueryForRetrieval } = require('./queryTranslation');
const { buildSystemPrompt, buildUserPrompt, parseModelReply, normalizeChatText } = require('./promptBuilder');
const { tryActions } = require('./actionRegistry');
const { computeConfidence, blendConfidence, offTopicBelow } = require('./confidence');
const { fileSupportTicket } = require('./ticketing');
const { logUsage, logCacheHit, isTenantOverBudget } = require('./usageTracking');
const { answerCache } = require('./answerCache');
const { answerSources } = require('../services/shared/docSource');
const { composeBridgeReply } = require('./bridgeReply');
const {
  generateAnswer,
  formatAttempts,
  ChatConfigError,
  ChatRateLimitError,
  ChatUpstreamError
} = require('./llmClient');

// Handoff threshold for profiles that set neither handoffBelow nor minConfidence.
const DEFAULT_HANDOFF_BELOW = 0.3;
const RESULT_FLAGS = ['handoff', 'awaitingContact'];

// A message that isn't about the company: ignored fully — a kind redirect (the
// bridge's contextual OFF_TOPIC wording when it came back that way, else the
// profile's fixed one), no knowledge-base answer, no handoff, no ticket, no team
// alert (offTopic), and left out of Improvements (missReason 'off_topic').
async function offTopicResult({ profile, query, ctx, confidence, bridge }) {
  const base = profile.formatOffTopic ? profile.formatOffTopic(ctx, confidence) : profile.formatFallback(ctx, confidence);
  const result = { ...base, confidence };
  if (bridge?.offTopic) result.answer = bridge.text;
  result.offTopic = true;
  result.missReason = 'off_topic';
  await profile.onResult?.(result, query, ctx);
  return result;
}

/**
 * @param {{ profile: import('./domainProfile').DomainProfile, query: string, ctx?: object }} params
 * @returns {Promise<object>} whatever shape profile.format*() returns — the
 *   engine doesn't dictate the response contract, each domain does.
 */
async function getEngineAnswer({ profile, query, ctx = {} }) {
  // 1. Domain actions get first refusal — a live data lookup or side effect
  //    that can answer directly, no RAG/LLM involved.
  const actionResult = await tryActions(profile, query, ctx);
  if (actionResult) {
    const result = profile.formatSuccess(actionResult.answer, [], { ...ctx, actionId: actionResult.actionId });
    // Conversation-state flags an action can set (domains/handoffActions.js):
    // handoff (a person will follow up), awaitingContact (the reply offers the
    // connect form so the visitor can leave their details).
    for (const flag of RESULT_FLAGS) if (actionResult[flag]) result[flag] = true;
    await profile.onResult?.(result, query, ctx);
    return result;
  }

  // Taken BEFORE the knowledge is read: if a document changes while this
  // request is in flight, the answer below may come from the old documents,
  // and answerCache.set() must refuse it. (The generation returned by
  // answerCache.get() further down is too late — it would already be the
  // post-change one.)
  const cacheable = !!(profile.answerCache && profile.botType && ctx.tenantId);
  const knowledgeGeneration = cacheable ? await answerCache.generation(ctx.tenantId) : null;

  // 2. Retrieval, scoped to this domain's own knowledge base. A profile
  //    supplies either a static knowledgeBasePath (a directory of .md
  //    files) or a resolveKnowledge(ctx) function (DB-backed, per-tenant
  //    documents) — the engine doesn't care which.
  const allChunks = profile.resolveKnowledge
    ? await profile.resolveKnowledge(ctx)
    : loadKnowledgeBase(profile.knowledgeBasePath);
  const chunks = profile.filterChunks ? profile.filterChunks(allChunks, ctx) : allChunks;
  // Cross-lingual retrieval: a Hindi (Devanagari) question is translated to
  // English for the lexical layer, which only knows the English documents
  // (engine/queryTranslation.js). The prompt below still gets the original
  // `query`, so the model answers the real question in the selected language.
  // A no-op for English/romanized queries and if translation is unavailable.
  const retrievalQuery = await translateQueryForRetrieval(query);
  // Hybrid (lexical + pgvector RRF) retrieval. The translated query feeds both
  // sides. retrieveHybrid returns the same shape as retrieve() and degrades to
  // exactly retrieve()'s result when semantic search is off or unavailable, so
  // everything below — the rawScore-based confidence gate included — is unchanged.
  const ranked = await retrieveHybrid(retrievalQuery, chunks, {
    topK: profile.topK,
    minScore: profile.minScore,
    boostTags: profile.boostTags?.(ctx, retrievalQuery),
    chunkWeight: profile.chunkWeight ? (chunk) => profile.chunkWeight(chunk, ctx, retrievalQuery) : undefined,
    relativeMinScore: profile.relativeMinScore,
    tenantId: ctx.tenantId
  });

  // The confidence % (engine/confidence.js): keyword evidence (the best
  // UNWEIGHTED lexical score — chunkWeight orders excerpts but must never lift
  // a weak match over the gate or sink a strong one) blended with meaning
  // evidence (the closest section's cosine similarity, when hybrid search ran).
  // With no meaning score it is the keyword score alone, exactly as before.
  const topRawScore = ranked.length ? Math.max(...ranked.map((r) => r.rawScore ?? r.score)) : 0;
  const keywordConfidence = ranked.length ? computeConfidence(retrievalQuery, topRawScore) : 0;
  const similarities = ranked.map((r) => r.semanticScore).filter((s) => typeof s === 'number');
  const topSimilarity = similarities.length ? Math.max(...similarities) : null;
  const confidence = blendConfidence({ lexical: keywordConfidence, similarity: topSimilarity });

  // The bands (engine/confidence.js):
  //   below the off-topic line (30%)  most likely not about the company. The
  //       relevance check (the bridge reply, one model call with no excerpts)
  //       has the last word: off-topic → ignored fully (a kind redirect, no
  //       handoff, no ticket, not a gap); about the company, or no verdict
  //       (model down / reply failed its checks) → a knowledge gap, handed off
  //       like the band below, so a real question is never dropped. Only applied with a meaning score: keywords
  //       alone can't tell relevance.
  //   below the answer line (minConfidence, 40%)  on-topic but too weak to
  //       answer → hand off instead of guessing (support); sales still asks the
  //       model and hands off on a no-answer below handoffBelow.
  //   at or above it  the model answers, if it finds the answer in the excerpts.
  // The off-topic line can never sit above the tenant's answer line: an operator
  // who lowers minConfidence below 30% has explicitly chosen to answer weaker
  // matches, so the fixed 30% floor is clamped down to meet it — otherwise those
  // turns (minConfidence ≤ score < 30%) would be routed off-topic and could be
  // dropped silently, against the setting the tenant configured.
  const offTopicFloor = Math.min(offTopicBelow(), profile.minConfidence ?? 1);
  const offTopicByScore = topSimilarity != null && confidence < offTopicFloor;
  let bridge; // the relevance check / contextual can't-answer reply, composed at most once per turn
  if (offTopicByScore) {
    bridge = await composeBridgeReply({ profile, query, ctx });
    // Only a clear off-topic verdict ignores the message. No verdict (the model
    // is down, or its reply failed bridgeReply's checks) is treated as a gap and
    // handed off below: a real question must never be dropped silently.
    // A profile with no relevance check at all has only the score to go by.
    if (bridge?.offTopic || !profile.bridgeSystemPrompt) return offTopicResult({ profile, query, ctx, confidence, bridge });
    // The relevance check says it IS about the company, or gave no verdict: a gap → the handoff below.
  }

  // At or above the threshold is a pass: exactly the threshold goes to the model.
  const gateFailed = offTopicByScore || !ranked.length || (profile.minConfidence != null && confidence < profile.minConfidence);
  // A handoff (fallback reply + ticket) happens only below this threshold.
  const handoffBelow = profile.handoffBelow ?? profile.minConfidence ?? DEFAULT_HANDOFF_BELOW;
  const lowConfidence = confidence < handoffBelow;

  if (gateFailed) {
    const result = profile.formatFallback(ctx, confidence);
    // Composed once per turn: below the off-topic line it already ran (and came
    // back null or on-topic), so it isn't asked a second time.
    if (!offTopicByScore) bridge = await composeBridgeReply({ profile, query, ctx }); // contextual, or null for the fixed message
    if (bridge) result.answer = bridge.text;
    if (bridge?.offTopic) {
      // Off-topic ("what's the capital of France?"): a kind redirect, not a
      // knowledge gap — no handoff, no ticket, no team alert (offTopic), and
      // left out of Improvements (missReason 'off_topic').
      result.offTopic = true;
      result.missReason = 'off_topic';
      await profile.onResult?.(result, query, ctx);
      return result;
    }
    result.handoff = true;
    result.missReason = 'no_answer'; // a knowledge gap: shown in Improvements
    if (profile.ticketing) result.awaitingContact = true; // offers the connect form
    await profile.onResult?.(result, query, ctx);
    // Files nothing for an unanswered miss (services/recordStream.js): the gap is
    // in Improvements, and an email left next becomes the contact ticket / lead.
    if (profile.ticketing) await fileSupportTicket({ profile, query, confidence, ctx });
    return result;
  }

  // 3. LLM call, guarded by the domain's own persona/rules — unless this
  //    tenant's same bot answered the same question recently (answerCache.js).
  //    Only reached after the gate, so a cached answer is re-used exactly
  //    where a fresh one would have been generated; the formatting, ticketing
  //    and onResult steps below run the same either way.
  const cached = cacheable ? answerCache.get(ctx.tenantId, profile.botType, query, knowledgeGeneration, ctx.language) : null;
  try {
    let text;
    if (cached?.value) {
      ({ text } = cached.value);
      if (profile.usageTracking) {
        await logCacheHit({ ctx, botType: profile.botType, model: cached.value.model, usage: cached.value.usage });
      }
    } else {
      // Spend guardrail: a cache MISS means a real, billable model call is about
      // to happen. If this tenant has reached its monthly token budget, skip it and
      // hand off to a human — filing the question so it isn't lost, exactly like the
      // provider-outage path below. Checked here (not before the cache) so a free
      // cache hit is always served, even once a tenant is over budget.
      if (profile.usageTracking && ctx.tenantId && (await isTenantOverBudget(ctx.tenantId))) {
        logger.warn(`[chatEngine] ${profile.id}: tenant ${ctx.tenantId} is over its monthly token budget — serving a handoff instead of calling the model`);
        const result = profile.formatFallback(ctx, confidence);
        result.handoff = true;
        result.missReason = 'budget';
        if (profile.ticketing) result.awaitingContact = true;
        await profile.onResult?.(result, query, ctx);
        if (profile.ticketing) await fileSupportTicket({ profile, query, confidence, ctx, kind: 'budget' });
        return result;
      }
      const answer = await generateAnswer({
        systemPrompt: buildSystemPrompt(profile, ctx),
        userPrompt: buildUserPrompt(profile, query, ranked, ctx)
      });
      text = answer.text;
      if (profile.usageTracking) {
        await logUsage({ ctx, provider: answer.provider, model: answer.model, usage: answer.usage, botType: profile.botType });
      }
      if (cacheable) {
        await answerCache.set(ctx.tenantId, profile.botType, query,
          { text, model: answer.model, usage: answer.usage }, knowledgeGeneration, ctx.language);
      }
    }

    // The model self-reports which excerpt it actually grounded its answer
    // in (see promptBuilder.citationInstruction) — trust that over rank[0]
    // when it's present and valid, since a near-tie in lexical scoring can
    // rank the wrong section first even though the model correctly drew from
    // a lower-ranked one. parseModelReply also finds the no-answer sentinel
    // wherever the model put it, and the MISSING_INFO line of a partial answer
    // (promptBuilder.gapInstruction), and strips both from what the visitor sees.
    const { answerText, citedIndex, noAnswer, missingInfo } = parseModelReply(text, ranked.length, profile.noAnswerSentinel);
    const effectiveRanked =
      citedIndex != null ? [ranked[citedIndex], ...ranked.filter((_, i) => i !== citedIndex)] : ranked;
    // The model found no answer in the excerpts. Below the threshold that's a
    // handoff, as at the gate. At or above it, retrieval did find relevant
    // documents (usually a wording mismatch rather than a real knowledge gap),
    // so the bot asks for a rephrase instead of promising a person and filing
    // a ticket. That reply still carries the confidence, which tenantChat.js
    // stores on the ChatMessage for review.
    // Instead of a fixed message, a contextual one when it passes the checks
    // (engine/bridgeReply.js); an off-topic message is redirected, never a handoff.
    const bridge = noAnswer ? await composeBridgeReply({ profile, query, ctx }) : null;
    const handoff = noAnswer && lowConfidence && !bridge?.offTopic;
    let result;
    if (!noAnswer) {
      result = profile.formatSuccess(normalizeChatText(answerText), effectiveRanked, ctx);
      result.answered = true; // a real knowledge-base answer, not a handoff or fallback
      // The % behind it, stored on the ChatMessage for review (services/tenantChat.js
      // strips it before the reply goes to the visitor).
      result.confidence = confidence;
      // Which documents it was drawn from (cited excerpt first), stored on the
      // ChatMessage for the tenant's transcript; also stripped for the visitor.
      result.sources = answerSources(ranked, citedIndex);
      // A partial answer: what the documents didn't cover, for Improvements
      // (services/tenantChat.js stores it; never sent to the visitor).
      if (missingInfo) result.missingInfo = missingInfo;
    }
    else if (handoff || !profile.formatNoAnswer) result = profile.formatFallback(ctx, confidence);
    else result = profile.formatNoAnswer(ctx, confidence);
    if (noAnswer) result.missReason = bridge?.offTopic ? 'off_topic' : 'no_answer';
    if (bridge) result.answer = bridge.text;
    if (bridge?.offTopic) result.offTopic = true;
    if (handoff) {
      result.handoff = true;
      if (profile.ticketing) result.awaitingContact = true;
    }
    if (cached?.value) result.cached = true; // served without an LLM call
    await profile.onResult?.(result, query, ctx);

    if (handoff && profile.ticketing) {
      await fileSupportTicket({ profile, query, confidence, ctx });
    }
    return result;
  } catch (err) {
    // Graceful degradation when every LLM provider failed (missing key,
    // retired model, rate limit, outage): the profile's formatDegraded()
    // returns a polite "try again" reply rather than an error or a raw
    // excerpt, and the question is filed as a ticket so it isn't lost.
    if (
      err instanceof ChatConfigError ||
      err instanceof ChatRateLimitError ||
      err instanceof ChatUpstreamError
    ) {
      // Previously silent — a missing/invalid key looked identical to a
      // working bot with a bad knowledge base. One line per degraded answer,
      // naming every provider tried (never key values).
      logger.error(
        `[chatEngine] ${profile.id}: LLM unavailable, served degraded answer — ` +
        (err.attempts?.length ? formatAttempts(err.attempts) : `${err.name}: ${err.message}`)
      );
      const result = profile.formatDegraded(ranked, ctx);
      result.missReason = 'outage';
      // The % is stored on the ChatMessage like any other miss, so Improvements
      // lists the outage (tenantChat.js strips it before the visitor sees it).
      result.confidence = confidence;
      // An outage, not a confidence call. The question is recorded on the
      // ChatMessage (missReason 'outage') and shown in Improvements; the team is
      // alerted on the handoff. No ticket (services/recordStream.js).
      if (profile.ticketing) result.handoff = true;
      await profile.onResult?.(result, query, ctx);
      if (profile.ticketing) await fileSupportTicket({ profile, query, confidence, ctx, kind: 'outage' });
      return result;
    }
    throw err;
  }
}

module.exports = { getEngineAnswer };
