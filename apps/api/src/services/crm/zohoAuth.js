const { encrypt, decrypt } = require('../../utils/encryption');
const { logger } = require('../../lib/logger');
const {
  CredentialError, validateFormat, providerRequest, unseal
} = require('../shared/byokCredentials');

// Bring-your-own-key (BYOK): a company connects Zoho CRM with its OWN Self
// Client, made in its own Zoho API Console. It pastes the Client ID, Client
// Secret and a one-time code; KGT exchanges the code with THAT client and keeps
// the client + refresh token sealed on the company's row (authMode
// 'self_client'). Refreshes use the row's own client. KGT has no Zoho app and
// reads no Zoho client or token from its environment; a row made through the
// old KGT Zoho app (authMode 'oauth') is refused and must be connected again.

// Zoho token manager. Two jobs, both region-aware:
//   1. resolveDomains(region) — turn a tenant's data-centre region ('in',
//      'com', 'eu', ...) into the right accounts + API base URLs. A lead
//      captured for a .in tenant must hit zohoapis.in, not .com, or Zoho
//      answers INVALID_TOKEN even with a valid token.
//   2. getAccessToken(...) — return a usable access token for an integration,
//      minting one with the company's own Self Client when the cached one has
//      expired (or is about to), then persisting it (AES-256-GCM) and its
//      expiry so the next call reuses it.
//
// The HTTP call is injectable (fetchImpl) so nothing here needs the network to
// be exercised, and stored tokens are never logged or returned to a client.

const DEFAULT_REGION = 'com';
// Refresh a little before the real expiry, so a token never expires mid-request.
const EXPIRY_SKEW_MS = 60 * 1000;

// Zoho's accounts + API hosts per data centre. The accounts host mints tokens;
// the API host serves /crm. Unknown regions fall back to the global (.com) DC.
const DATA_CENTERS = {
  com: { accounts: 'https://accounts.zoho.com', api: 'https://www.zohoapis.com' },
  in: { accounts: 'https://accounts.zoho.in', api: 'https://www.zohoapis.in' },
  eu: { accounts: 'https://accounts.zoho.eu', api: 'https://www.zohoapis.eu' },
  au: { accounts: 'https://accounts.zoho.com.au', api: 'https://www.zohoapis.com.au' },
  jp: { accounts: 'https://accounts.zoho.jp', api: 'https://www.zohoapis.jp' },
  ca: { accounts: 'https://accounts.zohocloud.ca', api: 'https://www.zohoapis.ca' },
  sa: { accounts: 'https://accounts.zoho.sa', api: 'https://www.zohoapis.sa' }
};

// The data centre names a company recognises (its Zoho address ends in these).
const REGION_LABELS = {
  com: 'United States (zoho.com)',
  in: 'India (zoho.in)',
  eu: 'Europe (zoho.eu)',
  au: 'Australia (zoho.com.au)',
  jp: 'Japan (zoho.jp)',
  ca: 'Canada (zohocloud.ca)',
  sa: 'Saudi Arabia (zoho.sa)'
};

// What the company types in the Self Client "Scope" box when it generates the
// code. The first three are what the sync uses (Leads + their notes, Contacts
// for ticket visitors); org.READ only lets KGT show which Zoho account is
// connected, and the connection works without it.
const SELF_CLIENT_SCOPES = [
  'ZohoCRM.modules.leads.ALL',
  'ZohoCRM.modules.contacts.ALL',
  'ZohoCRM.modules.notes.ALL',
  'ZohoCRM.org.READ'
];
const REQUIRED_SELF_CLIENT_SCOPES = SELF_CLIENT_SCOPES.slice(0, 3);
const SELF_CLIENT_SCOPE_STRING = SELF_CLIENT_SCOPES.join(',');

const crmApiVersion = () => String(process.env.ZOHO_API_VERSION || 'v2').trim();

