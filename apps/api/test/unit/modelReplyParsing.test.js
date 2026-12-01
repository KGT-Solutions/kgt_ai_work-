const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseModelReply, buildUserPrompt } = require('../../src/engine/promptBuilder');
const { createTenantSupportProfile, createTenantSalesProfile, SALES_SENTINEL } = require('../../src/domains/tenantProfile');

// How the engine reads a model reply. The shapes below are real replies seen
// in a gap probe on a live tenant (2026-12-01), where the old exact-match
// check showed the raw code to a visitor and recorded no miss.
const SUPPORT = 'NO_ANSWER_IN_TENANT_KB';

test('the sentinel alone is no answer', () => {
  const r = parseModelReply(SUPPORT, 3, SUPPORT);
  assert.equal(r.noAnswer, true);
  assert.equal(r.answerText, '');
});

test('the sentinel with punctuation or a trailing word is still no answer', () => {
  for (const raw of [`${SUPPORT}.`, `${SUPPORT}\n`, `"${SUPPORT}"`, `Sorry — ${SUPPORT}`]) {
    assert.equal(parseModelReply(raw, 3, SUPPORT).noAnswer, true, raw);
  }
});

test('the sentinel written as the source line (seen live) is no answer, and the code never reaches the visitor', () => {
  const raw = "I'm sorry, but I can't confirm whether our whey protein is safe to take during pregnancy. " +
    'Would you like our team to follow up on this?\n\nSOURCE_EXCERPT: NO_ANSWER_IN_TENANT_KB';
  const r = parseModelReply(raw, 4, SUPPORT);
  assert.equal(r.noAnswer, true);
  assert.doesNotMatch(r.answerText, /NO_ANSWER|SOURCE_EXCERPT/);
});

test("either bot's code is recognised, whichever profile is asking", () => {
  assert.equal(parseModelReply(SALES_SENTINEL, 2, SUPPORT).noAnswer, true);
  assert.equal(parseModelReply(SUPPORT, 2, SALES_SENTINEL).noAnswer, true);
});

test('a normal answer: cited excerpt read, text clean, no gap', () => {
  const r = parseModelReply('We ship within India only.\nSOURCE_EXCERPT: 2', 3, SUPPORT);
  assert.deepEqual(r, { answerText: 'We ship within India only.', citedIndex: 1, noAnswer: false, missingInfo: null });
});

test('a partial answer: MISSING_INFO is taken off the text and returned, before or after the source line', () => {
  const a = parseModelReply('Our whey is lab tested.\nMISSING_INFO: halal certification\nSOURCE_EXCERPT: 1', 3, SUPPORT);
  assert.equal(a.noAnswer, false);
  assert.equal(a.answerText, 'Our whey is lab tested.');
  assert.equal(a.missingInfo, 'halal certification');
  assert.equal(a.citedIndex, 0);
  const b = parseModelReply('Our whey is lab tested.\nSOURCE_EXCERPT: 1\nMISSING_INFO: halal certification', 3, SUPPORT);
  assert.equal(b.answerText, 'Our whey is lab tested.');
  assert.equal(b.missingInfo, 'halal certification');
  assert.equal(b.citedIndex, 0);
});

test('"MISSING_INFO: none" is not a gap; several lines are joined and capped', () => {
  assert.equal(parseModelReply('Yes.\nMISSING_INFO: none', 1, SUPPORT).missingInfo, null);
  const r = parseModelReply(`Yes.\nMISSING_INFO: sample packs\nmissing_info: ${'x'.repeat(400)}`, 1, SUPPORT);
  assert.match(r.missingInfo, /^sample packs; x+/);
  assert.equal(r.missingInfo.length, 300);
  assert.equal(r.answerText, 'Yes.');
});

test('a reply that is only markers counts as no answer, never an empty message', () => {
  assert.equal(parseModelReply('MISSING_INFO: everything\nSOURCE_EXCERPT: 1', 2, SUPPORT).noAnswer, true);
});

test('both bots are told to name what is missing and not to invent a "we don\'t offer"', () => {
  const tenant = { id: 't1', slug: 'acme', name: 'Acme', industryLabel: 'Retail', minConfidence: 0.4 };
  const ranked = [{ chunk: { title: 'A', content: 'a' } }, { chunk: { title: 'B', content: 'b' } }];
  for (const profile of [createTenantSupportProfile(tenant), createTenantSalesProfile(tenant)]) {
    const prompt = buildUserPrompt(profile, 'Are you halal certified?', ranked);
    assert.match(prompt, /MISSING_INFO:/);
    assert.match(prompt, /Never say the company does not offer/);
    // The citation line stays the final instruction, so it remains the last line of a reply.
    assert.ok(prompt.lastIndexOf('SOURCE_EXCERPT') > prompt.lastIndexOf('MISSING_INFO'));
  }
});
