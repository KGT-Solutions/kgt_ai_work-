// The confidence % = keyword + meaning (engine/confidence.js blendConfidence),
// and the three bands the engine reads it against (engine/chatEngine.js):
//   < 30%       off-topic → kind redirect, ignored fully (missReason 'off_topic')
//   30% - 40%   on-topic but weak → hand off instead of guessing ('no_answer')
//   ≥ 40%       the model answers from the documents
// The real engine and the real hybrid retriever run; only the vector database
// (prisma.$queryRaw) and the LLM are stubbed.
const { test, describe, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://u:p@localhost:5432/db?schema=public';

const llmClient = require('../../src/engine/llmClient');
const generateAnswerMock = mock.method(llmClient, 'generateAnswer', async () => ({ text: 'alpha answer', provider: 'x', model: 'y', usage: {} }));
const { computeConfidence, semanticConfidence, blendConfidence, offTopicBelow } = require('../../src/engine/confidence');
const { retrieve } = require('../../src/engine/retriever');
const { getEngineAnswer } = require('../../src/engine/chatEngine');
const embeddings = require('../../src/services/shared/embeddings');
const prisma = require('../../src/lib/prisma');

describe('blendConfidence: keyword + meaning', () => {
  test('meaning is calibrated from its real range: ≤ 20% similarity → 0, ≥ 70% → 1, linear between', () => {
    assert.equal(semanticConfidence(0.1), 0);
    assert.equal(semanticConfidence(0.2), 0);
    assert.ok(Math.abs(semanticConfidence(0.45) - 0.5) < 1e-9);
    assert.equal(semanticConfidence(0.7), 1);
    assert.equal(semanticConfidence(0.95), 1);
    assert.equal(semanticConfidence(null), null);
    assert.equal(semanticConfidence(Number.NaN), null);
  });

  test('blended = 60% meaning + 40% keyword', () => {
    assert.ok(Math.abs(blendConfidence({ lexical: 0.7, similarity: 0.65 }) - (0.6 * 0.9 + 0.4 * 0.7)) < 1e-9);
  });

  test('no meaning score (embeddings off or unavailable) → the keyword score alone, as before', () => {
    assert.equal(blendConfidence({ lexical: 0.42 }), 0.42);
    assert.equal(blendConfidence({ lexical: 0.42, similarity: null }), 0.42);
  });

  test('common words cannot lift an off-topic question: 50% keyword with unrelated meaning stays under 30%', () => {
    // Measured: off-topic questions scored up to 50% on keywords alone across a large document set.
    const c = blendConfidence({ lexical: 0.5, similarity: 0.18 });
    assert.ok(c < offTopicBelow(), `${c}`);
  });

  test('a meaning-only match (no shared keyword) tops out at 60%: a higher bar than one that shares the words', () => {
    assert.equal(blendConfidence({ lexical: 0, similarity: 0.99 }), 0.6);
    assert.ok(blendConfidence({ lexical: 0.6, similarity: 0.99 }) > 0.6);
  });

  test('the calibration knobs are env-overridable', () => {
    const saved = { ...process.env };
    try {
      process.env.CONFIDENCE_SEMANTIC_WEIGHT = '1';
      process.env.SEMANTIC_SIMILARITY_FLOOR = '0.3';
      process.env.SEMANTIC_SIMILARITY_CEIL = '0.5';
      assert.ok(Math.abs(blendConfidence({ lexical: 0.9, similarity: 0.4 }) - 0.5) < 1e-9);
      process.env.SEMANTIC_SIMILARITY_CEIL = '0.1'; // invalid (≤ floor) → defaults
      assert.ok(Math.abs(semanticConfidence(0.45) - 0.5) < 1e-9);
    } finally {
      for (const k of ['CONFIDENCE_SEMANTIC_WEIGHT', 'SEMANTIC_SIMILARITY_FLOOR', 'SEMANTIC_SIMILARITY_CEIL']) {
        if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
      }
    }
  });
});

describe('the engine reads the blended % against the bands', () => {
  const CHUNKS = [
    { chunkKey: 'a#0', id: 'a#0', title: 'Alpha', content: 'alpha content alpha content', sourceFile: 'a.md', tags: [] },
    { chunkKey: 'b#0', id: 'b#0', title: 'Beta', content: 'beta content beta content', sourceFile: 'b.md', tags: [] }
  ];
  const profile = (over = {}) => ({
    id: 'fake', botType: 'support', topK: 3, minScore: 0, minConfidence: 0.4, ticketing: true,
    excerptLabel: 'EXCERPTS', queryLabel: 'QUERY', noAnswerSentinel: 'NO_ANSWER',
    resolveKnowledge: async () => CHUNKS,
    systemPrompt: () => 'system prompt',
    formatFallback: (_ctx, confidence) => ({ answer: 'FALLBACK', confidence }),
    formatOffTopic: (_ctx, confidence) => ({ answer: 'OFF TOPIC REDIRECT', confidence }),
    formatSuccess: (text) => ({ answer: text }),
    formatDegraded: () => ({ answer: 'DEGRADED' }),
    ...over
  });
  const ctx = { tenantId: 't1', sessionId: 's1', sandbox: true };

  // The keyword half for "alpha", from the real lexical scorer.
  const lex = computeConfidence('alpha', Math.max(...retrieve('alpha', CHUNKS, { minScore: 0 }).map((r) => r.rawScore)));
  // The cosine similarity that puts the blend at `target`, given that keyword half.
  const simFor = (target) => 0.2 + ((target - 0.4 * lex) / 0.6) * 0.5;

  // Per-test mocks only: the module-level generateAnswer mock must survive
  // (restoreAll would put the real LLM client back for later tests).
  let savedFlag, perTest;
  beforeEach(() => {
    savedFlag = process.env.HYBRID_SEARCH_ENABLED;
    process.env.HYBRID_SEARCH_ENABLED = 'true';
    generateAnswerMock.mock.resetCalls();
    generateAnswerMock.mock.mockImplementation(async () => ({ text: 'alpha answer', provider: 'x', model: 'y', usage: {} }));
    perTest = [mock.method(embeddings, 'embedQuery', async () => Array.from({ length: embeddings.EMBEDDING_DIM }, () => 0.1))];
  });
  afterEach(() => {
    for (const m of perTest) m.mock.restore();
    if (savedFlag === undefined) delete process.env.HYBRID_SEARCH_ENABLED; else process.env.HYBRID_SEARCH_ENABLED = savedFlag;
  });
  const vectorSays = (similarity) => perTest.push(mock.method(prisma, '$queryRaw', async () => [{ chunkKey: 'a#0', similarity }]));

  test('the keyword half alone is in the off-topic range or above, so the bands below are decided by meaning', () => {
    assert.ok(lex > 0 && lex < 1);
  });

  test('below 30%: ignored fully — a redirect, no model answer, no handoff, missReason off_topic', async () => {
    vectorSays(0.1); // unrelated in meaning
    const r = await getEngineAnswer({ profile: profile(), query: 'alpha', ctx });
    assert.ok(r.confidence < 0.3, `${r.confidence}`);
    assert.equal(r.answer, 'OFF TOPIC REDIRECT');
    assert.equal(r.offTopic, true);
    assert.equal(r.missReason, 'off_topic');
    assert.equal(r.handoff, undefined);
    assert.equal(r.awaitingContact, undefined);
    assert.equal(generateAnswerMock.mock.callCount(), 0, 'no model call');
  });

  test('30% to 40%: on-topic but weak — hand off instead of guessing, a knowledge gap', async () => {
    vectorSays(simFor(0.35));
    const r = await getEngineAnswer({ profile: profile(), query: 'alpha', ctx });
    assert.ok(r.confidence >= 0.3 && r.confidence < 0.4, `${r.confidence}`);
    assert.equal(r.answer, 'FALLBACK');
    assert.equal(r.handoff, true);
    assert.equal(r.awaitingContact, true, 'the connect form is offered');
    assert.equal(r.missReason, 'no_answer');
    assert.equal(generateAnswerMock.mock.callCount(), 0, 'support does not guess');
  });

  test('40% and above: the model answers from the documents', async () => {
    vectorSays(0.66);
    const r = await getEngineAnswer({ profile: profile(), query: 'alpha', ctx });
    assert.ok(r.confidence >= 0.4, `${r.confidence}`);
    assert.equal(r.answer, 'alpha answer');
    assert.equal(r.answered, true);
    assert.equal(r.missReason, undefined);
  });

  test('40% and above, but the model says "not in my documents": a knowledge gap (no_answer), never off-topic', async () => {
    vectorSays(0.66);
    generateAnswerMock.mock.mockImplementationOnce(async () => ({ text: 'NO_ANSWER', provider: 'x', model: 'y', usage: {} }), 0);
    const r = await getEngineAnswer({ profile: profile({ formatNoAnswer: (_c, confidence) => ({ answer: 'REPHRASE', confidence }) }), query: 'alpha', ctx });
    assert.equal(r.missReason, 'no_answer');
    assert.notEqual(r.offTopic, true);
  });

  test('below 30% but the relevance check says it IS about the company: a knowledge gap, handed off — not ignored', async () => {
    vectorSays(0.1);
    generateAnswerMock.mock.mockImplementationOnce(async () => ({
      text: "It sounds like you're trying to get back into your account. I'm your Acme assistant, so would you like me to drop a quick note for our team to follow up?",
      provider: 'x', model: 'y', usage: {}
    }), 0);
    const r = await getEngineAnswer({ profile: profile({ bridgeSystemPrompt: () => 'bridge' }), query: 'alpha', ctx });
    assert.ok(r.confidence < 0.3, `${r.confidence}`);
    assert.equal(r.handoff, true);
    assert.equal(r.awaitingContact, true, 'the connect form is offered');
    assert.equal(r.missReason, 'no_answer', 'a gap for Improvements');
    assert.notEqual(r.offTopic, true);
    assert.match(r.answer, /drop a quick note/);
    assert.equal(generateAnswerMock.mock.callCount(), 1, 'one relevance-check call, no answer call');
  });

  test('below 30% and the relevance check agrees it is off-topic: its contextual redirect is used', async () => {
    vectorSays(0.1);
    generateAnswerMock.mock.mockImplementationOnce(async () => ({
      text: "OFF_TOPIC: That's outside what I can help with here, but I'm glad to help with anything about Acme.",
      provider: 'x', model: 'y', usage: {}
    }), 0);
    const r = await getEngineAnswer({ profile: profile({ bridgeSystemPrompt: () => 'bridge' }), query: 'alpha', ctx });
    assert.equal(r.missReason, 'off_topic');
    assert.match(r.answer, /outside what I can help with/);
    assert.equal(r.handoff, undefined);
    assert.equal(generateAnswerMock.mock.callCount(), 1);
  });

  test('below 30% and the relevance check gives no verdict (model down): handed off as a gap, never dropped silently', async () => {
    vectorSays(0.1);
    generateAnswerMock.mock.mockImplementationOnce(async () => { throw new Error('every provider failed'); }, 0);
    const r = await getEngineAnswer({ profile: profile({ bridgeSystemPrompt: () => 'bridge' }), query: 'alpha', ctx });
    assert.ok(r.confidence < 0.3, `${r.confidence}`);
    assert.equal(r.answer, 'FALLBACK');
    assert.equal(r.handoff, true);
    assert.equal(r.awaitingContact, true, 'the connect form is offered');
    assert.equal(r.missReason, 'no_answer', 'a gap for Improvements');
    assert.notEqual(r.offTopic, true);
    assert.equal(generateAnswerMock.mock.callCount(), 1, 'the relevance check is not asked twice');
  });

  test('below 30% and the relevance check reply fails its checks (no follow-up offer): handed off as a gap', async () => {
    vectorSays(0.1);
    generateAnswerMock.mock.mockImplementationOnce(async () => ({ text: 'Hmm, interesting question about things.', provider: 'x', model: 'y', usage: {} }), 0);
    const r = await getEngineAnswer({ profile: profile({ bridgeSystemPrompt: () => 'bridge' }), query: 'alpha', ctx });
    assert.equal(r.handoff, true);
    assert.equal(r.missReason, 'no_answer');
    assert.equal(r.answer, 'FALLBACK', 'the fixed fallback, not the rejected reply');
  });

  test('an AI outage stores its % so Improvements lists it', async () => {
    vectorSays(0.66);
    generateAnswerMock.mock.mockImplementationOnce(async () => { throw new llmClient.ChatUpstreamError('down'); }, 0);
    const r = await getEngineAnswer({ profile: profile(), query: 'alpha', ctx });
    assert.equal(r.missReason, 'outage');
    assert.equal(typeof r.confidence, 'number');
    assert.ok(r.confidence >= 0.4);
  });

  test('the sales bot (no gate) is also ignored below 30%, without a model call', async () => {
    vectorSays(0.1);
    const r = await getEngineAnswer({ profile: profile({ botType: 'sales', minConfidence: undefined, handoffBelow: 0.4 }), query: 'alpha', ctx });
    assert.equal(r.missReason, 'off_topic');
    assert.equal(generateAnswerMock.mock.callCount(), 0);
  });

  // The off-topic line is clamped to the tenant's answer line: an operator who
  // lowers minConfidence below the fixed 30% floor has chosen to answer weaker
  // matches, and the off-topic path must not override that and drop them.
  test('minConfidence below the off-topic line: a score between the two is answered, not routed off-topic', async () => {
    vectorSays(simFor(0.27)); // 0.25 ≤ score < 0.30 — above the lowered answer line, below the fixed floor
    const r = await getEngineAnswer({ profile: profile({ minConfidence: 0.25, bridgeSystemPrompt: () => 'bridge' }), query: 'alpha', ctx });
    assert.ok(r.confidence >= 0.25 && r.confidence < offTopicBelow(), `${r.confidence}`);
    assert.equal(r.answer, 'alpha answer', 'the tenant configured this to be answered');
    assert.equal(r.answered, true);
    assert.notEqual(r.missReason, 'off_topic');
    assert.equal(generateAnswerMock.mock.callCount(), 1, 'the model answers; no separate relevance check short-circuits it');
  });

  test('minConfidence below the off-topic line still redirects a truly off-topic score below the lowered line', async () => {
    vectorSays(0.1); // well below the lowered 0.25 floor too
    generateAnswerMock.mock.mockImplementationOnce(async () => ({
      text: "OFF_TOPIC: That's outside what I can help with here, but I'm glad to help with anything about Acme.",
      provider: 'x', model: 'y', usage: {}
    }), 0);
    const r = await getEngineAnswer({ profile: profile({ minConfidence: 0.25, bridgeSystemPrompt: () => 'bridge' }), query: 'alpha', ctx });
    assert.ok(r.confidence < 0.25, `${r.confidence}`);
    assert.equal(r.missReason, 'off_topic', 'clamping lowers the floor, it does not disable off-topic');
    assert.equal(generateAnswerMock.mock.callCount(), 1, 'one relevance-check call, no answer call');
  });

  test('without a meaning score the off-topic line is not applied: keywords alone cannot judge relevance', async () => {
    perTest.push(mock.method(embeddings, 'embedQuery', async () => null)); // embeddings unavailable
    const r = await getEngineAnswer({ profile: profile({ minConfidence: 0 }), query: 'alpha', ctx });
    assert.notEqual(r.missReason, 'off_topic');
    assert.equal(r.confidence, lex, 'the keyword score alone');
  });
});
