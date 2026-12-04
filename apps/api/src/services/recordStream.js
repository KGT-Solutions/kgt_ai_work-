// Which dashboard stream a bot's follow-up records belong to — the ONE place
// that decides it, so Leads and Tickets can never mix.
//
//   sales   bot → Leads    (Book consultancy form, an email left in chat)
//   support bot → Tickets  (Raise a ticket form, "I want a person", demo
//                           request, an email left in chat)
//
// A question the bot couldn't answer is neither: it's a knowledge gap, shown
// for BOTH bots in Improvements (derived from ChatMessage, not from a record
// here). So an unanswered / outage / budget handoff files no ticket; only a
// support conversation with someone to get back to does.
//
// Enforced in three layers (creation, the read endpoints, the UI), all of them
// asking this module, so one missed call site can't leak a record across.

const STREAMS = { sales: 'leads', support: 'tickets' };

// Ticket kinds that mean "a person must get back to this visitor". The
// knowledge-gap kinds (unanswered, outage, budget) are deliberately absent:
// those live in Improvements only, never as tickets.
const SUPPORT_TICKET_KINDS = new Set(['human_request', 'demo_request', 'contact_request', 'support_form']);

/** @returns {'leads'|'tickets'|null} null for an unknown bot type */
function streamFor(botType) {
  return STREAMS[botType] || null;
}

/** Only the sales bot creates Lead rows. */
function canCreateLead(botType) {
  return streamFor(botType) === 'leads';
}

/**
 * Only the support bot files SupportTicket rows, and only for kinds that have
 * someone to get back to.
 */
function canFileTicket(botType, kind) {
  return streamFor(botType) === 'tickets' && SUPPORT_TICKET_KINDS.has(kind);
}

// The botType each dashboard list is scoped to — used by the read endpoints so
// legacy rows filed before this rule (support leads, sales tickets) stay out.
const LEADS_BOT_TYPE = 'sales';
const TICKETS_BOT_TYPE = 'support';

module.exports = {
  streamFor,
  canCreateLead,
  canFileTicket,
  SUPPORT_TICKET_KINDS,
  LEADS_BOT_TYPE,
  TICKETS_BOT_TYPE
};
