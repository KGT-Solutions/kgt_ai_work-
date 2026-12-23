const defaultPrisma = require('../lib/prisma');
const { Prisma } = require('@prisma/client');
const { logger } = require('../lib/logger');
const { encryptionConfigured } = require('../utils/encryption');
const appsScript = require('./sheetsAppsScript');
const activity = require('./integrationActivity');
const { EVENTS, isEvent } = require('./integrationEvents');
const {
  CredentialError, assertCanSeal, seal, unseal, normalizeAppsScriptUrl, generateSharedSecret,
  verifiedData, recordSyncOutcome, connectionView, redact
} = require('./shared/byokCredentials');

// Google Sheets sync (Feature 8) — storage + orchestration. Owns the one
// TenantSheetSync row per tenant: the connection (sealed at rest, NEVER
// returned to the client), the tab to write to, and which events append a row.
// The sync half is fire-and-forget: a down or broken sheet connection NEVER
// delays or breaks a chat reply, a lead capture or a ticket.
//
// Bring your own key, and nothing else (TenantSheetSync.mode 'apps_script'):
// the company deploys a KGT-generated Apps Script in its OWN spreadsheet
// (services/sheetsAppsScript.js) and pastes the web app URL; KGT POSTs rows to
// it with a shared secret. KGT has no Google app and holds no Google token.
// A row made through the old KGT Google app (mode 'oauth') is never synced:
// it reads as needing a reconnect, and connecting with Apps Script replaces it.
//
// Connecting is two calls:
//   1. createScript → { script, setupToken }. The script holds a fresh secret;
//      the setupToken is that secret sealed (with the tenant and an expiry), so
//      nothing is stored until the company finishes, and generating a script
//      again never breaks a connection that works.
//   2. connectAppsScript({ webAppUrl, setupToken }) → pings the web app with the
//      secret; only a correct answer stores the URL and secret (both sealed).

const MAX_NAME_LEN = 120;
const MAX_CELL_LEN = 2000;
const DEFAULT_EVENTS = ['lead.created'];
const SETUP_TTL_MS = 24 * 60 * 60 * 1000;

class SheetsSyncError extends Error {
  constructor(message, statusCode = 400, code = undefined) {
    super(message);
    this.name = 'SheetsSyncError';
    this.statusCode = statusCode;
    if (code) this.code = code;
  }
}

function normalizeEvents(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const cleaned = [...new Set(list.map((e) => String(e || '').trim()).filter(Boolean))];
  const unknown = cleaned.filter((e) => !isEvent(e));
  if (unknown.length) throw new SheetsSyncError(`Unknown event(s): ${unknown.join(', ')}. Choose from: ${EVENTS.join(', ')}`, 400, 'invalid_events');
  return cleaned.length ? cleaned : DEFAULT_EVENTS;
}

const isAppsScript = (row) => row?.mode === 'apps_script';

/**
 * The row holds a sealed credential. For an old KGT-app row that is its Google
 * refresh token: it is never used, but the dashboard shows "reconnect" for it.
 */
function sheetHasCredential(row) {
  if (!row) return false;
  if (isAppsScript(row)) return !!(row.webAppUrl && row.sharedSecret);
  return !!row.refreshToken;
}

/** The row is connected with the company's own Apps Script and can take rows. */
const canSync = (row) => isAppsScript(row) && sheetHasCredential(row);

/** Dashboard view. Never returns the web app URL, the secret or tokens. */
function toView(row) {
  const appsMode = isAppsScript(row);
  return {
    configured: encryptionConfigured(),
    ...connectionView(row, { hasCredential: sheetHasCredential(row), mode: row ? (row.mode || 'oauth') : undefined }),
    mode: row?.mode || null,
    connectedAt: row?.connectedAt || null,
    connectedBy: row?.connectedBy || null,
    // The tab rows go to (null = "KGT Orb"). An old KGT-app row's tab belonged
    // to another sheet, so it is not shown; connecting starts on "KGT Orb".
    spreadsheetName: appsMode ? row.spreadsheetName || null : null,
    tabName: appsScript.tabName(appsMode ? row.spreadsheetName : null),
    defaultTab: appsScript.DEFAULT_TAB,
    columns: appsScript.HEADERS,
    events: row?.events?.length ? row.events : DEFAULT_EVENTS,
    enabled: appsMode && row.enabled === true,
    lastStatus: row?.lastStatus || null,
    lastSyncAt: row?.lastSyncAt || null,
    availableEvents: EVENTS
  };
}