class CrmError extends Error {
  // retryable: a transient failure worth backing off and retrying (429, 5xx,
  // network). authFailure: Zoho rejected the access token itself (401,
  // INVALID_TOKEN) — fixed by minting a new one, not by waiting.
  // code: a stable word for the dashboard (e.g. crm_slot_taken), when one applies.
  constructor(message, statusCode = 502, { retryable = false, authFailure = false, code } = {}) {
    super(message);
    this.name = 'CrmError';
    this.statusCode = statusCode;
    this.retryable = retryable;
    this.authFailure = authFailure;
    if (code) this.code = code;
  }
}

/** Normalise a stored region to a known data-centre key. */
function normalizeRegion(region) {
  const r = String(region || '').trim().toLowerCase().replace(/^\./, '');
  return Object.prototype.hasOwnProperty.call(DATA_CENTERS, r) ? r : DEFAULT_REGION;
}

/**
 * @param {string} region e.g. 'in', 'com', 'eu'
 * @returns {{ region: string, accounts: string, api: string }}
 */
function resolveDomains(region) {
  const r = normalizeRegion(region);
  return { region: r, ...DATA_CENTERS[r] };
}

/** Safe decrypt: a corrupt/rotated ciphertext reads as "no token" rather than throwing. */
function safeDecrypt(value) {
  if (!value) return null;
  try {
    return decrypt(value);
  } catch {
    return null;
  }
}

function tokenIsFresh(integration, now) {
  if (!integration.accessToken || !integration.tokenExpiry) return false;
  return new Date(integration.tokenExpiry).getTime() - EXPIRY_SKEW_MS > now;
}

const LEGACY_MESSAGE = 'This Zoho connection used the old KGT sign-in, which is no longer supported. '
  + 'Disconnect it and connect again with your own Zoho Self Client.';

/**
 * A new access token for an integration, minted with the company's OWN Self
 * Client (the client and refresh token sealed on its row) at its data centre.
 * Works for a CRM row and a Zoho Desk row alike. A row made through the old
 * KGT Zoho app (authMode 'oauth') is refused: KGT has no Zoho app any more.
 * @throws {CrmError} authFailure for a legacy row; CredentialError from Zoho
 */
async function refreshAccessToken({ integration, fetchImpl = fetch, now = Date.now() }) {
  if (integration?.authMode !== 'self_client') throw new CrmError(LEGACY_MESSAGE, 400, { authFailure: true });
  return refreshWithOwnClient({ integration, fetchImpl, now });
}

// ── The company's own Self Client (BYOK) ────────────────────────────────────

function regionLabel(region) {
  return REGION_LABELS[normalizeRegion(region)] || REGION_LABELS[DEFAULT_REGION];
}

/** The Zoho API Console address for a data centre, where the Self Client is made. */
function apiConsoleUrl(region) {
  return resolveDomains(region).accounts.replace('://accounts.', '://api-console.');
}

/** The data-centre key whose API host is apiDomain (e.g. https://www.zohoapis.in → 'in'), else null. */
function regionForApiDomain(apiDomain) {
  const host = String(apiDomain || '').trim().replace(/\/+$/, '').toLowerCase();
  for (const [r, d] of Object.entries(DATA_CENTERS)) if (d.api === host) return r;
  return null;
}

