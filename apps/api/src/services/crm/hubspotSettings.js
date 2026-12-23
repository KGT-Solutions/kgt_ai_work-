const defaultPrisma = require('../../lib/prisma');
const { logger } = require('../../lib/logger');
const {
  CrmError, verifyPrivateAppToken, REQUIRED_TOKEN_SCOPES
} = require('./hubspotAuth');
const { crmSyncEnabled } = require('./zohoSync');
const { encryptionConfigured } = require('../../utils/encryption');
const {
  seal, assertCanSeal, credentialHint, connectionView, verifiedData
} = require('../shared/byokCredentials');

// The dashboard's HubSpot CRM section talks to this service through the workspace
// router — the HubSpot counterpart of crmSettings.js. It owns connecting /
// disconnecting a tenant's HubSpot account and reporting status; tokens in, tokens
// out, all encrypted, none ever returned to the browser. There is ONE CRM slot
// per tenant (TenantCRMIntegration.tenantId is unique), so connecting HubSpot is
// refused while Zoho is connected (and vice-versa) — the UI says to disconnect
// the other first.

const RECENT_LOG_LIMIT = 10;
const LOG_FIELDS = { id: true, operation: true, direction: true, status: true, crmRecordId: true, error: true, createdAt: true };

/**
 * Connection status + recent sync activity for a tenant's HubSpot link. Never
 * exposes tokens; `connected` means the company's own Private App token is on
 * file (an old KGT-app row reads as needing a reconnect). `blockedBy` names
 * another CRM that holds the single per-tenant slot, so the UI can explain why
 * connecting is disabled.
 */
async function getHubspotStatus(tenantId, { prisma = defaultPrisma } = {}) {
  const integration = await prisma.tenantCRMIntegration.findUnique({ where: { tenantId } }).catch(() => null);
  const isHubspot = integration && integration.provider === 'HUBSPOT';

  let recentLogs = [];
  try {
    recentLogs = await prisma.cRMSyncLog.findMany({
      where: { tenantId, provider: 'HUBSPOT' },
      orderBy: { createdAt: 'desc' }, take: RECENT_LOG_LIMIT, select: LOG_FIELDS
    });
  } catch { /* table may be empty / unavailable — status still renders */ }

  const row = isHubspot ? integration : null;
  // The company's own token; an old KGT-app row (refresh token) shows as "reconnect".
  const hasCredential = !!(row && (row.authMode === 'token' ? row.accessToken : row.refreshToken));
  const view = connectionView(row, { hasCredential });

  return {
    provider: 'HUBSPOT',
    // Connecting needs nothing from KGT but the ability to store keys encrypted.
    configured: encryptionConfigured(),
    syncEnabled: crmSyncEnabled(),            // outbound sync flag is on
    ...view,                                  // status, connected, authMode, accountLabel, credentialHint, lastVerifiedAt, lastError, needsReconnect
    isEnabled: row ? row.isEnabled : false,
    portalId: row ? row.portalId || null : null,
    connectedAt: row ? row.updatedAt || null : null,
    requiredScopes: REQUIRED_TOKEN_SCOPES,    // what the setup steps tell the company to tick
    // Another CRM occupies the single per-tenant slot.
    blockedBy: integration && !isHubspot ? integration.provider : null,
    recentLogs
  };
}

/**
 * Connect HubSpot with the company's OWN Private App access token (BYOK). The
 * token is checked with HubSpot first (live, which account, can read contacts,
 * and — when HubSpot reports scopes — can write them); only then is it stored,
 * encrypted. Nothing about the token is returned except its last 4 characters.
 * Pasting a new token while connected replaces the old one (rotation).
 *
 * @returns {Promise<object>} the same shape as getHubspotStatus
 * @throws {CredentialError} bad/rejected token, in plain words
 * @throws {CrmError} 409 when another CRM holds the workspace's single CRM slot
 */
async function connectWithToken({ tenantId, token }, { prisma = defaultPrisma, fetchImpl } = {}) {
  assertCanSeal(); // refuse before calling HubSpot if the key could not be stored safely

  const existing = await prisma.tenantCRMIntegration.findUnique({ where: { tenantId } });
  if (existing && existing.provider !== 'HUBSPOT') {
    throw new CrmError(`Disconnect ${existing.provider === 'ZOHO' ? 'Zoho CRM' : existing.provider} first — a workspace can connect one CRM at a time.`, 409, { code: 'crm_slot_taken' });
  }

  const verified = await verifyPrivateAppToken({ token, fetchImpl });

  const data = {
    provider: 'HUBSPOT',
    authMode: 'token',
    isEnabled: true,
    portalId: verified.portalId,
    accessToken: seal(verified.token),
    // A Private App token does not expire and has no refresh token or client.
    refreshToken: null, tokenExpiry: null, clientId: null, clientSecret: null,
    credentialHint: credentialHint(verified.token),
    accountLabel: `HubSpot account ${verified.portalId}`,
    ...verifiedData()
  };
  await prisma.tenantCRMIntegration.upsert({
    where: { tenantId },
    update: data,
    create: { tenantId, fieldMapping: {}, ...data }
  });
  logger.info('[crm] HubSpot connected with the company\'s own token', { tenantId, portalId: verified.portalId });
  return getHubspotStatus(tenantId, { prisma });
}

/**
 * Remove a tenant's HubSpot connection: the row — and with it the sealed token —
 * is deleted, so KGT keeps nothing. Idempotent; never touches a Zoho link. A
 * Private App token cannot be revoked by KGT; the company deletes or rotates the
 * app in HubSpot if it wants the token itself dead (the reply says so).
 */
async function disconnect(tenantId, { prisma = defaultPrisma } = {}) {
  const { count } = await prisma.tenantCRMIntegration.deleteMany({ where: { tenantId, provider: 'HUBSPOT' } });
  if (count) logger.info('[crm] HubSpot disconnected', { tenantId });
  return {
    connected: false,
    status: 'not_connected',
    note: count
      ? 'KGT has deleted its copy of your HubSpot token. To switch the token off in HubSpot too, rotate it or delete the Private App there.'
      : null
  };
}

module.exports = {
  getHubspotStatus,
  connectWithToken,
  disconnect
};
