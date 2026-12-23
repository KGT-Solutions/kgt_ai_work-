const crypto = require('crypto');
const defaultPrisma = require('../lib/prisma');
const { Prisma } = require('@prisma/client');
const { logger } = require('../lib/logger');
const { encryptionConfigured } = require('../utils/encryption');
const { signToken, verifyToken } = require('../utils/authTokens');
const emailOAuth = require('./emailOAuth');
const {
  CredentialError, validateFormat, seal, unseal, assertCanSeal, credentialHint,
  connectionView, verifiedData, recordOutcome
} = require('./shared/byokCredentials');

// Email Connection (Feature 10) — storage + orchestration over the protocol
// layer (services/emailOAuth.js). Owns the one TenantEmailSettings row per
// tenant: the Google/Microsoft connection (tokens and the company's own OAuth
// client sealed at rest, NEVER returned to the client) and the per-email-type
// toggles. mailer.js asks resolveOAuthSender() at send time and prefers it over
// the tenant's SMTP and the platform transport. Custom SMTP (services/
// tenantSmtp.js) is untouched and keeps working exactly as before.
//
// Bring your own key: the company creates an OAuth client in ITS OWN Google
// Cloud project or Microsoft Entra directory, registers KGT's redirect URI on
// it, and pastes the client ID and secret. KGT holds no Google or Microsoft app:
//   1. beginConnect({ provider, clientId, clientSecret, directoryId? }) checks
//      the shapes, keeps the client sealed as "pending" (a working connection
//      is untouched), and returns the consent URL for THAT client;
//   2. the public callback (routes/emailOAuth.routes.js) → completeConnect
//      exchanges the code with the pending client and only then makes it the
//      connection (authMode 'own_client').
// A row made through KGT's old app (authMode 'oauth') is never used: mail
// falls back to SMTP / the platform, and the dashboard asks for a reconnect.

// Toggle name (API/UI) → database column. These are the tenant-controllable
// categories; account-security email (password reset, signup verification) is
// never on this list and always sends.
const TOGGLE_COLUMNS = Object.freeze({
  leadAlerts: 'leadAlertsEnabled',
  attentionAlerts: 'attentionAlertsEnabled',
  visitorConfirmation: 'visitorConfirmationEnabled'
});

// How long a started connect may take to come back from the consent screen.
const PENDING_TTL_MS = 30 * 60 * 1000;

// Which pasted client a consent is for: a short one-way fingerprint of the
// client id (the last characters would not do: every Google client id ends
// in ".apps.googleusercontent.com"). Never the id itself.
const clientFingerprint = (clientId) => crypto.createHash('sha256').update(`email-client:${clientId}`).digest('base64url').slice(0, 16);

// What each provider's setup steps tell the company to do in its own console.
const SETUP = Object.freeze({
  google: {
    scope: emailOAuth.GOOGLE_SCOPE,
    steps: [
      'In Google Cloud Console, pick (or create) a project, then APIs & Services → Library → enable the Gmail API.',
      'APIs & Services → OAuth consent screen: set it up (Internal for Google Workspace; for a personal Gmail add yourself as a test user, or publish the app — a client left in "Testing" stops working after 7 days).',
      'APIs & Services → Credentials → Create credentials → OAuth client ID → Web application. Under "Authorized redirect URIs" add the redirect URI shown here.',
      'Copy the Client ID and Client secret here, then sign in with the mailbox that should send.'
    ]
  },
  microsoft: {
    scope: emailOAuth.MICROSOFT_SCOPE,
    steps: [
      'In Microsoft Entra admin center → App registrations → New registration. Redirect URI: Web, with the redirect URI shown here.',
      'API permissions → Add → Microsoft Graph → Delegated → Mail.Send, openid, email, offline_access.',
      'Certificates & secrets → New client secret; copy its Value (not the Secret ID).',
      'Copy the Application (client) ID, the secret Value and the Directory (tenant) ID here, then sign in with the mailbox that should send.'
    ]
  }
});

class EmailConnectionError extends Error {
  constructor(message, statusCode = 400, code = undefined) {
    super(message);
    this.name = 'EmailConnectionError';
    this.statusCode = statusCode;
    if (code) this.code = code;
  }
}

function toggleView(row) {
  return {
    leadAlerts: row?.leadAlertsEnabled !== false,
    attentionAlerts: row?.attentionAlertsEnabled !== false,
    visitorConfirmation: row?.visitorConfirmationEnabled !== false
  };
}

const isOwnClient = (row) => row?.authMode === 'own_client';

/** The row holds a connection. For an old KGT-app row: its refresh token (never used). */
function emailHasCredential(row) {
  if (!row || !row.provider || !row.refreshToken) return false;
  if (isOwnClient(row)) return !!(row.clientId && row.clientSecret);
  return true;
}