/** Zoho's token-endpoint `error` (sent with HTTP 200) in plain words. */
function tokenEndpointError(error, { region, refresh }) {
  const e = String(error || '').toLowerCase();
  if (e === 'invalid_code') {
    return refresh
      ? new CredentialError('Zoho no longer accepts the saved connection — its access was revoked or the Self Client was deleted. Generate a new code in your Self Client and connect Zoho again.', 400, { code: 'revoked' })
      : new CredentialError('That Zoho code has expired or was already used. In the Zoho API Console open your Self Client → Generate Code, and paste the new code before its time runs out.', 400, { code: 'code_expired' });
  }
  if (e === 'invalid_client' || e === 'invalid_client_secret' || e === 'unauthorized_client') {
    return refresh
      ? new CredentialError('Zoho no longer accepts the saved Self Client — it may have been deleted or its secret changed. Connect Zoho again with your current Self Client.', 400, { code: 'revoked' })
      : new CredentialError(`Zoho did not accept this Client ID and Client Secret at the ${regionLabel(region)} data centre. Check both were copied from the same Self Client, and that the data centre matches the address you sign in to Zoho with.`, 400, { code: 'invalid_client' });
  }
  if (e === 'invalid_scope') {
    return new CredentialError(`Zoho did not accept the scopes on that code. Generate a new code with exactly: ${SELF_CLIENT_SCOPE_STRING}`, 400, { code: 'missing_scope' });
  }
  // Only Zoho's own short error word is shown, never anything else it sent.
  const word = e.replace(/[^a-z_]/g, '').slice(0, 40);
  return new CredentialError(`Zoho refused the request${word ? ` (${word})` : ''}. Please try again.`, 400, { code: 'provider_refused' });
}

/** One call to the company's data centre token endpoint. */
async function selfClientTokenCall({ region, params, label, refresh, fetchImpl }) {
  const { accounts } = resolveDomains(region);
  const { data } = await providerRequest({
    provider: 'zoho', url: `${accounts}/oauth/v2/token`, method: 'POST',
    body: new URLSearchParams(params), label, fetchImpl
  });
  if (data && typeof data === 'object' && data.error) throw tokenEndpointError(data.error, { region, refresh });
  if (!data || typeof data !== 'object' || !data.access_token) {
    throw new CredentialError(`${label}: Zoho answered without an access token. Please try again.`, 502, { code: 'provider_error', retryable: true });
  }
  return data;
}

/** The scopes Zoho reports for a token ("a,b" or "a b"), or null when it reports none. */
function parseScopes(scope) {
  const list = String(scope || '').split(/[\s,]+/).filter(Boolean);
  return list.length ? list : null;
}

/**
 * The required scopes the granted list plainly lacks. A module counts as
 * covered by ZohoCRM.modules.ALL or by any scope on that module (e.g.
 * leads.CREATE): this only catches a scope left out, Zoho itself decides the rest.
 */
function missingScopes(granted) {
  if (!granted) return [];
  const g = granted.map((s) => s.toLowerCase());
  if (g.includes('zohocrm.modules.all')) return [];
  return REQUIRED_SELF_CLIENT_SCOPES.filter((need) => {
    const prefix = need.toLowerCase().replace(/\.all$/, '.');
    return !g.some((s) => s === need.toLowerCase() || s.startsWith(prefix));
  });
}

/**
 * Exchange a Self Client code with the company's OWN client for an access +
 * refresh token. All three values are format-checked first; the region may be
 * corrected to the data centre Zoho names in its reply.
 * @returns {Promise<{ clientId: string, clientSecret: string, accessToken: string, refreshToken: string,
 *   region: string, tokenExpiry: Date, scopes: string[]|null }>}
 * @throws {CredentialError}
 */
async function exchangeSelfClientCode({ clientId, clientSecret, code, region, fetchImpl = fetch, now = Date.now() }) {
  const id = validateFormat('zohoClientId', clientId);
  const secret = validateFormat('zohoClientSecret', clientSecret);
  const grant = validateFormat('zohoGrantCode', code);
  const r = normalizeRegion(region);

  const data = await selfClientTokenCall({
    region: r, refresh: false, label: 'Zoho code exchange', fetchImpl,
    params: { grant_type: 'authorization_code', client_id: id, client_secret: secret, code: grant }
  });
  if (!data.refresh_token) {
    throw new CredentialError('Zoho did not return a lasting connection for that code. Generate a new code in your Self Client and try again.', 400, { code: 'no_refresh_token' });
  }
  const expiresInMs = (Number(data.expires_in) || 3600) * 1000;
  return {
    clientId: id,
    clientSecret: secret,
    accessToken: String(data.access_token),
    refreshToken: String(data.refresh_token),
    region: regionForApiDomain(data.api_domain) || r,
    tokenExpiry: new Date(now + expiresInMs),
    scopes: parseScopes(data.scope)
  };
}

