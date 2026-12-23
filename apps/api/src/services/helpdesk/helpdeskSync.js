const defaultPrisma = require('../../lib/prisma');
const { logger } = require('../../lib/logger');
const { withRetry } = require('../crm/zohoSync');
const {
  createFreshdeskTicket, createZohoDeskTicket
} = require('./helpdeskClient');
const { unseal, recordSyncOutcome, redact } = require('../shared/byokCredentials');

// Mirror an escalated KGT ticket into the tenant's connected helpdesk (Feature
// 5). Started fire-and-forget from engine/ticketing.js and domains/handoffActions
// (once a contact email arrives), so it NEVER throws and NEVER blocks a chat
// turn: a down, misconfigured or unconfigured helpdesk simply leaves the KGT
// ticket as-is and records why in HelpdeskSyncLog. Everything safe-fails.

/** A global kill switch; on by default (a tenant connecting a helpdesk IS the opt-in). */
function helpdeskSyncEnabled() {
  return String(process.env.HELPDESK_SYNC_ENABLED || 'true').trim().toLowerCase() !== 'false';
}

const KIND_LABEL = {
  human_request: 'Visitor asked to talk to a person',
  demo_request: 'Visitor asked for a demo',
  contact_request: 'Visitor left their email',
  unanswered: 'Assistant could not answer',
  outage: 'Assistant was unavailable'
};

const truncate = (s, n) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** Render the stored transcript (JSON array of { role, content }) as plain lines. */
function renderTranscript(transcript) {
  if (!Array.isArray(transcript) || !transcript.length) return '';
  return transcript
    .filter((t) => t && t.content)
    .map((t) => `${t.role === 'assistant' ? 'Assistant' : 'Visitor'}: ${String(t.content).trim()}`)
    .join('\n');
}

/** The provider-neutral ticket payload built from a KGT SupportTicket row. */
function buildPayload(ticket, { botType } = {}) {
  const label = KIND_LABEL[ticket.kind] || 'Escalation from the website assistant';
  const subjectDetail = truncate(ticket.query, 80);
  const parts = [
    `A visitor conversation with the KGT Orb ${botType || ticket.botType || 'support'} assistant was escalated.`,
    '',
    `Reason: ${label}`,
    ticket.query ? `\nVisitor's message:\n${String(ticket.query).trim()}` : '',
    ticket.replyEta ? `\nReply ETA promised to the visitor: ${ticket.replyEta}` : '',
    ticket.contactEmail ? `\nContact email: ${ticket.contactEmail}` : ''
  ];
  const transcript = renderTranscript(ticket.transcript);
  if (transcript) parts.push(`\nConversation so far:\n${transcript}`);
  return {
    subject: subjectDetail ? `${label} — ${subjectDetail}` : label,
    description: parts.filter((p) => p !== '').join('\n'),
    email: ticket.contactEmail || null,
    tags: ['kgt-orb', botType || ticket.botType || 'support', ticket.kind].filter(Boolean)
  };
}

const safeError = (err) => ({ message: redact(String(err?.message || err)).slice(0, 500), statusCode: err?.statusCode, ...(err?.code ? { code: err.code } : {}) });

// Creating a ticket is not idempotent: after a timeout or a plain 500 the
// provider may already have opened it, and trying again would open a second
// one. Only failures that mean the request was not taken are retried: the
// provider limiting requests (429), the provider not reachable at all, or a
// gateway that answered for it (502/503/504).
const SAFE_RETRY_STATUSES = new Set([429, 502, 503, 504]);
function safeToRetryCreate(err) {
  if (err?.code === 'rate_limited' || err?.code === 'unreachable') return true;
  const status = err?.providerStatus ?? err?.statusCode;
  return SAFE_RETRY_STATUSES.has(status) && err?.code !== 'timeout';
}
async function createOnce(fn) {
  try {
    return await fn();
  } catch (err) {
    if (err && err.retryable && !safeToRetryCreate(err)) err.retryable = false;
    throw err;
  }
}

async function createLog(prisma, data) {
  try { return (await prisma.helpdeskSyncLog.create({ data })).id; } catch { return null; }
}
async function updateLog(prisma, id, data) {
  if (!id) return;
  try { await prisma.helpdeskSyncLog.update({ where: { id }, data }); } catch { /* audit is best-effort */ }
}

