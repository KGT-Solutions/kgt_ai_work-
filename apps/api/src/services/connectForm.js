const prisma = require('../lib/prisma');
const { logger } = require('../lib/logger');
const { captureLead, confirmTicketContact, recentTurnsFor } = require('./leads');
const { notifyTicketFiled } = require('./teamAlerts');
const { syncTicketToCrm } = require('./crm/crmContact');
const { fileSupportTicket } = require('../engine/ticketing');
const { isBotDeployed, noteUndeployedBot, UNAVAILABLE_MESSAGE } = require('./botAccess');

// The in-chat "connect" form the widget shows when the bot hands off: "Book
// consultancy" on the sales bot, "Raise a ticket" on the support bot. It
// collects the visitor's name, email, phone and what they need, then:
//   sales   → a Lead (source 'consultancy_form') — confirmation email, team
//             alert, CRM contact sync and webhooks/Sheets, exactly as an email
//             left in chat (services/leads.js captureLead).
//   support → a SupportTicket (kind + source 'support_form') — helpdesk mirror
//             and webhooks/Sheets (engine/ticketing.js fileSupportTicket).
// A dashboard sandbox submission writes nothing (sandbox true), so an owner can
// test the form without creating real records — the same rule the chat path uses.

const BOT_TYPES = ['sales', 'support'];
const MAX = { name: 120, email: 254, phone: 40, message: 2000, sessionId: 64 };

// The form the widget renders per bot. The sales bot books a consultation; the
// support bot raises a ticket. One definition, used both to render the form
// (buildConnectForm → the chat response's `form` directive) and, loosely, to
// validate a submission (parseForm). Titles are fixed copy; the widget styles
// the title with a light border.
const FORM_DEFS = {
  sales: { kind: 'consultancy', title: 'Book consultancy', submitLabel: 'Book consultancy', messageLabel: 'What would you like to discuss?' },
  support: { kind: 'ticket', title: 'Raise a ticket', submitLabel: 'Raise a ticket', messageLabel: 'What do you need help with?' }
};

/**
 * The `form` directive for a chat response: what the widget needs to render the
 * connect form for this bot. The form carries no separate public "reach us
 * directly" address: the visitor's confirmation goes from the tenant's own mail
 * (SMTP/OAuth), and the team alert from the KGT platform mailbox with the
 * visitor as Reply-To (services/teamAlerts.js send()).
 * @param {{ botType: string }} params
 */
function buildConnectForm({ botType }) {
  const def = FORM_DEFS[botType] || FORM_DEFS.support;
  return {
    kind: def.kind,
    botType,
    title: def.title,
    submitLabel: def.submitLabel,
    fields: [
      { name: 'name', label: 'Name', type: 'text', required: false },
      { name: 'email', label: 'Email', type: 'email', required: true },
      { name: 'phone', label: 'Phone', type: 'tel', required: false },
      { name: 'message', label: def.messageLabel, type: 'textarea', required: true }
    ]
  };
}
// Pragmatic address check: one @, a dot in the domain, no spaces. The real
// validation is that a reply/confirmation can reach it.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

class ConnectFormError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.name = 'ConnectFormError';
    this.statusCode = statusCode;
  }
}

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Validates and normalizes the raw request body. Throws ConnectFormError on bad input. */
function parseForm(body = {}) {
  const botType = str(body.botType || body.bot, 10).toLowerCase();
  if (!BOT_TYPES.includes(botType)) throw new ConnectFormError('botType must be "sales" or "support"');

  const email = str(body.email, MAX.email).toLowerCase();
  if (!email) throw new ConnectFormError('Email is required');
  if (!EMAIL_RE.test(email)) throw new ConnectFormError('Enter a valid email address');

  const message = str(body.message || body.requirement, MAX.message);
  if (!message) throw new ConnectFormError('Tell us what you need');

  return {
    botType,
    email,
    message,
    name: str(body.name, MAX.name) || null,
    phone: str(body.phone, MAX.phone) || null,
    sessionId: str(body.sessionId, MAX.sessionId) || null
  };
}

/**
 * The sessionId the widget sent, kept only if it is a conversation of THIS
 * tenant with THIS bot. The browser supplies it, so it is never trusted as is:
 * an unknown or foreign id would attach the record (and its transcript and the
 * confirmation's recap) to someone else's chat. Not found → null: the record is
 * still saved, just without a conversation.
 */