/**
 * Prove a fresh Self Client connection can do what the sync needs: the scopes
 * Zoho reports (when it does) cover Leads, Contacts and Notes, and Leads and
 * Contacts can actually be read. Best effort, it also reads the organisation's
 * name for the account label (needs ZohoCRM.org.READ; skipped without it).
 * @returns {Promise<{ orgName: string|null, orgId: string|null }>}
 * @throws {CredentialError} code missing_scope / rejected, in plain words
 */
async function verifySelfClientAccess({ accessToken, region, scopes = null, fetchImpl = fetch }) {
  const missing = missingScopes(scopes);
  if (missing.length) {
    throw new CredentialError(`That code is missing ${missing.join(', ')}. Generate a new code with exactly: ${SELF_CLIENT_SCOPE_STRING}`, 400, { code: 'missing_scope' });
  }

  const { api } = resolveDomains(region);
  const base = `${api}/crm/${crmApiVersion()}`;
  const headers = { authorization: `Zoho-oauthtoken ${accessToken}` };
  for (const module of ['Leads', 'Contacts']) {
    try {
      await providerRequest({
        provider: 'zoho', url: `${base}/${module}?fields=Last_Name&per_page=1`, headers,
        label: `Zoho CRM ${module} check`, fetchImpl
      });
    } catch (err) {
      if (err instanceof CredentialError && (err.code === 'rejected' || err.code === 'provider_refused')) {
        throw new CredentialError(`Zoho CRM would not let this connection read ${module}. Generate a new code with exactly: ${SELF_CLIENT_SCOPE_STRING} — and check that the Zoho user who made the Self Client can open ${module} in Zoho CRM.`, 400, { code: 'missing_scope', providerStatus: err.providerStatus });
      }
      throw err;
    }
  }

  let orgName = null;
  let orgId = null;
  try {
    const { data } = await providerRequest({ provider: 'zoho', url: `${base}/org`, headers, label: 'Zoho CRM organization', fetchImpl });
    const org = Array.isArray(data?.org) ? data.org[0] : null;
    if (org) {
      orgName = org.company_name ? String(org.company_name).slice(0, 120) : null;
      orgId = org.id ? String(org.id) : null;
    }
  } catch { /* org.READ not granted: the label falls back to the data centre */ }
  return { orgName, orgId };
}

/**
 * Revoke a refresh token at Zoho, so a removed connection stops working there
 * too. Never throws; true when Zoho confirmed it.
 */
async function revokeRefreshToken({ refreshToken, region, fetchImpl = fetch }) {
  if (!refreshToken) return false;
  const { accounts } = resolveDomains(region);
  try {
    const { data } = await providerRequest({
      provider: 'zoho', url: `${accounts}/oauth/v2/token/revoke?${new URLSearchParams({ token: refreshToken })}`,
      method: 'POST', label: 'Zoho revoke', fetchImpl
    });
    return !(data && typeof data === 'object' && data.error);
  } catch (err) {
    logger.warn('[crm] could not revoke a Zoho refresh token', { code: err?.code });
    return false;
  }
}

// Refresh with the client stored (sealed) on the company's own row.
async function refreshWithOwnClient({ integration, fetchImpl, now }) {
  const context = { integrationId: integration.id };
  const clientId = unseal(integration.clientId, context);
  const clientSecret = unseal(integration.clientSecret, context);
  const refreshToken = unseal(integration.refreshToken, context);
  if (!clientId || !clientSecret || !refreshToken) {
    throw new CrmError('The saved Zoho connection can no longer be read. Disconnect and connect Zoho again.', 400, { authFailure: true });
  }
  const { api } = resolveDomains(integration.region);
  const data = await selfClientTokenCall({
    region: integration.region, refresh: true, label: 'Zoho token refresh', fetchImpl,
    params: { grant_type: 'refresh_token', client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken }
  });
  const expiresInMs = (Number(data.expires_in) || 3600) * 1000;
  return { accessToken: String(data.access_token), apiDomain: api, tokenExpiry: new Date(now + expiresInMs) };
}