/**
 * The email-settings view for the dashboard: whether this tenant is connected
 * (and to what mailbox), how to set up each provider, and the per-email
 * toggles. Never returns a token, client id or secret.
 */
async function getStatus(tenant, { prisma = defaultPrisma } = {}) {
  const row = await prisma.tenantEmailSettings.findUnique({ where: { tenantId: tenant.id } }).catch(() => null);
  const configured = encryptionConfigured();
  const hasCredential = emailHasCredential(row);
  const view = connectionView(hasCredential ? row : null, { hasCredential });
  return {
    // Connecting needs nothing from KGT but the ability to store keys encrypted.
    configured,
    anyConfigured: configured,
    providers: {
      google: { configured, scope: SETUP.google.scope, steps: SETUP.google.steps },
      microsoft: { configured, scope: SETUP.microsoft.scope, steps: SETUP.microsoft.steps }
    },
    ...view,
    connected: view.connected,
    provider: hasCredential ? row.provider : null,
    email: hasCredential ? row.oauthEmail || null : null,
    directoryId: hasCredential && row.provider === 'microsoft' ? row.msTenant || 'common' : null,
    connectedAt: hasCredential ? row.connectedAt || null : null,
    connectedBy: hasCredential ? row.connectedBy || null : null,
    toggles: toggleView(row)
  };
}

/** The pasted client for a provider, format-checked. */
function readClient(provider, { clientId, clientSecret, directoryId }) {
  if (provider === 'google') {
    return {
      clientId: validateFormat('googleClientId', clientId),
      clientSecret: validateFormat('googleClientSecret', clientSecret),
      msTenant: null
    };
  }
  const dir = String(directoryId ?? '').trim();
  return {
    clientId: validateFormat('microsoftClientId', clientId),
    clientSecret: validateFormat('microsoftClientSecret', clientSecret),
    msTenant: dir ? validateFormat('microsoftTenant', dir).toLowerCase() : 'common'
  };
}

/**
 * Start connecting with the company's OWN OAuth client: check it, keep it
 * sealed as pending, and hand back the consent URL for it. A signed `state`
 * binds the callback to this tenant + provider (+ the actor who started it).
 * @returns {Promise<{ authUrl: string, redirectUri: string }>}
 */
async function beginConnect({ tenantId, provider, clientId, clientSecret, directoryId, redirectUri, actor = null }, { prisma = defaultPrisma, now = Date.now() } = {}) {
  const p = String(provider || '').trim().toLowerCase();
  if (!emailOAuth.isProvider(p)) throw new EmailConnectionError('Choose Google or Microsoft to connect.', 400, 'invalid_provider');
  assertCanSeal();
  const client = readClient(p, { clientId, clientSecret, directoryId });

  const pending = {
    pendingProvider: p,
    pendingClientId: seal(client.clientId),
    pendingClientSecret: seal(client.clientSecret),
    pendingMsTenant: client.msTenant,
    pendingAt: new Date(now)
  };
  await prisma.tenantEmailSettings.upsert({
    where: { tenantId },
    update: pending,
    create: { tenantId, ...pending }
  });
  // cid: which pasted client this consent is for, so an older consent tab can't
  // finish with a newer client. Never the id itself.
  const state = signToken('email_oauth', { tenantId, provider: p, actor, cid: clientFingerprint(client.clientId) });
  return { authUrl: emailOAuth.authorizeUrl(p, { client, state, redirectUri }), redirectUri };
}

/**
 * Finish connecting from the public callback: verify state, exchange the code
 * with the company's pending client, and only then store it as the connection
 * (sealed). Keeps any existing toggle preferences.
 * @returns {Promise<{ tenantId: string, provider: string, email: string|null }>}
 */
