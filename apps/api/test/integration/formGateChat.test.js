// The form gate, as a real chat turn uses it (services/tenantChat.js +
// engine/formGate.js). The engine decides whether a reply invites contact; the
// gate decides whether a connect form actually surfaces this turn, so the form
// is earned by the conversation instead of popping up at the start or on every
// miss. Capture stays form-only — this suite only pins WHEN the form shows.
//
// The engine is injected (chatEngine.getEngineAnswer is replaced before
// tenantChat is required — same load-order rule as imageGuardrailChat.test.js),
// so each test hands the turn an exact engine result and asserts on `form`.

const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret';

const chatEngine = require('../../src/engine/chatEngine');
const catalogIngest = require('../../src/services/catalogIngest');
const leads = require('../../src/services/leads');
const chatSessions = require('../../src/services/chatSessions');
const teamAlerts = require('../../src/services/teamAlerts');

// The result the engine returns for the next turn; each test sets it.
let nextResult = null;
chatEngine.getEngineAnswer = async () => nextResult;
catalogIngest.matchCatalogProducts = async () => [];
leads.trackLeadActivity = async () => {};
chatSessions.recordTurn = async () => {};
teamAlerts.notifyIfNeedsAttention = () => {};

const prisma = require('../../src/lib/prisma');
const { resetStore } = require('../../src/lib/sharedStore');
const { runTenantChat } = require('../../src/services/tenantChat');

const TENANT = { id: 't-gate', slug: 'acme', name: 'Acme', active: true };

// Engine result shapes.
const answered = (answer = 'Here you go.') => ({ answer, confidence: 0.8, answered: true, offTopic: false });
const gap = () => ({ answer: "I couldn't find that — our team can help.", handoff: true, awaitingContact: true, missReason: 'no_answer', confidence: 0.2 });
const explicit = () => ({ answer: 'Of course — fill in the form below.', handoff: true, awaitingContact: true });
const outage = () => ({ answer: 'Trouble answering right now.', handoff: true, missReason: 'outage', confidence: 0.2 });

let messages;

beforeEach(() => {
  resetStore();
  messages = [];
  // One reused conversation per test; botType is set per run so the session is
  // adopted rather than replaced (services/tenantChat.js session scoping).
  prisma.chatSession = {
    findFirst: async ({ where }) => ({ id: where.id, tenantId: TENANT.id, messageCount: messages.length }),
    create: async ({ data }) => ({ id: 's1', tenantId: TENANT.id, ...data }),
    update: async ({ data }) => ({ id: 's1', tenantId: TENANT.id, ...data })
  };
  prisma.chatMessage = {
    // Honour the role filter so askedRows (prior USER turns) drives engagement.
    findMany: async ({ where, take }) => {
      const rows = messages.filter((m) => m.sessionId === where.sessionId && (!where.role || m.role === where.role));
      return [...rows].reverse().slice(0, take);
    },
    createMany: async ({ data }) => { for (const m of data) messages.push({ ...m, createdAt: new Date(Date.now() + messages.length) }); return { count: data.length }; },
    count: async () => 0
  };
  prisma.tenantFaq = { findUnique: async () => null };
  prisma.tenantDocument = { findMany: async () => [] };
  prisma.tenantInstruction = { findUnique: async () => null };
  prisma.tenantEmailSettings = { findUnique: async () => null };
  prisma.tenantSmtpConfig = { findUnique: async () => null }; // no company mailbox (services/teamAlerts.js)
});

// Drive one turn on the reused session s1.
async function turn(result, { botType = 'support', query = 'a question' } = {}) {
  nextResult = result;
  return runTenantChat({ tenant: TENANT, body: { query, botType, sessionId: 's1' } });
}

describe('form gate: a knowledge gap is earned, not instant', () => {
  test('the first on-topic miss shows no form, even once engaged', async () => {
    await turn(answered());       // turn 1
    await turn(answered());       // turn 2 — now engaged (2 prior user turns)
    const r = await turn(gap());  // turn 3: first miss
    assert.equal(r.form, undefined, 'the first miss converses, it does not pop a form');
    assert.ok(r.followUps, 'and it keeps suggesting questions');
    // With no form surfacing, the reply must not dangle a "shall I drop a note?"
    // promise — it swaps to a gap-neutral retry line instead.
    assert.match(r.answer, /rephrasing it/i, 'a held-back gap reads as a retry, not a form promise');
  });

  test('the second on-topic miss shows the form', async () => {
    await turn(answered());
    await turn(answered());
    await turn(gap());            // first miss (no form)
    const r = await turn(gap());  // second miss
    assert.ok(r.form, 'the second miss earns the form');
    assert.equal(r.form.botType, 'support');
  });

  test('a miss at the very start never shows the form', async () => {
    const r = await turn(gap());  // turn 1, no engagement
    assert.equal(r.form, undefined);
  });

  test('once offered, a later miss does not nag again', async () => {
    await turn(answered());
    await turn(answered());
    await turn(gap());            // first miss
    await turn(gap());            // second miss → offered
    const r = await turn(gap());  // third miss
    assert.equal(r.form, undefined, 'the bot offers on its own only once per conversation');
  });
});

describe('form gate: hard triggers open immediately', () => {
  test('an explicit human/demo ask shows the form on turn one', async () => {
    const r = await turn(explicit());
    assert.ok(r.form, 'the visitor asked — honour it right away');
  });

  test('an outage shows the form on turn one', async () => {
    const r = await turn(outage());
    assert.ok(r.form);
  });
});

describe('form gate: buying intent on the sales bot', () => {
  test('a warmed-up sales visitor with buying intent is offered the form on an answered turn', async () => {
    await turn(answered(), { botType: 'sales', query: 'what do you sell' });
    await turn(answered(), { botType: 'sales', query: 'tell me more' });
    const r = await turn(answered('The Pro plan is $29/mo.'), { botType: 'sales', query: 'how much is the pro plan?' });
    assert.ok(r.form, 'a buying signal once warmed up earns the form');
    assert.equal(r.form.botType, 'sales');
    assert.match(r.answer, /form/i, 'and the reply carries a one-line offer above the card');
  });

  test('buying intent at the very start does not open the form', async () => {
    const r = await turn(answered('The Pro plan is $29/mo.'), { botType: 'sales', query: 'how much is the pro plan?' });
    assert.equal(r.form, undefined);
  });

  test('a plain answer with no buying signal shows no form', async () => {
    await turn(answered(), { botType: 'sales' });
    await turn(answered(), { botType: 'sales' });
    const r = await turn(answered(), { botType: 'sales', query: 'where are you based?' });
    assert.equal(r.form, undefined);
  });
});
