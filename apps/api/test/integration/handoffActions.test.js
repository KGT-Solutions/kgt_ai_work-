const { test, describe, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

// Conversational handoffs (domains/handoffActions.js) through the real
// engine and tenant profiles. Prisma is an in-memory store; the LLM is a
// mock that must never be called for a handoff.
//
// Contact details are NOT read out of the chat any more: a handoff just offers
// the in-chat connect form (awaitingContact), and the Lead / SupportTicket is
// created when that form is submitted (services/connectForm.js). So a handoff
// action files no ticket itself — on either bot.

const llmClient = require('../../src/engine/llmClient');
const generateAnswerMock = require('node:test').mock.method(llmClient, 'generateAnswer', async () => ({
  text: 'NO_ANSWER_IN_TENANT_KB', provider: 'mock', model: 'mock-1', usage: { promptTokens: 0, completionTokens: 0 }
}));
const prisma = require('../../src/lib/prisma');
const { getEngineAnswer } = require('../../src/engine/chatEngine');
const { createTenantSupportProfile, createTenantSalesProfile, invalidateTenantKnowledge } = require('../../src/domains/tenantProfile');
const { isHumanRequest, isDemoRequest } = require('../../src/domains/handoffActions');

const TENANT = {
  id: 'tenant-h', slug: 'acme', name: 'Acme', industryLabel: 'Property management', persona: null,
  outOfScopeMessage: 'I want to make sure you get the exact right answer for that, so let me connect you with our team. Would you like to leave your details so we can reach out?',
  minConfidence: 0.3
};

describe('handoff matching', () => {
  test('requests for a person are caught; feature questions about chatting are not', () => {
    for (const msg of ['Can I talk to support team?', 'I want to speak with a human', 'connect me with your team', 'agent', 'Please call me back'])
      assert.ok(isHumanRequest(msg), msg);
    for (const msg of ['How do residents chat with the society manager?', 'Can tenants talk to security from the app?', 'How do I contact support about billing?'])
      assert.ok(!isHumanRequest(msg), msg);
  });

  test('demo and meeting requests are caught; ordinary questions are not', () => {
    for (const msg of ['Can I schedule a demo?', 'do you offer a product tour', 'Book a quick call with sales'])
      assert.ok(isDemoRequest(msg), msg);
    for (const msg of ['How do I book the clubhouse?', 'What does the starter plan cost?'])
      assert.ok(!isDemoRequest(msg), msg);
  });
});

// Stream rule (services/recordStream.js): only the connect form files records —
// the sales form a Lead, the support form a ticket. A handoff action itself
// files nothing (it only offers the form), and a miss on either bot is a
// knowledge gap for Improvements, never a ticket.
describe('handoff flow through the engine', () => {
  let tickets, leads;
  before(() => {
    const matches = (row, where = {}) => Object.entries(where).every(([k, v]) => {
      if (v === null) return row[k] == null;
      if (v && typeof v === 'object' && 'not' in v) return row[k] != v.not; // { not: null }
      return row[k] === v;
    });
    prisma.supportTicket.create = async ({ data }) => { const t = { id: `t${tickets.length + 1}`, createdAt: new Date(Date.now() + tickets.length), ...data }; tickets.push(t); return t; };
    prisma.supportTicket.findFirst = async ({ where }) => [...tickets].reverse().find((t) => matches(t, where)) || null;
    prisma.supportTicket.update = async ({ where, data }) => Object.assign(tickets.find((t) => t.id === where.id), data);
    prisma.lead.findFirst = async ({ where }) => [...leads].reverse().find((l) => matches(l, where)) || null;
    prisma.tenantDocument.findMany = async () => [
      { title: 'Billing', category: 'FAQ', content: '## Paying maintenance\n\nResidents pay maintenance bills from the Payments tab in the resident app using UPI or card.' }
    ];
    prisma.usageLog.create = async () => null;
  });
  beforeEach(() => { tickets = []; leads = []; generateAnswerMock.mock.resetCalls(); invalidateTenantKnowledge(TENANT.id); });

  const support = () => createTenantSupportProfile(TENANT);
  const sales = () => createTenantSalesProfile(TENANT);
  const ask = (profile, query, turns = []) =>
    getEngineAnswer({ profile, query, ctx: { tenantId: TENANT.id, sessionId: 's1', recentTurns: turns } });

  test('sales: a demo request offers the consultancy form and files NO ticket — no LLM call', async () => {
    const r = await ask(sales(), 'Can I schedule a demo?');
    assert.equal(generateAnswerMock.mock.callCount(), 0);
    assert.match(r.answer, /show you how Acme works.*form/is);
    assert.equal(r.handoff, true);
    assert.equal(r.awaitingContact, true, 'awaitingContact is what makes tenantChat offer the Book-consultancy form');
    assert.equal(tickets.length, 0, 'the sales bot files no ticket');
  });

  test('support: a demo request offers the form and files NO ticket — the ticket is made on form submit', async () => {
    const r = await ask(support(), 'Can I schedule a demo?');
    assert.equal(generateAnswerMock.mock.callCount(), 0);
    assert.match(r.answer, /walk you through it.*form/is);
    assert.equal(r.handoff, true);
    assert.equal(r.awaitingContact, true);
    assert.equal(tickets.length, 0, 'no ticket until the connect form is submitted');
  });

  test('support: a request for a person offers the form and files NO ticket', async () => {
    const r = await ask(support(), 'I want to speak with a human');
    assert.equal(generateAnswerMock.mock.callCount(), 0);
    assert.match(r.answer, /connect you with our team.*form/is);
    assert.equal(r.handoff, true);
    assert.equal(r.awaitingContact, true);
    assert.equal(tickets.length, 0);
  });

  test('a support question below the threshold hands off warmly and offers the form — a knowledge gap, not a ticket', async () => {
    const r = await ask(support(), 'zebra quantum saxophone');
    assert.equal(r.answer, TENANT.outOfScopeMessage);
    assert.equal(r.handoff, true);
    assert.equal(r.awaitingContact, true, 'offers the connect form');
    assert.equal(r.missReason, 'no_answer', 'recorded for Improvements');
    assert.equal(typeof r.confidence, 'number');
    assert.equal(tickets.length, 0, 'a knowledge gap files no ticket — only the form does');
  });

  test('an ordinary product question still reaches the knowledge base, not a handoff', async () => {
    await ask(support(), 'How do residents pay maintenance bills in the app?');
    // The first model call answers from the documents (the mock then says "no
    // answer", so a second one writes the contextual reply).
    assert.match(generateAnswerMock.mock.calls[0].arguments[0].userPrompt, /Payments tab/);
    assert.ok(!tickets.some((t) => t.kind === 'human_request' || t.kind === 'demo_request'));
  });

  // `answered` decides what the visitor's confirmation email recaps (services/leads.js).
  test('only a real knowledge-base answer is marked answered — never a handoff, fallback or "no answer"', async () => {
    generateAnswerMock.mock.mockImplementationOnce(async () => ({
      text: 'Residents pay from the Payments tab using UPI or card.', provider: 'mock', model: 'mock-1', usage: { promptTokens: 0, completionTokens: 0 }
    }));
    const answered = await ask(support(), 'How do residents pay maintenance bills in the app?');
    assert.equal(answered.answered, true);
    // A different question (the same one would be served from the answer cache, still answered).
    assert.equal((await ask(support(), 'Can residents pay maintenance bills by card?')).answered, undefined, 'model said NO_ANSWER');
    assert.equal((await ask(sales(), 'Can I schedule a demo?')).answered, undefined, 'handoff action');
    assert.equal((await ask(support(), 'zebra quantum saxophone')).answered, undefined, 'below the gate');
  });
});

describe('small talk', () => {
  const { smallTalkKind } = require('../../src/domains/smallTalk');

  test('greetings, "how are you", thanks, goodbyes and acknowledgements are recognised', () => {
    for (const [msg, kind] of [
      ['Hi', 'greeting'], ['hello there!', 'greeting'], ['Good morning', 'greeting'], ['Howdy', 'greeting'],
      ['Hey, how are you?', 'howAreYou'], ["how's it going", 'howAreYou'],
      ['thanks!', 'thanks'], ['Thank you so much for your help', 'thanks'], ['ok thanks', 'thanks'],
      ['bye', 'goodbye'], ["that's all", 'goodbye'], ['ok', 'acknowledge'], ['got it', 'acknowledge']
    ]) assert.equal(smallTalkKind(msg), kind, msg);
  });

  test('a greeting with a real question is not small talk', () => {
    for (const msg of ['Hi, how do I pay my bill?', 'hello can I add a resident', 'Hey there, what does the app cost?', 'thanks, but the payment still failed'])
      assert.equal(smallTalkKind(msg), null, msg);
  });
});

describe('greetings, offers and contextual replies through the engine', () => {
  let tickets;
  const { acceptBridge } = require('../../src/engine/bridgeReply');
  before(() => {
    prisma.supportTicket.create = async ({ data }) => { tickets.push(data); return data; };
    prisma.supportTicket.findFirst = async () => null;
    prisma.supportTicket.update = async () => null;
  });
  beforeEach(() => { tickets = []; generateAnswerMock.mock.resetCalls(); invalidateTenantKnowledge(TENANT.id); });
  const ask = (profile, query, turns = []) =>
    getEngineAnswer({ profile, query, ctx: { tenantId: TENANT.id, sessionId: 's2', recentTurns: turns } });

  test('"Hi" gets a warm welcome — no LLM call, no ticket, no handoff', async () => {
    const r = await ask(createTenantSupportProfile(TENANT), 'Hi');
    assert.match(r.answer, /^Hello there! Welcome to Acme support/);
    assert.equal(generateAnswerMock.mock.callCount(), 0);
    assert.equal(tickets.length, 0);
    assert.equal(r.handoff, undefined);
    const again = await ask(createTenantSalesProfile(TENANT), 'hello', [{ role: 'assistant', content: 'Hi there…' }]);
    assert.equal(again.answer, 'Hi again! What else would you like to know?');
  });

  test('"yes" to a follow-up offer offers the form; "no thanks" is gracious; both without a new ticket', async () => {
    const offer = [{ role: 'user', content: 'Can I pay in bitcoin?' }, { role: 'assistant', content: 'Would you like me to drop a quick note for our team?' }];
    const yes = await ask(createTenantSupportProfile(TENANT), 'yes please', offer);
    assert.match(yes.answer, /fill in the form/i);
    assert.equal(yes.awaitingContact, true);
    const no = await ask(createTenantSupportProfile(TENANT), 'no thanks', offer);
    assert.match(no.answer, /No problem at all/);
    assert.equal(tickets.length, 0);
  });

  test('without a pending offer, "ok" is just an acknowledgement', async () => {
    const r = await ask(createTenantSupportProfile(TENANT), 'ok', [{ role: 'assistant', content: 'Go to Payments and tap Pay.' }]);
    assert.match(r.answer, /^Great!/);
    assert.equal(r.awaitingContact, undefined);
  });

  test('an unanswerable question gets the contextual reply when it passes the safety checks', async () => {
    const bridge = "It sounds like you'd like to pay your dues in cryptocurrency. I'm your Acme assistant and mostly help " +
      'with using Acme day to day, so would you like me to drop a quick note for our team to follow up with you directly?';
    generateAnswerMock.mock.mockImplementation(async () => ({ text: bridge, provider: 'mock', model: 'mock-1', usage: { promptTokens: 0, completionTokens: 0 } }));
    try {
      const r = await ask(createTenantSupportProfile(TENANT), 'zebra quantum saxophone crypto');
      assert.equal(r.answer, bridge);
      assert.equal(r.handoff, true);
      // Logged for the knowledge-gap list through ChatMessage.missReason (Improvements), not as a ticket.
      assert.equal(r.missReason, 'no_answer');
      assert.equal(tickets.length, 0);
    } finally {
      generateAnswerMock.mock.mockImplementation(async () => ({ text: 'NO_ANSWER_IN_TENANT_KB', provider: 'mock', model: 'mock-1', usage: { promptTokens: 0, completionTokens: 0 } }));
    }
  });

  test('a contextual reply that slips in an answer is discarded for the fixed message', async () => {
    generateAnswerMock.mock.mockImplementation(async () => ({ text: 'Sure! Go to Settings and pay 500 rupees by card. Want our team to follow up?', provider: 'mock', model: 'mock-1', usage: { promptTokens: 0, completionTokens: 0 } }));
    try {
      const r = await ask(createTenantSupportProfile(TENANT), 'zebra quantum saxophone');
      assert.equal(r.answer, TENANT.outOfScopeMessage);
    } finally {
      generateAnswerMock.mock.mockImplementation(async () => ({ text: 'NO_ANSWER_IN_TENANT_KB', provider: 'mock', model: 'mock-1', usage: { promptTokens: 0, completionTokens: 0 } }));
    }
  });

  test('acceptBridge rejects numbers, links, lists, the sentinel, no follow-up offer, and length extremes', () => {
    const ok = "I can see you'd like help with something beyond the app itself. Would you like me to drop a quick note for our team?";
    assert.deepEqual(acceptBridge(ok, { sentinel: 'NO_ANSWER' }), { text: ok, offTopic: false });
    for (const bad of [
      ok.replace('beyond', 'in 2 steps beyond'),
      `${ok} See https://acme.com`,
      `- First, open the app.\n${ok}`,
      `NO_ANSWER ${ok}`,
      "I can see you'd like help with something beyond the app itself, and that's completely understandable.",
      'Shall I note it?',
      `${ok} `.repeat(6)
    ]) assert.equal(acceptBridge(bad, { sentinel: 'NO_ANSWER' }), null, bad.slice(0, 60));
  });

  test('numbers the visitor used may be echoed back; any other number may not', () => {
    const reply = "Pricing for a 200-flat society is something our team can confirm for you. Would you like me to drop a quick note for our team?";
    assert.ok(acceptBridge(reply, { query: 'How much for 200 flats?' }));
    assert.equal(acceptBridge(reply, { query: 'How much for my society?' }), null);
  });

  test('an off-topic message gets a kind redirect: no follow-up offer needed, no handoff, no ticket', async () => {
    const redirect = "That one's outside what I can help with here, but I'd be glad to help with anything about using Acme.";
    generateAnswerMock.mock.mockImplementation(async () => ({ text: `OFF_TOPIC: ${redirect}`, provider: 'mock', model: 'mock-1', usage: { promptTokens: 0, completionTokens: 0 } }));
    try {
      const r = await ask(createTenantSupportProfile(TENANT), 'What is the capital of France?');
      assert.equal(r.answer, redirect, 'the marker is stripped');
      assert.equal(r.handoff, undefined);
      assert.equal(r.awaitingContact, undefined);
      assert.equal(tickets.length, 0);
    } finally {
      generateAnswerMock.mock.mockImplementation(async () => ({ text: 'NO_ANSWER_IN_TENANT_KB', provider: 'mock', model: 'mock-1', usage: { promptTokens: 0, completionTokens: 0 } }));
    }
  });
});