async function completeConnect({ state, code, redirectUri }, { prisma = defaultPrisma, fetchImpl = fetch, now = Date.now() } = {}) {
  const claims = verifyToken(state, 'email_oauth');
  const expired = () => new EmailConnectionError('The connection link expired or is invalid. Start again from the dashboard.', 400, 'setup_expired');
  if (!claims?.tenantId || !emailOAuth.isProvider(claims.provider)) throw expired();

  const row = await prisma.tenantEmailSettings.findUnique({ where: { tenantId: claims.tenantId } });
  const ctx = { tenantId: claims.tenantId, integration: 'email' };
  const client = row && row.pendingProvider === claims.provider ? {
    clientId: unseal(row.pendingClientId, ctx),
    clientSecret: unseal(row.pendingClientSecret, ctx),
    msTenant: row.pendingMsTenant || null
  } : null;
  const fresh = row?.pendingAt && now - new Date(row.pendingAt).getTime() < PENDING_TTL_MS;
  if (!client?.clientId || !client.clientSecret || !fresh || claims.cid !== clientFingerprint(client.clientId)) throw expired();

  const tokens = await emailOAuth.exchangeCode(claims.provider, { client, code, redirectUri, fetchImpl, now });

  const conn = {
    authMode: 'own_client',
    provider: claims.provider,
    oauthEmail: tokens.email,
    clientId: seal(client.clientId),
    clientSecret: seal(client.clientSecret),
    msTenant: client.msTenant,
    // The last 4 of the id's own part (a Google id always ends in .apps.googleusercontent.com).
    credentialHint: credentialHint(String(client.clientId).replace(/\.apps\.googleusercontent\.com$/i, '')),
    refreshToken: seal(tokens.refreshToken),
    accessToken: seal(tokens.accessToken),
    tokenExpiry: tokens.tokenExpiry,
    scope: tokens.scope,
    connectedAt: new Date(now),
    connectedBy: claims.actor || null,
    pendingProvider: null, pendingClientId: null, pendingClientSecret: null, pendingMsTenant: null, pendingAt: null,
    ...verifiedData()
  };
  await prisma.tenantEmailSettings.update({ where: { tenantId: claims.tenantId }, data: conn });

  // A replaced Google connection of the company's own is switched off at Google.
  if (isOwnClient(row) && row.provider === 'google') {
    const old = unseal(row.refreshToken, ctx);
    if (old && old !== tokens.refreshToken) await emailOAuth.revokeToken('google', { refreshToken: old, fetchImpl });
  }
  return { tenantId: claims.tenantId, provider: claims.provider, email: tokens.email };
}

/**
 * Remove the connection and the company's client (keep the row + toggle
 * preferences). A Google token is revoked at Google first (best effort).
 * Idempotent; the note says what else the company can switch off.
 */
async function disconnect(tenant, { prisma = defaultPrisma, fetchImpl = fetch } = {}) {
  const existing = await prisma.tenantEmailSettings.findUnique({ where: { tenantId: tenant.id } }).catch(() => null);
  let note = null;
  if (existing) {
    let revoked = false;
    if (isOwnClient(existing) && existing.provider === 'google') {
      const refreshToken = unseal(existing.refreshToken, { tenantId: tenant.id, integration: 'email' });
      revoked = await emailOAuth.revokeToken('google', { refreshToken, fetchImpl });
    }
    await prisma.tenantEmailSettings.update({
      where: { tenantId: tenant.id },
      data: {
        provider: null, oauthEmail: null, refreshToken: null, accessToken: null, tokenExpiry: null, scope: null,
        connectedAt: null, connectedBy: null, clientId: null, clientSecret: null, msTenant: null, credentialHint: null,
        lastVerifiedAt: null, lastError: Prisma.DbNull,
        pendingProvider: null, pendingClientId: null, pendingClientSecret: null, pendingMsTenant: null, pendingAt: null
      }
    });
    if (existing.provider === 'google') {
      note = revoked
        ? 'KGT has switched off its access at Google and deleted its copy of your OAuth client. You can also delete the OAuth client in Google Cloud Console.'
        : 'KGT has deleted its copy of your connection. To be sure, remove access at myaccount.google.com → Security → Third-party connections, or delete the OAuth client in Google Cloud Console.';
    } else if (existing.provider === 'microsoft') {
      note = 'KGT has deleted its copy of your connection and client secret. To switch it off in Microsoft too, delete the client secret or the app registration in Microsoft Entra.';
    }
  }
  return { ...(await getStatus(tenant, { prisma })), note };
}

/** Update one or more per-email toggles. */
async function setToggles(tenant, patch = {}, { prisma = defaultPrisma } = {}) {
  const data = {};
  for (const [name, col] of Object.entries(TOGGLE_COLUMNS)) {
    if (patch[name] !== undefined) data[col] = !!patch[name];
  }
  if (!Object.keys(data).length) {
    throw new EmailConnectionError(`Send at least one of: ${Object.keys(TOGGLE_COLUMNS).join(', ')}`, 400, 'nothing_to_update');
  }
  await prisma.tenantEmailSettings.upsert({
    where: { tenantId: tenant.id },
    update: data,
    create: { tenantId: tenant.id, ...data }
  });
  return getStatus(tenant, { prisma });
}

/**
 * Whether a given email category may be sent for this tenant. Default ON (no
 * row, or the toggle unset). Fail-OPEN on a lookup error: a database blip must
 * never silently swallow mail — only an explicit stored `false` disables.
 * @param {'leadAlerts'|'attentionAlerts'|'visitorConfirmation'} type
 */