async function loadRow(prisma, tenantId) {
  return prisma.tenantSheetSync.findUnique({ where: { tenantId } }).catch(() => null);
}

async function getStatus(tenant, { prisma = defaultPrisma } = {}) {
  return toView(await loadRow(prisma, tenant.id));
}

// ── Connecting: Apps Script ─────────────────────────────────────────────────

/**
 * A new script for the company to paste into its sheet, and the setupToken
 * that connectAppsScript needs back. Stores nothing.
 */
function createScript(tenant, { now = Date.now() } = {}) {
  assertCanSeal();
  const secret = generateSharedSecret();
  const expiresAt = new Date(now + SETUP_TTL_MS);
  const setupToken = seal(JSON.stringify({ t: tenant.id, s: secret, e: expiresAt.getTime() }));
  return {
    script: appsScript.buildScript(secret),
    setupToken,
    expiresAt,
    scriptVersion: appsScript.SCRIPT_VERSION,
    steps: [
      'Open the Google Sheet that should receive rows, then Extensions → Apps Script.',
      'Replace everything in Code.gs with this script and save.',
      'Deploy → New deployment → Select type: Web app. Execute as: Me. Who has access: Anyone. Click Deploy and allow access.',
      'Copy the Web app URL (it ends in /exec) and paste it here.'
    ]
  };
}

// The secret inside a setupToken, after checking it is this tenant's and fresh.
function openSetupToken(tenantId, setupToken, now) {
  const expired = () => new CredentialError('This setup has expired or belongs to another script. Generate the script again, paste it into Code.gs, deploy, and connect with the new Web app URL.', 400, { code: 'setup_expired' });
  if (typeof setupToken !== 'string' || !setupToken || setupToken.length > 2000) {
    throw new CredentialError('Generate the script first, then connect with its Web app URL.', 400, { code: 'missing' });
  }
  const raw = unseal(setupToken);
  if (!raw) throw expired();
  let claims;
  try { claims = JSON.parse(raw); } catch { throw expired(); }
  if (!claims || claims.t !== tenantId || typeof claims.s !== 'string' || !(claims.e > now)) throw expired();
  return claims.s;
}

/**
 * Connect the company's deployed Apps Script web app. Nothing is stored unless
 * the script answers with the right secret.
 * @param {object} body { webAppUrl, setupToken, sheetName? }
 */
async function connectAppsScript(tenant, body = {}, { prisma = defaultPrisma, fetchImpl = fetch, actor = null, now = Date.now() } = {}) {
  assertCanSeal();
  const webAppUrl = normalizeAppsScriptUrl(body.webAppUrl);
  const secret = openSetupToken(tenant.id, body.setupToken, now);
  const tab = body.sheetName !== undefined ? (String(body.sheetName || '').trim().slice(0, MAX_NAME_LEN) || null) : undefined;

  const { spreadsheet } = await appsScript.ping({ webAppUrl, secret, fetchImpl });

  const conn = {
    mode: 'apps_script',
    webAppUrl: seal(webAppUrl),
    sharedSecret: seal(secret),
    accountLabel: spreadsheet ? `${spreadsheet} (Google Sheets)` : 'Google Sheets (Apps Script)',
    connectedAt: new Date(now),
    connectedBy: actor ? String(actor).slice(0, 200) : null,
    // Nothing of an old KGT Google sign-in survives a switch.
    refreshToken: null, accessToken: null, tokenExpiry: null, scope: null, connectedEmail: null, spreadsheetId: null,
    enabled: true,
    ...(tab !== undefined ? { spreadsheetName: tab } : {}),
    ...verifiedData()
  };
  const existing = await loadRow(prisma, tenant.id);
  // An old KGT-app row's tab was in another sheet; start the new script on its own tab.
  if (tab === undefined && existing && !isAppsScript(existing)) conn.spreadsheetName = null;
  await prisma.tenantSheetSync.upsert({
    where: { tenantId: tenant.id },
    update: conn,
    create: { tenantId: tenant.id, events: DEFAULT_EVENTS, ...conn }
  });
  return getStatus(tenant, { prisma });
}

