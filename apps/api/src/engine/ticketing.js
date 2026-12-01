const prisma = require('../lib/prisma');
const { logger } = require('../lib/logger');
const { canFileTicket } = require('../services/recordStream');

// Pillar 4's HITL half: every handoff to a person becomes a ticket instead of
// a message into the void. Opt-in per profile (profile.ticketing truthy) —
// only tenant profiles set this today.
//
// kind: unanswered      below the confidence threshold (confidence is set)
//       outage          every LLM provider failed
//       human_request   the visitor asked for a person
//       demo_request    the visitor asked for a demo or walkthrough
//       contact_request the visitor left an email after a reply that couldn't help
// A visitor's email, left later in the same conversation, is attached by
// attachContact() below (domains/handoffActions.js).
//
// Stream rule (services/recordStream.js): only the SUPPORT bot files tickets,
// and only the kinds with someone to get back to (human_request, demo_request,
// contact_request, support_form). A sales bot's follow-ups are Leads; an
// unanswered / outage / budget miss is a knowledge gap shown in Improvements.
// Callers may keep calling this for every handoff — the rule is applied here,
// once, so no call site can file a ticket into the wrong stream.

/**
 * @param {{ profile: object, query: string, confidence?: number|null, ctx: object,
 *           kind?: string, contactEmail?: string|null, replyEta?: string|null }} params
 *   replyEta: the reply-time message shown to the visitor at escalation (Feature
 *   5, services/escalation.js), stored as a snapshot on the ticket.
 */
// contactNotified: the caller has already sent this contact's confirmation and
// team alert (the Raise-a-ticket form), so services/leads.js ensureSupportContact
// won't send them again when the same email turns up later in the chat.
async function fileSupportTicket({ profile, query, confidence = null, ctx, kind = 'unanswered', contactEmail = null, replyEta = null, visitorName = null, contactPhone = null, source = 'chat', contactNotified = false }) {
  if (!ctx.tenantId) return null; // ticketing requires a tenant to scope the ticket to
  if (ctx.sandbox) return null;   // a dashboard test chat never files a real ticket
  if (!canFileTicket(profile.botType, kind)) return null; // not the Tickets stream (see top)
  try {
    const ticket = await prisma.supportTicket.create({
      data: {
        tenantId: ctx.tenantId,
        query,
        confidence: confidence ?? null,
        kind,
        botType: profile.botType ?? null,
        sessionId: ctx.sessionId ?? null,
        contactEmail,
        // The "Raise a ticket" in-chat form (source 'support_form') carries the
        // visitor's name and phone; an engine-filed ticket leaves them null.
        visitorName: visitorName || null,
        contactPhone: contactPhone || null,
        source: source || 'chat',
        replyEta: replyEta || null,
        contactNotifiedAt: contactNotified ? new Date() : null,
        transcript: ctx.recentTurns || [],
        status: 'open'
      }
    });
    // Mirror the escalation into the tenant's helpdesk, if one is connected
    // (Feature 5). Fire-and-forget and defensive: a down or unconfigured
    // helpdesk never affects the chat reply or this ticket.
    pushToHelpdesk({ tenantId: ctx.tenantId, ticket, botType: profile.botType });
    // Announce the new ticket to the tenant's outbound integrations (webhooks /
    // Google Sheets, Feature 8). Same fire-and-forget discipline as the helpdesk mirror.
    emitTicketEvent(ctx.tenantId, ticket);
    return ticket;
  } catch (err) {
    logger.error('[ticketing] fileSupportTicket failed:', err.message);
    return null; // never let a logging failure break the chat response
  }
}

// Fire-and-forget integration event (webhooks / Google Sheets, Feature 8).
// Lazily required to avoid a load-time cycle and so the engine stays lean; any
// error (including a module-load error) is swallowed — this is best-effort.
function emitTicketEvent(tenantId, ticket) {
  try {
    const { emitTenantEvent } = require('../services/integrationEvents');
    Promise.resolve(emitTenantEvent(tenantId, 'ticket.created', {
      ticketId: ticket.id, kind: ticket.kind, botType: ticket.botType,
      sessionId: ticket.sessionId, query: ticket.query, contactEmail: ticket.contactEmail || null
    })).catch((err) => logger.warn('[ticketing] integration event failed:', err.message));
  } catch (err) {
    logger.warn('[ticketing] integration events unavailable:', err.message);
  }
}

// Fire-and-forget helpdesk mirror. Required lazily to avoid a load-time cycle
// (helpdeskSync → crm/zohoSync → …) and so the engine stays lean. Any error
// (including a module-load error) is swallowed — this is best-effort.
function pushToHelpdesk(args) {
  try {
    const { createHelpdeskTicket } = require('../services/helpdesk/helpdeskSync');
    Promise.resolve(createHelpdeskTicket(args)).catch((err) =>
      logger.warn('[ticketing] helpdesk push failed:', err.message));
  } catch (err) {
    logger.warn('[ticketing] helpdesk push unavailable:', err.message);
  }
}

/**
 * Puts an email on this conversation's most recent open ticket that has none.
 * @returns {Promise<object|null>} the updated ticket, or null if there wasn't one
 */
async function attachContact({ ctx, contactEmail }) {
  if (!ctx.tenantId || !ctx.sessionId) return null;
  const ticket = await prisma.supportTicket.findFirst({
    // Support tickets only: a legacy sales ticket (filed before the stream rule)
    // must not be revived by an email — that email is a sales Lead now.
    where: { tenantId: ctx.tenantId, sessionId: ctx.sessionId, status: 'open', contactEmail: null, botType: 'support' },
    orderBy: { createdAt: 'desc' }
  });
  if (!ticket) return null;
  const updated = await prisma.supportTicket.update({ where: { id: ticket.id }, data: { contactEmail } });
  // Now that we have a contact email, mirror this escalation to the helpdesk if
  // it wasn't pushed already (e.g. Freshdesk, which needs a requester email).
  if (!updated.helpdeskTicketId) pushToHelpdesk({ tenantId: ctx.tenantId, ticket: updated, botType: updated.botType });
  return updated;
}

module.exports = { fileSupportTicket, attachContact };
