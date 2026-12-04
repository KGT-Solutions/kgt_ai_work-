const { tokenize } = require('../services/shared/lexicalSearch');

// The confidence % behind every bot reply: KEYWORD evidence + MEANING evidence.
//
//   keyword  computeConfidence(): how strongly the question's words appear in
//            the best-matching section (lexical search, a saturating curve).
//   meaning  semanticConfidence(): how close the question is in meaning to the
//            best section (pgvector cosine similarity, calibrated to 0-1).
//   blended  blendConfidence(): the % the engine gates on.
//
// Calibrated on real tenant data (scripts/calibrate-confidence.js: questions a
// company's documents answer, on-topic questions they don't, and off-topic ones,
// run through live retrieval):
//   - keyword alone is unreliable on large document sets: off-topic questions
//     scored 33-50% purely from common words appearing somewhere;
//   - meaning separates relevance cleanly: off-topic ≤ ~21% similarity, real
//     questions ~45-78%;
//   - neither separates "answered" from "missing" — an on-topic question with no
//     answer in the documents is still close in meaning. That call is the
//     model's (its no-answer sentinel), never the %.
// So meaning leads the blend and keywords support it; with no meaning score
// (embeddings off or unavailable) the % is the keyword score alone, as before.

// ── Keyword half
//
// A saturating curve: confidence rises toward 1 as the raw lexical score rises,
// without being divided by anything the query itself doesn't control (a
// term-count denominator punished good matches for every filler word). `k` is
// "the score of one fully-matched term" (title weight + body cap + both exact
// bonuses), so one solid match alone lands around 0.5.
function computeConfidence(query, topScore, opts = {}) {
  const { titleWeight = 3, bodyCapPerTerm = 3, exactBonus = 2, saturationK } = opts;
  const terms = tokenize(query);
  if (!terms.length || topScore <= 0) return 0;
  const k = saturationK ?? titleWeight + bodyCapPerTerm + 2 * exactBonus;
  return Math.max(0, Math.min(1, topScore / (topScore + k)));
}

// ── Meaning half

const num = (name, dflt, lo = 0, hi = 1) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= lo && n <= hi ? n : dflt;
};

// Cosine similarity → 0-1. With text-embedding-3-small, unrelated text still
// scores ~0.10-0.21 and a strong match ~0.65-0.78, so similarity is mapped
// linearly from FLOOR (→ 0) to CEIL (→ 1) and clamped.
function semanticCalibration() {
  const floor = num('SEMANTIC_SIMILARITY_FLOOR', 0.2);
  const ceil = num('SEMANTIC_SIMILARITY_CEIL', 0.7);
  return ceil > floor ? { floor, ceil } : { floor: 0.2, ceil: 0.7 };
}

/** @param {number|null|undefined} similarity cosine similarity, 0-1 */
function semanticConfidence(similarity) {
  if (typeof similarity !== 'number' || !Number.isFinite(similarity)) return null;
  const { floor, ceil } = semanticCalibration();
  return Math.max(0, Math.min(1, (similarity - floor) / (ceil - floor)));
}

// Meaning's share of the blend; keywords get the rest.
const semanticWeight = () => num('CONFIDENCE_SEMANTIC_WEIGHT', 0.6);

/**
 * The confidence % the engine gates on.
 *   blended = w × meaning + (1 − w) × keyword        (w = 0.6 by default)
 * Weighted, not "the higher of the two", on purpose:
 *   - common words can't lift an off-topic question (its meaning half is ~0);
 *   - a meaning-only match (no shared keyword) tops out at w (60%), so it must
 *     be a genuinely close match to clear the answer line — a higher bar than a
 *     match that also shares the words. The model still has to find the answer
 *     in the excerpts before the bot answers.
 * Falls back to the keyword score when there is no meaning score.
 * @param {{ lexical: number, similarity?: number|null }} parts
 * @returns {number} 0-1
 */
function blendConfidence({ lexical, similarity = null }) {
  const lex = Math.max(0, Math.min(1, Number(lexical) || 0));
  const sem = semanticConfidence(similarity);
  if (sem == null) return lex;
  const w = semanticWeight();
  return Math.max(0, Math.min(1, w * sem + (1 - w) * lex));
}

// ── The bands the % is read against (one place; env-overridable).
//   ≥ answer line (tenant.minConfidence, 40% default)  the bot may answer,
//                     if the model confirms it from the documents
//   off-topic line … answer line (30-40%)              too weak to answer: hand
//                     off instead of guessing (a knowledge gap, in Improvements)
//   < off-topic line (30%)                             not about the company:
//                     a polite redirect, ignored fully (no handoff, not a gap)
// The off-topic line is only trusted when the meaning half is present: keyword
// scores alone don't separate relevance (see the calibration note above).
const offTopicBelow = () => num('CONFIDENCE_OFF_TOPIC_BELOW', 0.3);

module.exports = { computeConfidence, semanticConfidence, blendConfidence, offTopicBelow, semanticCalibration };