/**
 * Forget the connection (keep the row, so the chosen events stay). Idempotent.
 * KGT cannot switch off a script in someone else's Google account, so the
 * note tells the company how to.
 */
async function disconnect(tenant, { prisma = defaultPrisma } = {}) {
  const existing = await loadRow(prisma, tenant.id);
  if (existing) {
    await prisma.tenantSheetSync.update({
      where: { tenantId: tenant.id },
      data: {
        refreshToken: null, accessToken: null, tokenExpiry: null, scope: null, connectedEmail: null,
        webAppUrl: null, sharedSecret: null, accountLabel: null,
        connectedAt: null, connectedBy: null, enabled: false,
        lastVerifiedAt: null, lastError: Prisma.DbNull
      }
    });
  }
  let note = null;
  if (canSync(existing)) {
    note = 'KGT Orb has deleted its copy of the web app address and secret. To switch the script off in your sheet as well, open Extensions → Apps Script → Deploy → Manage deployments → Archive.';
  } else if (existing?.refreshToken) {
    note = 'KGT Orb has deleted the old Google sign-in it held. You can also remove it at myaccount.google.com → Security → Third-party connections.';
  }
  return { ...(await getStatus(tenant, { prisma })), note };
}

/** Choose the tab, which events to sync, and whether sync is on. */
async function saveSettings(tenant, patch = {}, { prisma = defaultPrisma } = {}) {
  const existing = await loadRow(prisma, tenant.id);
  const data = {};
  const tab = patch.tabName !== undefined ? patch.tabName : patch.spreadsheetName;
  if (tab !== undefined) data.spreadsheetName = String(tab || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, MAX_NAME_LEN) || null;
  if (patch.events !== undefined) data.events = normalizeEvents(patch.events);
  if (patch.enabled !== undefined) data.enabled = !!patch.enabled;
  // Turning sync on needs the company's own Apps Script connection.
  const willEnable = data.enabled ?? existing?.enabled ?? false;
  if (willEnable && !canSync(existing)) {
    throw new SheetsSyncError(sheetHasCredential(existing)
      ? 'This connection uses the old Google sign-in. Disconnect and connect again with the Apps Script setup before turning sync on.'
      : 'Connect your Google Sheet before turning sync on.', 400, sheetHasCredential(existing) ? 'needs_reconnect' : 'not_connected');
  }
  if (!Object.keys(data).length) throw new SheetsSyncError('Nothing to update.', 400, 'nothing_to_update');
  await prisma.tenantSheetSync.upsert({
    where: { tenantId: tenant.id },
    update: data,
    create: { tenantId: tenant.id, events: DEFAULT_EVENTS, ...data }
  });
  return getStatus(tenant, { prisma });
}

// One event envelope → a consistent spreadsheet row. The columns are stable
// across event types so a sheet stays readable: Timestamp, Event, Email,
// Name/Kind, Summary/Query, Session, Bot (sheetsAppsScript.HEADERS).
function eventToRow(envelope) {
  const d = envelope.data || {};
  const cell = (v) => String(v == null ? '' : v).slice(0, MAX_CELL_LEN);
  return [
    cell(envelope.createdAt),
    cell(envelope.event),
    cell(d.email || d.contactEmail || ''),
    cell(d.name || d.kind || ''),
    cell(d.summary || d.query || ''),
    cell(d.sessionId || ''),
    cell(d.botType || '')
  ];
}

// Short, scrubbed text for lastStatus (the old free-text status column).
const safeError = (err) => redact(String(err?.message || err)).slice(0, 200);

// Append through the company's Apps Script. Throws CredentialError.
async function appendViaScript(row, values, { fetchImpl, script }) {
  const webAppUrl = unseal(row.webAppUrl, { integration: 'sheets' });
  const secret = unseal(row.sharedSecret, { integration: 'sheets' });
  if (!webAppUrl || !secret) {
    throw new CredentialError('The saved Google Sheets connection can no longer be read. Disconnect and connect again.', 400, { code: 'unreadable', authFailure: true });
  }
  return script.appendRow({ webAppUrl, secret, sheetName: row.spreadsheetName, values, fetchImpl });
}

// How each event reads on the activity list.
const ROW_EVENT_TEXT = {
  'lead.created': 'new lead',
  'ticket.created': 'new ticket',
  'ticket.contact_added': 'contact added to a ticket',
  'chat.session.completed': 'conversation summary'
};

