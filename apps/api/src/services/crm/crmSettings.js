const defaultPrisma = require('../../lib/prisma');
const { logger } = require('../../lib/logger');
const { encryptionConfigured } = require('../../utils/encryption');
const {
  CrmError, resolveDomains, REGIONS,
  exchangeSelfClientCode, verifySelfClientAccess, revokeRefreshToken,
  regionLabel, apiConsoleUrl, SELF_CLIENT_SCOPES, REQUIRED_SELF_CLIENT_SCOPES, SELF_CLIENT_SCOPE_STRING
} = require('./zohoAuth');
const { crmSyncEnabled } = require('./zohoSync');
const {
  CredentialError, seal, unseal, assertCanSeal, credentialHint, connectionView, verifiedData
} = require('../shared/byokCredentials');

// The dashboard's Zoho CRM section talks to this service through the workspace
// router. Bring-your-own-key: the company makes a Self Client in its OWN Zoho
// API Console and pastes the Client ID, Client Secret and a one-time code
// (POST /crm/connect). KGT exchanges the code with that client, checks the
// connection can read Leads and Contacts, and stores the client and tokens
// sealed on the company's row. Nothing is ever returned to the browser except
// whether it works, which account it is and the Client ID's last 4 characters.
// There is ONE CRM slot per workspace, so Zoho is refused while HubSpot holds it.

const RECENT_LOG_LIMIT = 10;
const LOG_FIELDS = { id: true, operation: true, direction: true, status: true, crmRecordId: true, error: true, createdAt: true };
// How long the company should pick in "Time Duration" when generating the code.
const SUGGESTED_CODE_DURATION = '10 minutes';

/** The supported Zoho data-centre regions, for the dashboard's selector. */
function supportedRegions() {
  return REGIONS.slice();
}

/** The region selector with words and where each data centre's API Console is. */
function regionOptions() {
  return REGIONS.map((value) => ({ value, label: regionLabel(value), apiConsoleUrl: apiConsoleUrl(value) }));
}

function validRegion(region) {
  const r = String(region || '').trim().toLowerCase().replace(/^\./, '');
  return REGIONS.includes(r) ? r : null;
}

/** Does this Zoho row hold a credential KGT can use? */
function zohoHasCredential(row) {
  if (!row || !row.refreshToken) return false;
  if (row.authMode === 'self_client') return !!(row.clientId && row.clientSecret);
  return true; // legacy 'oauth' row (KGT app) — shown as needing a reconnect
}

/**
 * Connection status + recent sync activity for a tenant's Zoho CRM link. Never
 * exposes the client, secret or tokens. `blockedBy` names another CRM holding
 * the single per-workspace slot, so the UI can say why connecting is disabled.
 */
async function getCrmStatus(tenantId, { prisma = defaultPrisma } = {}) {
  const integration = await prisma.tenantCRMIntegration.findUnique({ where: { tenantId } }).catch(() => null);
  const row = integration && integration.provider === 'ZOHO' ? integration : null;

  let recentLogs = [];
  try {
    recentLogs = await prisma.cRMSyncLog.findMany({
      where: { tenantId, provider: 'ZOHO' }, orderBy: { createdAt: 'desc' }, take: RECENT_LOG_LIMIT, select: LOG_FIELDS
    });
  } catch { /* table may be empty / unavailable — status still renders */ }

  const region = row?.region || 'in';
  return {
    provider: 'ZOHO',
    // Connecting needs nothing from KGT but the ability to store keys encrypted.
    configured: encryptionConfigured(),
    syncEnabled: crmSyncEnabled(),            // outbound sync flag is on
    ...connectionView(row, { hasCredential: zohoHasCredential(row) }),
    isEnabled: row ? row.isEnabled : false,
    region,
    regionLabel: regionLabel(region),
    regions: supportedRegions(),
    regionOptions: regionOptions(),
    connectedAt: row ? row.updatedAt || null : null,
    // What the setup steps tell the company to type in its Self Client.
    scopes: SELF_CLIENT_SCOPES,
    scopeString: SELF_CLIENT_SCOPE_STRING,
    requiredScopes: REQUIRED_SELF_CLIENT_SCOPES,
    codeDuration: SUGGESTED_CODE_DURATION,
    blockedBy: integration && !row ? integration.provider : null,
    recentLogs
  };
}

/**
 * Connect Zoho CRM with the company's OWN Self Client (BYOK). The code is
 * exchanged with that client at the chosen data centre, the connection is
 * checked (scopes, Leads and Contacts readable), and only then are the client
 * and tokens stored, sealed. Pasting again while connected replaces the old
 * connection, which is then revoked at Zoho.
 *
 * @param {{ tenantId: string, clientId: string, clientSecret: string, code: string, region: string }} input
 * @returns {Promise<object>} the same shape as getCrmStatus
 * @throws {CredentialError} bad / expired / rejected input, in plain words
 * @throws {CrmError} 409 when HubSpot holds the workspace's single CRM slot
 */
