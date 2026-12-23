const defaultPrisma = require('../lib/prisma');
const { logger } = require('../lib/logger');
const { redact, plainMessage } = require('./shared/byokCredentials');

// Integration activity for ONE company: its own audit trail (who connected or
// disconnected which integration, and when) plus what KGT sent to its CRM,
// helpdesk and Google Sheet and whether it worked. Companies manage their own
// keys, so this is how they see a failure and fix it themselves.
//
// Sources, merged newest first:
//   IntegrationEvent  connect / disconnect / settings changes (audit), Sheets
//                     deliveries, CRM contacts mirrored for support tickets
//   CRMSyncLog        leads sent to Zoho CRM / HubSpot, status changes received
//   HelpdeskSyncLog   tickets sent to Zoho Desk / Freshdesk
//
// Never shown: keys, tokens, client ids or secrets, web app URLs, raw provider
// replies. Every message is plain words and passes through redact() on the way
// in and on the way out. Read only through the company's own workspace
// (GET /integrations/activity); KGT staff routes refuse it.

const INTEGRATIONS = Object.freeze({
  zoho_crm: 'Zoho CRM',
  hubspot: 'HubSpot',
  zoho_desk: 'Zoho Desk',
  freshdesk: 'Freshdesk',
  google_sheets: 'Google Sheets'
});

const CRM_KEYS = { ZOHO: 'zoho_crm', HUBSPOT: 'hubspot' };

// What each action reads as on the activity list.
const ACTION_TEXT = {
  connected: 'Connected',
  disconnected: 'Disconnected',
  connect_failed: 'Connection attempt failed',
  settings_changed: 'Settings changed',
  enabled: 'Turned on',
  disabled: 'Turned off',
  'row.sent': 'Row added to the sheet',
  'test_row.sent': 'Test row added to the sheet',
  'contact.sent': 'Support visitor added as a contact',
  'lead.upsert': 'Lead sent',
  'webhook.status': 'Status change received',
  'ticket.create': 'Ticket sent'
};

const KINDS = { connection: new Set(['connected', 'disconnected', 'connect_failed', 'settings_changed', 'enabled', 'disabled']) };

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const MAX_MESSAGE = 300;

const clean = (text) => (text ? redact(String(text)).slice(0, MAX_MESSAGE) : null);

/**
 * Who did it, from a workspace request: the signed-in company user. Only a
 * company user ever reaches the integration routes (KGT staff are refused).
 * @returns {{ type: 'company', email: string|null }}
 */
function actorFromRequest(req) {
  return { type: 'company', email: req?.tenantUser?.email ? String(req.tenantUser.email).slice(0, 320) : null };
}

/**
 * Record one event. Never throws: a bookkeeping failure must not fail the
 * connect, disconnect or delivery it describes.
 *
 * @param {object} e
 * @param {string} e.tenantId
 * @param {keyof INTEGRATIONS} e.integration
 * @param {string} e.action e.g. connected | disconnected | settings_changed | row.sent
 * @param {'success'|'failed'} [e.status]
 * @param {string|null} [e.message] plain words; scrubbed again here. NEVER a key.
 * @param {{ type?: 'company'|'system', email?: string|null }|null} [e.actor] null = KGT sending data (system)
 */
async function recordEvent({ tenantId, integration, action, status = 'success', message = null, actor = null }, { prisma = defaultPrisma } = {}) {
  if (!tenantId || !INTEGRATIONS[integration] || !action) return;
  try {
    await prisma.integrationEvent.create({
      data: {
        tenantId,
        integration,
        action: String(action).slice(0, 40),
        status: status === 'failed' ? 'failed' : 'success',
        message: clean(message),
        actorType: actor?.type === 'company' ? 'company' : 'system',
        actorEmail: actor?.type === 'company' && actor.email ? String(actor.email).slice(0, 320) : null
      }
    });
  } catch (err) {
    logger.warn('could not record integration activity', { integration, action, code: err?.code });
  }
}

/** recordEvent for a failure: the message is the error's plain words, never its raw text. */
function recordFailure(base, err, opts) {
  return recordEvent({ ...base, status: 'failed', message: plainMessage(err) }, opts);
}

function item({ id, at, integration, action, status, message, actorType, actorEmail, reference = null }) {
  return {
    id,
    at,
    integration,
    integrationLabel: INTEGRATIONS[integration] || integration,
    kind: KINDS.connection.has(action) ? 'connection' : 'delivery',
    action,
    actionLabel: ACTION_TEXT[action] || action,
    status,                                   // success | failed | pending | skipped
    message: clean(message),
    by: actorType === 'company' ? (actorEmail || 'A team member') : 'KGT Orb',
    reference                                 // { leadId } | { ticketId } | null — the KGT record it was about
  };
}

const lower = (s) => String(s || '').toLowerCase();
const statusWord = (s) => {
  const v = lower(s);
  if (v === 'success') return 'success';
  if (v === 'failed') return 'failed';
  if (v === 'skipped') return 'skipped';
  return 'pending'; // PENDING | RETRYING
};

function crmMessage(row) {
  if (statusWord(row.status) === 'failed') return row.error?.message || 'The CRM did not accept this record.';
  if (row.operation === 'lead.upsert' && statusWord(row.status) === 'success') return 'Saved in the CRM.';
  return row.error?.message || null;
}

// ── Paging. Items from three tables are merged, and several can share one
// timestamp, so "older than the last time seen" alone would skip the rest of a
// tie. The cursor is that time plus the ids already shown AT that time; the
// next page reads from that time inclusive and leaves those ids out.
const MAX_CURSOR_IDS = 600;