async function verifiedSessionId(tenant, sessionId, botType) {
  if (!sessionId) return null;
  const session = await prisma.chatSession.findFirst({
    where: { id: sessionId, tenantId: tenant.id }, select: { id: true, botType: true }
  });
  if (!session || (session.botType && session.botType !== botType)) {
    logger.warn(`[connectForm] ignored a sessionId that is not a ${botType} conversation of tenant ${tenant.slug || tenant.id}`);
    return null;
  }
  return session.id;
}

/**
 * @param {{ tenant: object, body: object, sandbox?: boolean }} params
 * @returns {Promise<{ ok: true, kind: 'consultancy'|'ticket', sandbox: boolean }>}
 */
async function submitConnectForm({ tenant, body, sandbox = false }) {
  const form = parseForm(body);
  const kind = form.botType === 'sales' ? 'consultancy' : 'ticket';

  // A test chat leaves no trace, exactly like the sandbox chat/ticket paths.
  if (sandbox) return { ok: true, kind, sandbox: true };

  // A bot the company doesn't deploy takes no Lead or Ticket (services/botAccess.js).
  if (!isBotDeployed(tenant, form.botType)) {
    noteUndeployedBot(tenant, form.botType, 'form');
    throw new ConnectFormError(UNAVAILABLE_MESSAGE, 403);
  }

  try {
    const sessionId = await verifiedSessionId(tenant, form.sessionId, form.botType);
    // Every submitted form gets the visitor "thank you" from the company's own
    // mailbox (Email section), chat before it or not. The form is public, so
    // the anti-spam guards in services/leads.js still apply: one confirmation
    // per address per cooldown window and a per-company daily cap; with no
    // company mailbox set up, none is sent (never from KGT's mailbox).
    if (form.botType === 'sales') {
      await captureLead({
        tenant, botType: 'sales', sessionId, email: form.email,
        name: form.name, phone: form.phone, message: form.message, source: 'consultancy_form',
        confirm: true
      });
    } else {
      const ticket = await fileSupportTicket({
        profile: { botType: 'support' },
        // The chat that led to the form, so whoever picks the ticket up has the context.
        ctx: { tenantId: tenant.id, sessionId, sandbox: false, recentTurns: await recentTurnsFor(tenant.id, sessionId) },
        query: form.message, kind: 'support_form', contactEmail: form.email,
        visitorName: form.name, contactPhone: form.phone, source: 'support_form'
      });
      // fileSupportTicket swallows its own DB errors and returns null; with a
      // tenant and no sandbox, null means the write failed — surface it so the
      // visitor isn't told "submitted" when nothing was saved. A double click or
      // two tabs don't fail here: the partial unique index makes the second
      // submission adopt the first ticket (engine/ticketing.js).
      if (!ticket) throw new ConnectFormError('Could not raise your ticket — please try again.', 500);
      // Fire the confirmation, team alert and CRM push exactly once per ticket,
      // claimed atomically through contactNotifiedAt — the same guard
      // services/leads.js ensureSupportContact uses. Two submissions that
      // adopted the same ticket, a later email left in the chat, or two API
      // replicas racing all get count 0 here and send nothing; claiming it also
      // stops a later chat email repeating them.
      const claimed = await prisma.supportTicket.updateMany({
        where: { id: ticket.id, contactNotifiedAt: null }, data: { contactNotifiedAt: new Date() }
      });
      if (claimed.count === 0) return { ok: true, kind, sandbox: false };
      // Mirror the sales path (captureLead already alerts + confirms): tell the
      // team (hourly-capped in teamAlerts.js), and send the visitor the support
      // "request registered" email from the company mailbox — at
      // most one per address per cooldown window and within the tenant's daily
      // cap (services/leads.js), so the form can't flood a stranger's inbox.
      // Both fire-and-forget and never throw into the response.
      notifyTicketFiled({ tenant, ticket, botType: 'support' });
      confirmTicketContact({ tenant, ticket, email: form.email, sessionId });
      // Also add the visitor to the tenant's CRM as a contact (no Lead row —
      // the ticket stays a ticket). Fire-and-forget; a CRM problem never throws.
      syncTicketToCrm({ tenant, ticket });
    }
  } catch (err) {
    if (err instanceof ConnectFormError) throw err;
    logger.error(`[connectForm] ${kind} submission failed (tenant ${tenant.slug || tenant.id}): ${err.message}`);
    throw new ConnectFormError('Something went wrong — please try again.', 500);
  }

  return { ok: true, kind, sandbox: false };
}

module.exports = { submitConnectForm, buildConnectForm, parseForm, ConnectFormError };