async function emailTypeEnabled(tenantId, type, { prisma = defaultPrisma } = {}) {
  const col = TOGGLE_COLUMNS[type];
  if (!col || !tenantId) return true;
  try {
    const row = await prisma.tenantEmailSettings.findUnique({ where: { tenantId }, select: { [col]: true } });
    return row ? row[col] !== false : true;
  } catch (err) {
    logger.warn(`[email] toggle lookup failed for tenant ${tenantId}/${type}: ${err.message}`);
    return true;
  }
}

// A valid access token for a stored connection, refreshing with the company's
// own client (and persisting the new token, best-effort) when the cached one is
// missing, stale, or was just rejected (force).
async function accessTokenFor(row, client, { prisma, fetchImpl, now, force = false }) {
  const ctx = { tenantId: row.tenantId, integration: 'email' };
  if (!force && emailOAuth.isTokenFresh(row.tokenExpiry, now) && row.accessToken) {
    const cached = unseal(row.accessToken, ctx);
    if (cached) return { accessToken: cached, cached: true };
  }
  const refreshToken = unseal(row.refreshToken, ctx);
  if (!refreshToken) {
    throw new emailOAuth.EmailOAuthError('The saved email connection can no longer be read. Disconnect and connect again.', 400, { code: 'unreadable', authFailure: true });
  }
  const fresh = await emailOAuth.refreshAccessToken(row.provider, { client, refreshToken, fetchImpl, now });
  try {
    await prisma.tenantEmailSettings.update({
      where: { tenantId: row.tenantId },
      data: {
        accessToken: seal(fresh.accessToken),
        tokenExpiry: fresh.tokenExpiry,
        ...(fresh.refreshToken ? { refreshToken: seal(fresh.refreshToken) } : {})
      }
    });
  } catch (err) {
    logger.warn(`[email] could not persist refreshed token for tenant ${row.tenantId}: ${err.code || 'error'}`);
  }
  return { accessToken: fresh.accessToken, cached: false };
}

/**
 * For mailer.js: a ready sender for this tenant's own-client connection, or
 * null when there is none usable (not connected, an old KGT-app row, or the
 * stored values can't be decrypted). Never throws during resolution — a null
 * simply falls through to the tenant's SMTP / the platform transport. The
 * returned send() DOES throw on a send failure, so mailer can report it and
 * NOT silently resend from the platform identity. A key problem is recorded on
 * the row, so the dashboard shows "needs attention".
 * @returns {Promise<{ provider: string, from: string|null, send: (msg) => Promise<void> } | null>}
 */
async function resolveOAuthSender(tenantId, { prisma = defaultPrisma, fetchImpl = fetch, now = Date.now() } = {}) {
  if (!tenantId || !encryptionConfigured()) return null;
  let row;
  try {
    row = await prisma.tenantEmailSettings.findUnique({ where: { tenantId } });
  } catch {
    return null;
  }
  if (!isOwnClient(row) || !emailHasCredential(row)) return null;
  const ctx = { tenantId, integration: 'email' };
  const client = { clientId: unseal(row.clientId, ctx), clientSecret: unseal(row.clientSecret, ctx), msTenant: row.msTenant || null };
  if (!client.clientId || !client.clientSecret) return null;
  const { provider, oauthEmail } = row;
  const where = { tenantId };
  const note = (err) => recordOutcome(prisma.tenantEmailSettings, where, err);
  return {
    provider,
    from: oauthEmail,
    send: async (msg) => {
      const body = { ...msg, from: msg.from || oauthEmail };
      try {
        const first = await accessTokenFor(row, client, { prisma, fetchImpl, now });
        try {
          await emailOAuth.sendEmail(provider, { ...body, accessToken: first.accessToken }, { fetchImpl });
        } catch (err) {
          // A cached token the provider no longer accepts: mint a new one, once.
          if (!(first.cached && err?.authFailure)) throw err;
          const again = await accessTokenFor(row, client, { prisma, fetchImpl, now, force: true });
          await emailOAuth.sendEmail(provider, { ...body, accessToken: again.accessToken }, { fetchImpl });
        }
        if (row.lastError) await note(null);
      } catch (err) {
        if (err?.authFailure) await note(err instanceof CredentialError ? err : new CredentialError(err.message, 400, { code: err.code || 'rejected', authFailure: true }));
        throw err;
      }
    }
  };
}

module.exports = {
  getStatus,
  beginConnect,
  completeConnect,
  disconnect,
  setToggles,
  emailTypeEnabled,
  resolveOAuthSender,
  EmailConnectionError,
  TOGGLE_COLUMNS,
  PENDING_TTL_MS
};
