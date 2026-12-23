const { logger } = require('../../lib/logger');
const { CrmError } = require('./zohoAuth');
const {
  CredentialError, validateFormat, providerRequest, unseal
} = require('../shared/byokCredentials');

// HubSpot access, bring-your-own-key only. A company creates a Private App in
// its OWN HubSpot account and pastes that app's access token (authMode
// 'token'). KGT holds no HubSpot app and no HubSpot client secret:
//   1. verifyPrivateAppToken(...) checks a pasted token with HubSpot before it
//      is stored (live, which account, can read and write contacts);
//   2. getAccessToken(...) hands the stored token back (sealed → unsealed).
//      A Private App token does not expire, so there is nothing to refresh.
// A row made through the old KGT HubSpot app (authMode 'oauth') is never used:
// getAccessToken refuses it, and the dashboard shows it as needing a reconnect.
// CrmError is reused so the sync + audit-log paths treat Zoho and HubSpot
// failures identically. Tokens are never logged or returned to a client.

const API_BASE = 'https://api.hubapi.com';

// What a company's Private App must be allowed to do for the lead/ticket sync.
const REQUIRED_TOKEN_SCOPES = ['crm.objects.contacts.read', 'crm.objects.contacts.write'];
const TOKEN_REJECTED_MESSAGE = 'HubSpot no longer accepts the saved access token (it may have been rotated or the app deleted). '
  + 'Paste the current token from your HubSpot Private App to reconnect.';
const LEGACY_MESSAGE = 'This HubSpot connection used the old KGT sign-in, which is no longer supported. '
  + 'Disconnect HubSpot and connect again with your own Private App token.';

/**
 * Check a company's pasted HubSpot Private App access token with HubSpot itself,
 * before anything is stored:
 *   1. the shape (pat-…), so a typo never reaches HubSpot;
 *   2. GET /account-info/v3/details — the token is live, and which account
 *      (portal id) it belongs to;
 *   3. GET /crm/v3/objects/contacts?limit=1 — it can read contacts;
 *   4. the token's granted scopes (best-effort: when HubSpot reports them, a
 *      missing contacts write permission is caught now rather than at the first
 *      lead).
 * Errors are CredentialErrors in plain words; the token never appears in one.
 *
 * @returns {Promise<{ token: string, portalId: string, uiDomain: string|null, scopes: string[]|null }>}
 * @throws {CredentialError}
 */
async function verifyPrivateAppToken({ token: pasted, fetchImpl = fetch }) {
  const token = validateFormat('hubspotToken', pasted);
  const auth = { authorization: `Bearer ${token}` };

  const info = await providerRequest({
    provider: 'hubspot', url: `${API_BASE}/account-info/v3/details`, headers: auth,
    label: 'HubSpot token check', fetchImpl
  });
  const portalId = info.data?.portalId != null ? String(info.data.portalId) : null;
  if (!portalId) {
    throw new CredentialError('HubSpot accepted the token but did not say which account it belongs to. Please try again.', 502, { code: 'provider_error', retryable: true });
  }

  try {
    await providerRequest({
      provider: 'hubspot', url: `${API_BASE}/crm/v3/objects/contacts?limit=1&archived=false`, headers: auth,
      label: 'HubSpot contacts check', fetchImpl
    });
  } catch (err) {
    if (err instanceof CredentialError && err.authFailure) {
      throw new CredentialError(
        'The token works, but it is not allowed to read contacts. In your HubSpot Private App, open Scopes, tick '
        + `${REQUIRED_TOKEN_SCOPES.join(' and ')}, save, then paste the token again.`,
        400, { code: 'missing_scope', providerStatus: err.providerStatus }
      );
    }
    throw err;
  }

  let scopes = null;
  try {
    const meta = await providerRequest({
      provider: 'hubspot', url: `${API_BASE}/oauth/v2/private-apps/get/access-token-info`, method: 'POST',
      body: { tokenKey: token }, label: 'HubSpot permission check', fetchImpl
    });
    if (Array.isArray(meta.data?.scopes)) scopes = meta.data.scopes.map(String);
  } catch (err) {
    // Not every token type answers this; the contacts check above already
    // proved the essentials, so an unanswered lookup is not a failure.
    logger.debug?.('HubSpot token scopes lookup unavailable', { code: err?.code });
  }
  if (scopes) {
    const missing = REQUIRED_TOKEN_SCOPES.filter((s) => !scopes.includes(s));
    if (missing.length) {
      throw new CredentialError(
        `The token is missing ${missing.join(' and ')}. In your HubSpot Private App, open Scopes, tick it, save, then paste the token again.`,
        400, { code: 'missing_scope' }
      );
    }
  }

  return { token, portalId, uiDomain: info.data?.uiDomain ? String(info.data.uiDomain) : null, scopes };
}

/** The HubSpot CRM API base URL (single host, unlike Zoho's per-region domains). */
function apiBase() {
  return API_BASE;
}

/**
 * The company's own Private App token for an integration, and the API base.
 * The token is used as is — it does not expire. When HubSpot has just rejected
 * it (force=true after an auth failure) the company has to paste a new one, so
 * this says so in plain words. An old KGT-app row is refused the same way.
 * @returns {Promise<{ accessToken: string, apiDomain: string, refreshed: boolean }>}
 * @throws {CrmError} authFailure — the connection has to be made again
 */
async function getAccessToken({ integration, force = false } = {}) {
  if (!integration) throw new CrmError('no CRM integration provided', 400);
  if (integration.authMode !== 'token') throw new CrmError(LEGACY_MESSAGE, 400, { authFailure: true });
  if (force) throw new CrmError(TOKEN_REJECTED_MESSAGE, 400, { authFailure: true });
  const accessToken = unseal(integration.accessToken, { integrationId: integration.id, provider: 'HUBSPOT' });
  if (!accessToken) throw new CrmError('The saved HubSpot access token can no longer be read. Disconnect and connect HubSpot again.', 400, { authFailure: true });
  return { accessToken, apiDomain: API_BASE, refreshed: false };
}

module.exports = {
  CrmError,
  apiBase,
  getAccessToken,
  verifyPrivateAppToken,
  REQUIRED_TOKEN_SCOPES,
  TOKEN_REJECTED_MESSAGE,
  API_BASE
};