function encodeCursor(at, ids) {
  return Buffer.from(JSON.stringify({ at, ids }), 'utf8').toString('base64url');
}

/** The cursor's { at: Date, ids: Set }, or null when it is not one of ours. */
function decodeCursor(cursor) {
  if (!cursor || typeof cursor !== 'string' || cursor.length > 40000) return null;
  try {
    const c = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    const at = new Date(c?.at);
    if (Number.isNaN(at.getTime()) || !Array.isArray(c.ids)) return null;
    return { at, ids: new Set(c.ids.filter((x) => typeof x === 'string').slice(0, MAX_CURSOR_IDS)) };
  } catch {
    return null;
  }
}

/** True when the string is a cursor listActivity can read. */
const isCursor = (cursor) => decodeCursor(cursor) !== null;

// Newest first; a tie in time is broken by id, the same way on every page.
const byNewest = (a, b) => (new Date(b.at) - new Date(a.at)) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/**
 * The company's integration activity, newest first.
 * @param {string} tenantId
 * @param {{ limit?: number, integration?: string, cursor?: string, before?: string|Date }} [opts]
 *   integration: one of the INTEGRATIONS keys; cursor: nextCursor of the page before (paging);
 *   before: only items older than this time (older paging, kept working)
 * @returns {Promise<{ items: object[], integrations: object, nextCursor: string|null, nextBefore: string|null }>}
 */
async function listActivity(tenantId, { limit = DEFAULT_LIMIT, integration = null, before = null, cursor = null } = {}, { prisma = defaultPrisma } = {}) {
  const take = Math.min(Math.max(parseInt(limit, 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const only = integration && INTEGRATIONS[integration] ? integration : null;
  const from = decodeCursor(cursor);
  const beforeDate = !from && before ? new Date(before) : null;
  let createdAt;
  if (from) createdAt = { lte: from.at };
  else if (beforeDate && !Number.isNaN(beforeDate.getTime())) createdAt = { lt: beforeDate };
  const skip = from ? from.ids : new Set();
  // Enough rows from each table to fill a page after leaving the seen ones out.
  const want = take + skip.size;
  const crmProvider = only === 'zoho_crm' ? 'ZOHO' : only === 'hubspot' ? 'HUBSPOT' : null;
  const wantCrm = !only || crmProvider;
  const wantDesk = !only || only === 'zoho_desk' || only === 'freshdesk';

  const safe = (p) => p.catch((err) => { logger.warn('integration activity source unavailable', { code: err?.code }); return []; });

  const [events, crmLogs, deskLogs] = await Promise.all([
    safe(prisma.integrationEvent.findMany({
      where: { tenantId, ...(only ? { integration: only } : {}), ...(createdAt ? { createdAt } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: want
    })),
    wantCrm ? safe(prisma.cRMSyncLog.findMany({
      where: { tenantId, ...(crmProvider ? { provider: crmProvider } : {}), ...(createdAt ? { createdAt } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: want,
      select: { id: true, provider: true, direction: true, operation: true, status: true, leadId: true, error: true, createdAt: true }
    })) : [],
    wantDesk ? safe(prisma.helpdeskSyncLog.findMany({
      where: { tenantId, ...(only && only !== 'zoho_crm' && only !== 'hubspot' ? { provider: only } : {}), ...(createdAt ? { createdAt } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: want,
      select: { id: true, provider: true, operation: true, status: true, ticketId: true, error: true, createdAt: true }
    })) : []
  ]);

  const items = [
    ...events.map((e) => item({
      id: `e_${e.id}`, at: e.createdAt, integration: e.integration, action: e.action, status: e.status,
      message: e.message, actorType: e.actorType, actorEmail: e.actorEmail
    })),
    ...crmLogs.map((l) => item({
      id: `c_${l.id}`, at: l.createdAt, integration: CRM_KEYS[l.provider] || lower(l.provider), action: l.operation,
      status: statusWord(l.status), message: crmMessage(l), actorType: 'system',
      reference: l.leadId ? { leadId: l.leadId } : null
    })),
    ...deskLogs.map((l) => item({
      id: `h_${l.id}`, at: l.createdAt, integration: l.provider, action: l.operation || 'ticket.create',
      status: statusWord(l.status),
      message: statusWord(l.status) === 'success' ? 'Ticket opened in the helpdesk.' : (l.error?.message || null),
      actorType: 'system', reference: l.ticketId ? { ticketId: l.ticketId } : null
    }))
  ].filter((it) => !skip.has(it.id)).sort(byNewest).slice(0, take);

  const last = items[items.length - 1];
  let nextCursor = null;
  if (items.length === take && last) {
    const lastAt = new Date(last.at).toISOString();
    const ids = items.filter((it) => new Date(it.at).toISOString() === lastAt).map((it) => it.id);
    // Still on the same moment as the page before: keep its ids too.
    if (from && from.at.toISOString() === lastAt) ids.push(...from.ids);
    nextCursor = encodeCursor(lastAt, [...new Set(ids)].slice(0, MAX_CURSOR_IDS));
  }
  return {
    items,
    integrations: INTEGRATIONS,
    // Pass as ?cursor= to read the next page; null when this page was not full.
    nextCursor,
    // Older form (?before=); can skip items that share the last item's time.
    nextBefore: nextCursor ? new Date(last.at).toISOString() : null
  };
}

module.exports = {
  INTEGRATIONS,
  ACTION_TEXT,
  actorFromRequest,
  recordEvent,
  recordFailure,
  listActivity,
  isCursor
};