/**
 * Push a KGT ticket to the tenant's helpdesk. Resolves to a result describing
 * what happened; never rejects.
 * @param {{ tenant?: object, tenantId?: string, ticket: object, botType?: string }} params
 *   ticket is a SupportTicket row (id, query, kind, contactEmail, transcript, …)
 * @param {{ prisma?, fetchImpl?, now? }} [deps]
 */
async function createHelpdeskTicket({ tenant, tenantId, ticket, botType = null }, deps = {}) {
  const prisma = deps.prisma || defaultPrisma;
  const fetchImpl = deps.fetchImpl || fetch;
  const now = deps.now || Date.now();
  const tid = tenantId || tenant?.id;

  if (!helpdeskSyncEnabled()) return { skipped: 'disabled' };
  if (!tid || !ticket?.id) return { skipped: 'no-ticket' };
  // Already mirrored (e.g. an email arrived after the ticket was pushed): no dup.
  if (ticket.helpdeskTicketId) return { skipped: 'already-synced' };

  let integration;
  try {
    integration = await prisma.tenantHelpdeskIntegration.findUnique({ where: { tenantId: tid } });
  } catch (err) {
    logger.error(`[helpdesk] could not load integration for tenant ${tid}: ${err.message}`);
    return { skipped: 'lookup-failed' };
  }
  if (!integration || !integration.isEnabled) return { skipped: 'no-integration' };

  const payload = buildPayload(ticket, { botType });

  // Freshdesk requires a requester email. Without one yet, record a SKIP (not a
  // failure) — the push retries once the visitor leaves their email.
  if (integration.provider === 'freshdesk' && !payload.email) {
    await createLog(prisma, {
      tenantId: tid, integrationId: integration.id, ticketId: ticket.id,
      provider: integration.provider, status: 'SKIPPED', error: safeError(new Error('awaiting a contact email'))
    });
    return { skipped: 'no-contact-email' };
  }
  // Only the company's own key is used (its Zoho Self Client or Freshdesk API
  // key). A row made through the old KGT Zoho app is never synced; the
  // dashboard asks the company to connect again.
  const ownKey = integration.provider === 'zoho_desk' ? 'self_client' : 'api_key';
  if (integration.authMode !== ownKey) return { skipped: 'needs_reconnect' };
  // Did the company's key work? Recorded on the row (lastVerifiedAt / lastError)
  // so the dashboard can say "needs attention"; a one-off data error or an
  // outage is not a key problem and leaves the row as it was.
  const noteOutcome = (err) => recordSyncOutcome(prisma.tenantHelpdeskIntegration, { id: integration.id }, err);

  const logId = await createLog(prisma, {
    tenantId: tid, integrationId: integration.id, ticketId: ticket.id, provider: integration.provider, status: 'PENDING'
  });

  let attempts = 0;
  try {
    const run = () => createOnce(() => (integration.provider === 'freshdesk'
      ? createFreshdeskTicket({ domain: integration.freshdeskDomain, apiKey: unseal(integration.apiKey, { integrationId: integration.id }), ticket: payload, fetchImpl })
      : createZohoDeskTicket({ integration, ticket: payload, prisma, fetchImpl, now })));
    const { externalId } = await withRetry(run, (n, err) => {
      attempts += 1;
      logger.warn(`[helpdesk] ticket ${ticket.id} create retry ${n}: ${err.message}`);
    });

    await updateLog(prisma, logId, { status: 'SUCCESS', externalTicketId: externalId, attempts });
    await noteOutcome(null);
    // Mirror the external id back onto the KGT ticket (best-effort).
    await prisma.supportTicket.update({
      where: { id: ticket.id }, data: { helpdeskProvider: integration.provider, helpdeskTicketId: externalId }
    }).catch((err) => logger.warn(`[helpdesk] could not mirror id onto ticket ${ticket.id}: ${err.message}`));

    logger.info(`[helpdesk] ticket ${ticket.id} → ${integration.provider} ${externalId} (tenant ${tid})`);
    return { synced: true, provider: integration.provider, externalTicketId: externalId };
  } catch (err) {
    await updateLog(prisma, logId, { status: 'FAILED', attempts, error: safeError(err) });
    await noteOutcome(err);
    logger.error(`[helpdesk] ERROR: ticket ${ticket.id} push FAILED (tenant ${tid}): ${err.message}`);
    return { synced: false, error: err.message };
  }
}

module.exports = { createHelpdeskTicket, helpdeskSyncEnabled, buildPayload, renderTranscript, safeToRetryCreate };
