const { registerAction } = require('../engine/actionRegistry');
const { matchTriggerKeyword } = require('../services/escalation');

// Conversational handoffs for both tenant bots, answered before retrieval
// (engine/actionRegistry.js) so they never fall into a "can't find that"
// reply: a request for a person or a demo is an intent to act on, not a
// question for the knowledge base.
//
//   handoff.human  "can I talk to someone?": offer the connect form
//   handoff.demo   "can I book a demo?": same, as a consultation/demo
//   handoff.reply  a "yes" to the bot's follow-up offer: offer the form
//
// Contact details are captured in ONE place only — the in-chat connect form
// ("Book consultancy" / "Raise a ticket", services/connectForm.js). These
// actions never read an email out of the chat text; they set awaitingContact,
// which is what makes services/tenantChat.js render the form under the reply.
// The record (Lead or SupportTicket) is created when that form is submitted.
//
// Matching is deliberately narrow. These run before the knowledge base, so a
// false positive would hide a real answer — "how do residents chat with the
// society manager?" is a feature question, not a request for a person.
// Wording comes from the profile (profile.handoffCopy), so each bot keeps
// its own voice.

const MAX_MESSAGE_LEN = 200; // anything longer is a question, not a handoff request

const HUMAN_PATTERNS = [
  // talk / speak / chat / connect + to/with + a person
  /\b(?:talk|speak|chat|connect(?: me)?|get in touch)\s+(?:to|with)\s+(?:a\s+|an\s+|your\s+|the\s+)?(?:real\s+|actual\s+|live\s+)?(?:human|person|agent|representative|rep|someone|somebody|support team|customer (?:support|service)|sales(?: team)?|your team|team member)\b/i,
  /\b(?:human|live|real)\s+(?:agent|person|support|being|representative)\b/i,
  /\b(?:call me(?: back)?|(?:request|need|want|get)\s+a\s+call\s*back)\b/i,
  /^\s*(?:human|agent|representative|operator|real person|live agent|talk to (?:a )?human)\s*[.!?]*\s*$/i
];

const DEMO_PATTERNS = [
  /\b(?:demo|demonstration|walk-?through|product tour)\b/i,
  /\b(?:book|schedule|set up|arrange)\s+(?:a\s+|an\s+)?(?:quick\s+|short\s+)?(?:call|meeting|consultation|sales call)\b/i
];

// A short yes / no to the bot's offer of a follow-up ("Would you like me to
// drop a quick note for our team?").
const YES = /^\s*(?:yes|yeah|yep|yup|sure|ok(?:ay)?|please|please do|yes please|sure thing|that would be (?:great|helpful|nice)|sounds good|go ahead|absolutely|of course|definitely)(?:[\s,!.]+(?:please|thanks|thank you))?[\s!.]*$/i;
const NO = /^\s*(?:no|nope|nah|no thanks|no thank you|not now|not right now|maybe later|i'?m good|all good|it'?s fine|that'?s ok(?:ay)?)[\s,!.]*(?:thanks|thank you)?[\s!.]*$/i;
// The bot's last reply offered a follow-up, so a bare "yes" answers it.
const OFFERED_FOLLOW_UP = /\b(?:e-?mail|note for (?:our|the) team|follow up|reach out|form)\b/i;

const isShort = (query) => String(query || '').length <= MAX_MESSAGE_LEN;
const lastBotTurn = (ctx) => [...(ctx.recentTurns || [])].reverse().find((t) => t.role === 'assistant')?.content || '';
const offerPending = (ctx) => OFFERED_FOLLOW_UP.test(lastBotTurn(ctx));

const isHumanRequest = (query) => isShort(query) && HUMAN_PATTERNS.some((re) => re.test(query));
const isDemoRequest = (query) => isShort(query) && DEMO_PATTERNS.some((re) => re.test(query));

// The per-tenant reply-ETA sentence for this turn (Feature 5), precomputed in
// services/tenantChat.js and carried on ctx. Empty when the tenant hasn't set
// business hours, so the stock "never promise a time" copy is unchanged.
const etaFor = (ctx) => String(ctx?.escalation?.etaSentence || '').trim();

// Append the reply ETA to a handoff answer, so a visitor who's just been handed
// off is told when to expect a reply. No-op when no ETA is configured.
function withEta(answer, ctx) {
  const eta = etaFor(ctx);
  return eta ? `${answer} ${eta}` : answer;
}

// A request for a person or a demo: offer the connect form. Nothing is filed
// here — the Lead/SupportTicket is created when the visitor submits the form
// (services/connectForm.js), the single place contact details are captured.
// awaitingContact tells services/tenantChat.js to render the form under this
// reply, on both the sales (Book consultancy) and support (Raise a ticket) bots.
function handleRequest(kind, ctx, profile) {
  const copy = profile.handoffCopy(ctx.language); // in the UI-selected language
  return { answer: withEta(kind === 'demo_request' ? copy.demo : copy.human, ctx), handoff: true, awaitingContact: true };
}

// "Yes" to a follow-up offer: offer the form. "No": a gracious reply that
// leaves the door open.
registerAction('handoff.reply', {
  match: (query, ctx) => isShort(query) && offerPending(ctx) && (YES.test(query) || NO.test(query)),
  run: (query, ctx, profile) => {
    const copy = profile.handoffCopy(ctx.language); // in the UI-selected language
    if (NO.test(query)) return { answer: copy.declined };
    return { answer: withEta(copy.offerForm, ctx), handoff: true, awaitingContact: true };
  }
});

registerAction('handoff.human', {
  match: (query) => isHumanRequest(query),
  run: (query, ctx, profile) => handleRequest('human_request', ctx, profile)
});

// Per-tenant trigger keywords (Feature 5): a tenant can add phrases that route a
// message to a person on top of the built-in detection above — "refund",
// "complaint", "cancel my order". Only matches whole words (escalation.js) and
// only when enabled, so it never hijacks a grounded answer unless the tenant
// asked for that phrase. The keywords + enabled flag ride on ctx from
// services/tenantChat.js; a sandbox test chat carries them too so owners can try it.
// Unlike the built-in human/demo detectors, this is NOT gated on isShort(): a
// tenant keyword is an explicit opt-in, so a detailed complaint that happens to
// run long (e.g. "I've been charged twice and want a refund …") must still escalate.
registerAction('handoff.keyword', {
  match: (query, ctx) => !!ctx?.escalation?.keywordsEnabled
    && !!matchTriggerKeyword(query, ctx.escalation.keywords),
  run: (query, ctx, profile) => handleRequest('human_request', ctx, profile)
});

registerAction('handoff.demo', {
  match: (query) => isDemoRequest(query),
  run: (query, ctx, profile) => handleRequest('demo_request', ctx, profile)
});

// Order matters: a yes/no to an offer first (so "ok" after an offer is a yes,
// not small talk), then greetings and thanks (domains/smallTalk.js), then a
// request for a person (more specific than "demo": "can I talk to someone about
// a demo?" is a person).
require('./smallTalk'); // registers 'smalltalk'
// handoff.keyword sits after the built-in human/demo detection and smalltalk, so
// a plain greeting is still handled first; a configured phrase then routes
// anything else to a person before it falls through to retrieval.
const HANDOFF_ACTIONS = ['handoff.reply', 'smalltalk', 'handoff.human', 'handoff.demo', 'handoff.keyword'];

module.exports = { HANDOFF_ACTIONS, isHumanRequest, isDemoRequest };