// Refresh, then persist the new token (encrypted). Persisting is best-effort —
// a storage failure must not fail the sync that triggered the refresh; the
// token is still usable for this call, and the next call simply refreshes again.
async function refreshAndPersist({ integration, prisma, fetchImpl, now }) {
  const fresh = await refreshAccessToken({ integration, fetchImpl, now });
  if (prisma?.tenantCRMIntegration?.update) {
    try {
      await prisma.tenantCRMIntegration.update({
        where: { id: integration.id },
        data: { accessToken: encrypt(fresh.accessToken), tokenExpiry: fresh.tokenExpiry }
      });
    } catch (err) {
      logger.warn(`[crm] could not persist refreshed Zoho token (integration ${integration.id}): ${err.message}`);
    }
  }
  return fresh;
}

// Single-flight refresh: integration id → the refresh in progress. Leads
// captured together (or a burst of retries) would otherwise each refresh the
// same token at once, and Zoho rate-limits how many access tokens one refresh
// token may mint (each company's Self Client has its own allowance). Per process; each API replica refreshes at most once at a time.
const inflightRefreshes = new Map();

/**
 * A valid access token + the API base URL for an integration, refreshing and
 * persisting when needed. Reuses a still-fresh stored token without a refresh.
 * Concurrent callers for the same integration share one refresh (and one save).
 * @param {object} params
 * @param {object} params.integration a TenantCRMIntegration row
 * @param {object} [params.prisma] used to persist a refreshed token (optional in tests)
 * @param {Function} [params.fetchImpl]
 * @param {number} [params.now]
 * @param {boolean} [params.force] skip the stored token — Zoho just rejected it
 * @returns {Promise<{ accessToken: string, apiDomain: string, refreshed: boolean }>}
 */
async function getAccessToken({ integration, prisma, fetchImpl = fetch, now = Date.now(), force = false }) {
  if (!integration) throw new CrmError('no CRM integration provided', 400);
  // Not even a cached token from the old KGT Zoho app is used.
  if (integration.authMode !== 'self_client') throw new CrmError(LEGACY_MESSAGE, 400, { authFailure: true });
  const { api } = resolveDomains(integration.region);

  if (!force && tokenIsFresh(integration, now)) {
    const accessToken = safeDecrypt(integration.accessToken);
    if (accessToken) return { accessToken, apiDomain: api, refreshed: false };
  }

  const key = integration.id || null; // no id (an unsaved row): nothing to share safely
  let pending = key ? inflightRefreshes.get(key) : null;
  if (!pending) {
    pending = refreshAndPersist({ integration, prisma, fetchImpl, now });
    if (key) {
      inflightRefreshes.set(key, pending);
      // Cleared whichever way it settles; the .catch only keeps this side
      // chain from being an unhandled rejection — callers still get the error.
      pending.finally(() => inflightRefreshes.delete(key)).catch(() => {});
    }
  }
  const fresh = await pending;
  return { accessToken: fresh.accessToken, apiDomain: fresh.apiDomain, refreshed: true };
}

module.exports = {
  CrmError,
  resolveDomains,
  normalizeRegion,
  getAccessToken,
  refreshAccessToken,
  tokenIsFresh,
  // the company's own Self Client (BYOK)
  exchangeSelfClientCode,
  verifySelfClientAccess,
  revokeRefreshToken,
  missingScopes,
  regionLabel,
  apiConsoleUrl,
  SELF_CLIENT_SCOPES,
  REQUIRED_SELF_CLIENT_SCOPES,
  SELF_CLIENT_SCOPE_STRING,
  REGION_LABELS,
  DATA_CENTERS,
  DEFAULT_REGION,
  REGIONS: Object.keys(DATA_CENTERS)
};