async function connectWithSelfClient({ tenantId, clientId, clientSecret, code, region }, { prisma = defaultPrisma, fetchImpl } = {}) {
  assertCanSeal(); // refuse before calling Zoho if the keys could not be stored safely

  const r = validRegion(region);
  if (!r) {
    throw new CredentialError(`Choose your Zoho data centre: ${REGIONS.map((x) => regionLabel(x)).join(', ')}.`, 400, { code: 'invalid_region' });
  }

  const existing = await prisma.tenantCRMIntegration.findUnique({ where: { tenantId } });
  if (existing && existing.provider !== 'ZOHO') {
    throw new CrmError(`Disconnect ${existing.provider === 'HUBSPOT' ? 'HubSpot' : existing.provider} first — a workspace can connect one CRM at a time.`, 409, { code: 'crm_slot_taken' });
  }

  const tokens = await exchangeSelfClientCode({ clientId, clientSecret, code, region: r, fetchImpl });
  let org;
  try {
    org = await verifySelfClientAccess({ accessToken: tokens.accessToken, region: tokens.region, scopes: tokens.scopes, fetchImpl });
  } catch (err) {
    // Not stored, so leave nothing alive at Zoho either.
    await revokeRefreshToken({ refreshToken: tokens.refreshToken, region: tokens.region, fetchImpl });
    throw err;
  }

  const data = {
    provider: 'ZOHO',
    authMode: 'self_client',
    region: tokens.region,
    isEnabled: true,
    portalId: null,
    clientId: seal(tokens.clientId),
    clientSecret: seal(tokens.clientSecret),
    refreshToken: seal(tokens.refreshToken),
    accessToken: seal(tokens.accessToken),
    tokenExpiry: tokens.tokenExpiry,
    credentialHint: credentialHint(tokens.clientId),
    accountLabel: org.orgName
      ? `${org.orgName} (Zoho CRM, ${regionLabel(tokens.region)})`
      : `Zoho CRM, ${regionLabel(tokens.region)}`,
    ...verifiedData()
  };
  await prisma.tenantCRMIntegration.upsert({
    where: { tenantId },
    update: data,
    create: { tenantId, fieldMapping: {}, ...data }
  });

  // A replaced Self Client connection is switched off at Zoho. Only the
  // company's own earlier one: a legacy row's token belonged to KGT's app.
  if (existing && existing.authMode === 'self_client') {
    const old = unseal(existing.refreshToken, { integrationId: existing.id });
    if (old && old !== tokens.refreshToken) await revokeRefreshToken({ refreshToken: old, region: existing.region, fetchImpl });
  }

  logger.info('[crm] Zoho CRM connected with the company\'s own Self Client', { tenantId, region: tokens.region });
  return getCrmStatus(tenantId, { prisma });
}

/**
 * Remove a tenant's Zoho CRM connection. A Self Client connection is revoked
 * at Zoho first (best effort), then the row — with the sealed client and
 * tokens — is deleted, so KGT keeps nothing. Never touches a HubSpot link.
 * Idempotent.
 */
async function disconnect(tenantId, { prisma = defaultPrisma, fetchImpl } = {}) {
  const row = await prisma.tenantCRMIntegration.findUnique({ where: { tenantId } }).catch(() => null);
  if (!row || row.provider !== 'ZOHO') return { connected: false, status: 'not_connected', note: null };

  let revoked = false;
  if (row.authMode === 'self_client') {
    const refreshToken = unseal(row.refreshToken, { integrationId: row.id });
    revoked = await revokeRefreshToken({ refreshToken, region: row.region, fetchImpl });
  }
  await prisma.tenantCRMIntegration.deleteMany({ where: { tenantId, provider: 'ZOHO' } });
  logger.info('[crm] Zoho CRM disconnected', { tenantId, revoked });

  let note = 'KGT has deleted its copy of your Zoho connection.';
  if (row.authMode === 'self_client') {
    note = revoked
      ? 'KGT has switched off its access in Zoho and deleted its copy of your Self Client. You can also delete the Self Client in the Zoho API Console.'
      : 'KGT has deleted its copy of your Self Client, but Zoho could not be reached to switch the access off. Delete the Self Client in the Zoho API Console to be sure.';
  }
  return { connected: false, status: 'not_connected', note };
}

module.exports = {
  getCrmStatus,
  connectWithSelfClient,
  disconnect,
  supportedRegions,
  regionOptions,
  validRegion,
  resolveDomains
};