// Append one row and record how it went. Returns the error (or null); never throws.
async function appendAndRecord(row, values, { prisma, fetchImpl, now, script, what }) {
  const tenantId = row.tenantId;
  // The company's activity list (services/integrationActivity.js): one entry per row sent.
  const event = { tenantId, integration: 'google_sheets', action: what === 'test' ? 'test_row.sent' : 'row.sent' };
  try {
    await appendViaScript(row, values, { fetchImpl, script });
    await prisma.tenantSheetSync.update({ where: { tenantId }, data: { lastStatus: 'success', lastSyncAt: new Date(now) } }).catch(() => {});
    await recordSyncOutcome(prisma.tenantSheetSync, { tenantId }, null);
    await activity.recordEvent({ ...event, message: what === 'test' ? 'Test row added.' : `Added a row: ${ROW_EVENT_TEXT[what] || what}.` }, { prisma });
    return null;
  } catch (err) {
    logger.error(`[sheets] ERROR: ${what} append FAILED (tenant ${tenantId}): ${safeError(err)}`);
    await prisma.tenantSheetSync.update({ where: { tenantId }, data: { lastStatus: `failed: ${safeError(err)}`, lastSyncAt: new Date(now) } }).catch(() => {});
    await recordSyncOutcome(prisma.tenantSheetSync, { tenantId }, err);
    await activity.recordFailure(event, err, { prisma });
    return err;
  }
}

function deps(d) {
  return {
    prisma: d.prisma || defaultPrisma,
    fetchImpl: d.fetchImpl || fetch,
    now: d.now || Date.now(),
    script: d.appsScript || appsScript
  };
}

/**
 * Append a row for one event to the tenant's sheet. Called by
 * integrationEvents.emitTenantEvent — fire-and-forget. Never throws. No-op unless
 * connected with Apps Script, enabled, and the event is subscribed.
 */
async function syncEvent(tenantId, envelope, d = {}) {
  const ctx = deps(d);
  if (!encryptionConfigured()) return { skipped: 'unconfigured' };

  let row;
  try {
    row = await ctx.prisma.tenantSheetSync.findUnique({ where: { tenantId } });
  } catch (err) {
    logger.warn(`[sheets] could not load sync for tenant ${tenantId}: ${err.message}`);
    return { skipped: 'lookup-failed' };
  }
  if (!row || !row.enabled || !sheetHasCredential(row)) return { skipped: 'not-enabled' };
  if (!isAppsScript(row)) return { skipped: 'needs_reconnect' };
  if (!(row.events || []).includes(envelope.event)) return { skipped: 'event-not-subscribed' };

  const err = await appendAndRecord(row, eventToRow(envelope), { ...ctx, what: envelope.event });
  return err ? { appended: false, error: safeError(err) } : { appended: true };
}

/**
 * Add one test row now, so the company can see the connection work. Works
 * whether or not sync is switched on. Throws CredentialError / SheetsSyncError.
 */
async function sendTestRow(tenant, d = {}) {
  const ctx = deps(d);
  const row = await loadRow(ctx.prisma, tenant.id);
  if (!sheetHasCredential(row)) throw new SheetsSyncError('Connect your Google Sheet first.', 400, 'not_connected');
  if (!isAppsScript(row)) throw new SheetsSyncError('This connection uses the old Google sign-in. Disconnect and connect again with the Apps Script setup.', 400, 'needs_reconnect');
  const values = eventToRow({
    createdAt: new Date(ctx.now).toISOString(),
    event: 'test',
    data: { name: 'Test row from KGT Orb', summary: 'If you can see this row, the connection works. You can delete it.' }
  });
  const err = await appendAndRecord(row, values, { ...ctx, what: 'test' });
  if (err) throw err instanceof CredentialError ? err : new SheetsSyncError('The test row could not be added. Please try again.', 502, 'provider_error');
  return { appended: true, status: await getStatus(tenant, { prisma: ctx.prisma }) };
}

module.exports = {
  SheetsSyncError,
  getStatus,
  createScript,
  connectAppsScript,
  disconnect,
  saveSettings,
  syncEvent,
  sendTestRow,
  eventToRow,
  sheetHasCredential,
  normalizeEvents,
  DEFAULT_EVENTS
};
