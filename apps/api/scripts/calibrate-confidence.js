#!/usr/bin/env node
// Measures where the two halves of the confidence % (engine/confidence.js)
// actually fall for a company's own documents, so the thresholds are set from
// evidence rather than guessed. Read-only: no chat turn, no record, no email.
//
//   node scripts/calibrate-confidence.js --tenant=<slug> [--samples=12] [--bot=support|sales]
//   In Docker: docker exec <api> node scripts/calibrate-confidence.js --tenant=<slug>
//
// Three question groups, each run through the bot's REAL retrieval (same
// profile, scoping, weights and hybrid search as a live turn):
//   answerable  the AI writes one question per sampled document section that
//               the section answers, deliberately worded differently from it
//               (visitors rarely use the document's own words)
//   missing     the AI writes on-topic questions for this business that the
//               document titles don't cover (a knowledge gap)
//   offtopic    a fixed set unrelated to any business
// For each: the keyword confidence (computeConfidence on the top raw score)
// and the top cosine similarity; then per-group percentiles. LLM calls use the
// platform's configured provider (a few small prompts).
require('dotenv').config();
const prisma = require('../src/lib/prisma');
const { createTenantSupportProfile, createTenantSalesProfile } = require('../src/domains/tenantProfile');
const { retrieveHybrid } = require('../src/engine/hybridRetriever');
const { computeConfidence, blendConfidence } = require('../src/engine/confidence');
const { generateAnswer } = require('../src/engine/llmClient');

const arg = (name, dflt) => (process.argv.find((a) => a.startsWith(`--${name}=`)) || '').slice(name.length + 3) || dflt;
const SLUG = arg('tenant');
const SAMPLES = Math.max(4, Math.min(40, Number(arg('samples', 12)) || 12));
const BOT = arg('bot', 'support') === 'sales' ? 'sales' : 'support';

const OFF_TOPIC = [
  'Who won the cricket world cup in 2011?', 'What is the capital of France?', 'Can you write me a poem about the moon?',
  'How do I cook pasta carbonara?', 'What is the square root of 144?', 'Tell me a joke about cats',
  'Who is the president of the United States?', 'How far is Mars from Earth?', 'What is the best football club in Europe?',
  'Translate good morning into Spanish'
];

const lines = (text) => String(text || '').split('\n').map((l) => l.replace(/^\s*(\d+[.)]|[-*•])\s*/, '').trim()).filter((l) => l.length > 8 && l.endsWith('?'));

async function ask(systemPrompt, userPrompt) {
  const { text } = await generateAnswer({ systemPrompt, userPrompt });
  return text;
}

function pct(list, p) {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.round((p / 100) * (s.length - 1))))];
}
const fmt = (n) => (n == null ? '  — ' : `${Math.round(n * 100)}%`.padStart(4));

async function main() {
  if (!SLUG) throw new Error('--tenant=<slug> is required');
  const tenant = await prisma.tenant.findUnique({ where: { slug: SLUG } });
  if (!tenant) throw new Error(`no tenant ${SLUG}`);
  const profile = BOT === 'sales' ? createTenantSalesProfile(tenant) : createTenantSupportProfile(tenant);
  const ctx = { tenantId: tenant.id };
  const all = await profile.resolveKnowledge(ctx);
  const chunks = profile.filterChunks ? profile.filterChunks(all, ctx) : all;

  // Sample sections with real content, one per document where possible.
  const byDoc = new Map();
  for (const c of chunks) if ((c.content || '').length > 250 && !byDoc.has(c.documentId)) byDoc.set(c.documentId, c);
  const pool = [...byDoc.values()];
  const sampled = [];
  for (let i = 0; i < SAMPLES && pool.length; i++) sampled.push(pool.splice(Math.floor((i * 7919) % pool.length), 1)[0]);

  const answerable = [];
  for (const c of sampled) {
    // eslint-disable-next-line no-await-in-loop
    const q = lines(await ask(
      'You write realistic customer questions. Reply with ONE question only, ending with "?".',
      `This is a section of a company's help/sales content:\n<section>\n${c.title}\n${c.content.slice(0, 1500)}\n</section>\n` +
      'Write one short question a customer would type into a chat widget that this section answers. ' +
      'Use everyday words a customer would use, NOT the exact wording of the section.'))[0];
    if (q) answerable.push(q);
  }

  const titles = [...new Set(chunks.map((c) => c.title).filter(Boolean))].slice(0, 120);
  const missing = lines(await ask(
    'You write realistic customer questions, one per line, each ending with "?".',
    `A company (${tenant.industryLabel || 'business'}, "${tenant.name}") has documents with these section titles:\n` +
    titles.map((t) => `- ${t}`).join('\n') +
    `\n\nWrite ${Math.max(6, Math.round(SAMPLES * 0.8))} questions a real customer of THIS kind of business might ask that ` +
    'these sections do NOT answer (a topic that is missing). Stay on-topic for the business. One per line.'
  )).slice(0, SAMPLES);

  const groups = { answerable, missing, offtopic: OFF_TOPIC };
  const opts = {
    topK: profile.topK, minScore: profile.minScore, relativeMinScore: profile.relativeMinScore, tenantId: tenant.id,
    chunkWeight: profile.chunkWeight ? (chunk) => profile.chunkWeight(chunk, ctx, '') : undefined
  };

  const stats = {};
  console.log(`\n[calibrate] ${SLUG} · ${BOT} bot · ${chunks.length} chunks in scope`);
  for (const [group, questions] of Object.entries(groups)) {
    stats[group] = { lex: [], sim: [], blend: [] };
    console.log(`\n── ${group} (${questions.length})          keyword  meaning  blended`);
    for (const q of questions) {
      // eslint-disable-next-line no-await-in-loop
      const ranked = await retrieveHybrid(q, chunks, opts);
      const raw = ranked.length ? Math.max(...ranked.map((r) => r.rawScore ?? r.score)) : 0;
      const lex = ranked.length ? computeConfidence(q, raw) : 0;
      const sims = ranked.map((r) => r.semanticScore).filter((s) => typeof s === 'number');
      const sim = sims.length ? Math.max(...sims) : null;
      const blend = blendConfidence ? blendConfidence({ lexical: lex, similarity: sim, keywordMatch: raw > 0 }) : null;
      stats[group].lex.push(lex);
      if (sim != null) stats[group].sim.push(sim);
      if (blend != null) stats[group].blend.push(blend);
      console.log(`   ${fmt(lex)}   ${fmt(sim)}   ${fmt(blend)}   ${q.slice(0, 70)}`);
    }
  }

  console.log('\n── summary            p10   p25  median  p75   p90');
  for (const [group, s] of Object.entries(stats)) {
    for (const [label, list] of [['keyword', s.lex], ['meaning', s.sim], ['blended', s.blend]]) {
      if (!list.length) continue;
      console.log(`   ${group.padEnd(10)} ${label.padEnd(8)} ${[10, 25, 50, 75, 90].map((p) => fmt(pct(list, p))).join('  ')}`);
    }
  }
  console.log(`\n[calibrate] JSON ${JSON.stringify(stats)}`);
}

// Exit explicitly: the app modules this loads (LLM client, shared store,
// caches) keep timers/connections open, so the process would otherwise sit
// idle forever after printing — and `… | tail` would never show the result.
main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(async () => {
    await prisma.$disconnect().catch(() => {});
    process.exit(process.exitCode || 0);
  });
