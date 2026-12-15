const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const { decideFormOffer, offerSource } = require('../../src/engine/formGate');
const { hasBuyingIntent } = require('../../src/engine/salesIntent');

// The form gate decides WHEN the connect form surfaces. These exercise the pure
// decision directly; tenantChat wiring is covered by the integration suite.

// Shapes the engine produces, named for readability.
const explicitAsk = { handoff: true, awaitingContact: true }; // "talk to a human" action — no missReason
const knowledgeGap = { handoff: true, awaitingContact: true, missReason: 'no_answer' };
const outage = { handoff: true, missReason: 'outage' };
const budget = { handoff: true, awaitingContact: true, missReason: 'budget' };
const offTopic = { offTopic: true, missReason: 'off_topic' };
const plainAnswer = { answered: true };

describe('formGate.offerSource', () => {
  test('classifies each engine reply', () => {
    assert.equal(offerSource(explicitAsk), 'explicit');
    assert.equal(offerSource(knowledgeGap), 'gap');
    assert.equal(offerSource(outage), 'service');
    assert.equal(offerSource(budget), 'service');
    assert.equal(offerSource(offTopic), null);
    assert.equal(offerSource(plainAnswer), null);
    assert.equal(offerSource(null), null);
  });
});

describe('formGate: hard triggers open immediately', () => {
  test('an explicit human/demo ask offers the form on turn one, before any engagement', () => {
    const d = decideFormOffer({ reply: explicitAsk, botType: 'support', priorUserTurns: 0 });
    assert.equal(d.offer, true);
    assert.equal(d.source, 'explicit');
  });

  test('an outage or budget fallback offers the form immediately', () => {
    assert.equal(decideFormOffer({ reply: outage, botType: 'support', priorUserTurns: 0 }).offer, true);
    assert.equal(decideFormOffer({ reply: budget, botType: 'sales', priorUserTurns: 0 }).offer, true);
  });

  test('a hard trigger ignores the already-offered guard — a visitor may ask again', () => {
    const d = decideFormOffer({ reply: explicitAsk, botType: 'support', priorUserTurns: 5, alreadyOffered: true });
    assert.equal(d.offer, true);
  });
});

describe('formGate: the sandbox never captures', () => {
  test('a dashboard test chat is refused even on an explicit ask', () => {
    const d = decideFormOffer({ reply: explicitAsk, sandbox: true, botType: 'support', priorUserTurns: 9 });
    assert.equal(d.offer, false);
    assert.equal(d.reason, 'sandbox');
  });
});

describe('formGate: a knowledge gap waits for the 2nd miss', () => {
  test('the first on-topic miss converses — no form', () => {
    const d = decideFormOffer({ reply: knowledgeGap, botType: 'support', priorUserTurns: 3, priorGapMisses: 0 });
    assert.equal(d.offer, false);
    assert.equal(d.reason, 'gap_first_miss');
  });

  test('the second on-topic miss offers the form', () => {
    const d = decideFormOffer({ reply: knowledgeGap, botType: 'support', priorUserTurns: 3, priorGapMisses: 1 });
    assert.equal(d.offer, true);
    assert.equal(d.source, 'gap');
  });

  test('never at the very start, even on a 2nd miss, before minimum engagement', () => {
    const d = decideFormOffer({ reply: knowledgeGap, botType: 'support', priorUserTurns: 1, priorGapMisses: 1 });
    assert.equal(d.offer, false);
    assert.equal(d.reason, 'too_early');
  });

  test('once auto-offered, a later gap does not nag again', () => {
    const d = decideFormOffer({ reply: knowledgeGap, botType: 'support', priorUserTurns: 6, priorGapMisses: 3, alreadyOffered: true });
    assert.equal(d.offer, false);
    assert.equal(d.reason, 'already_offered');
  });
});

describe('formGate: buying intent on the sales bot', () => {
  test('a warmed-up sales visitor with buying intent is offered the form on an answered turn', () => {
    const d = decideFormOffer({ reply: plainAnswer, botType: 'sales', priorUserTurns: 3, buyingIntent: true });
    assert.equal(d.offer, true);
    assert.equal(d.source, 'buying_intent');
  });

  test('support never acts on buying intent — a support visitor is not buying', () => {
    const d = decideFormOffer({ reply: plainAnswer, botType: 'support', priorUserTurns: 3, buyingIntent: true });
    assert.equal(d.offer, false);
  });

  test('buying intent still waits for minimum engagement', () => {
    const d = decideFormOffer({ reply: plainAnswer, botType: 'sales', priorUserTurns: 1, buyingIntent: true });
    assert.equal(d.offer, false);
    assert.equal(d.reason, 'too_early');
  });

  test('an ordinary answer with no buying signal never offers', () => {
    assert.equal(decideFormOffer({ reply: plainAnswer, botType: 'sales', priorUserTurns: 5, buyingIntent: false }).offer, false);
  });
});

describe('salesIntent.hasBuyingIntent', () => {
  test('catches concrete buying signals', () => {
    for (const q of [
      'how much is the Pro plan?', 'what does it cost', 'I want to buy', 'ready to purchase',
      'can I get a quote', 'how do I subscribe', 'pricing please', 'I want to upgrade',
      'is there a free trial', 'interested in your product'
    ]) assert.equal(hasBuyingIntent(q), true, q);
  });

  test('ignores plain browsing and empty input', () => {
    for (const q of ['what do you do?', 'where are you based', 'tell me about your company', '', null, undefined]) {
      assert.equal(hasBuyingIntent(q), false, String(q));
    }
  });
});
