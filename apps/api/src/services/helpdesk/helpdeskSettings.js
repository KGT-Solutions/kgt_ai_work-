const defaultPrisma = require('../../lib/prisma');
const { logger } = require('../../lib/logger');
const { encryptionConfigured } = require('../../utils/encryption');
const { validRegion, supportedRegions, regionOptions } = require('../crm/crmSettings');
const {
  exchangeSelfClientCode, revokeRefreshToken, regionLabel, REGIONS
} = require('../crm/zohoAuth');
const {
  CredentialError, seal, unseal, assertCanSeal, credentialHint, connectionView, verifiedData, validateFormat, readPasted
} = require('../shared/byokCredentials');
const {
  verifyFreshdesk, verifyZohoDeskAccess, DESK_SCOPES, REQUIRED_DESK_SCOPES, DESK_SCOPE_STRING
} = require('./helpdeskClient');
const { helpdeskSyncEnabled } = require('./helpdeskSync');

// The dashboard's Helpdesk card (Integrations page) talks to this service.
// Bring-your-own-key: the company connects with its OWN credential and KGT
// holds no helpdesk app.
//   Freshdesk   { provider: 'freshdesk', freshdeskDomain, apiKey }
//   Zoho Desk   { provider: 'zoho_desk', clientId, clientSecret, code, region,
//                 orgId?, departmentId? } — a Self Client from the company's own
//               Zoho API Console and a one-time code generated there.
// Connecting checks the credential against the provider first, so "connected"
// always means a link that works; everything secret is sealed (AES-256-GCM)
// and NEVER returned — the browser sees only status, the account label and the
// last 4 characters. One helpdesk per workspace: connecting replaces the old one.

const PROVIDERS = ['zoho_desk', 'freshdesk'];
const RECENT_LOG_LIMIT = 10;
const LOG_FIELDS = { id: true, provider: true, operation: true, status: true, externalTicketId: true, error: true, createdAt: true };
// How long the company should pick in "Time Duration" when generating the code.
const SUGGESTED_CODE_DURATION = '10 minutes';

class HelpdeskConfigError extends Error {
  constructor(message, statusCode = 400, code = undefined) {
    super(message);
    this.name = 'HelpdeskConfigError';
    this.statusCode = statusCode;
    if (code) this.code = code;
  }
}

/** Does this helpdesk row hold a credential KGT can use? */
function helpdeskHasCredential(row) {
  if (!row) return false;
  if (row.provider === 'freshdesk') return !!(row.apiKey && row.freshdeskDomain);
  if (row.authMode === 'self_client') return !!(row.clientId && row.clientSecret && row.refreshToken);
  return !!row.refreshToken; // legacy 'oauth' Zoho Desk row: shown as needing a reconnect
}

/**
 * Connection status, setup facts and recent activity. Never exposes a key,
 * token or client id.
 */
async function getHelpdeskStatus(tenantId, { prisma = defaultPrisma } = {}) {
  const row = await prisma.tenantHelpdeskIntegration.findUnique({ where: { tenantId } }).catch(() => null);
  let recentLogs = [];
  try {
    recentLogs = await prisma.helpdeskSyncLog.findMany({
      where: { tenantId }, orderBy: { createdAt: 'desc' }, take: RECENT_LOG_LIMIT, select: LOG_FIELDS
    });
  } catch { /* table empty/unavailable — status still renders */ }

  const view = connectionView(row, { hasCredential: helpdeskHasCredential(row) });
  if (row && !view.accountLabel && row.provider === 'freshdesk' && row.freshdeskDomain) {
    view.accountLabel = `${row.freshdeskDomain} (Freshdesk)`; // a Freshdesk row saved before labels existed
  }

  return {
    providers: PROVIDERS,
    configured: encryptionConfigured(), // this server can store keys safely
    syncEnabled: helpdeskSyncEnabled(),
    ...view,
    provider: row?.provider || null,
    isEnabled: row ? row.isEnabled : false,
    freshdeskDomain: row?.freshdeskDomain || null,
    region: row?.region || null,
    regionLabel: row?.region ? regionLabel(row.region) : null,
    regions: supportedRegions(),
    regionOptions: regionOptions(),
    orgId: row?.orgId || null,
    departmentId: row?.departmentId || null,
    connectedAt: row?.updatedAt || null,
    // What the Zoho Desk setup steps tell the company to type in its Self Client.
    deskScopes: DESK_SCOPES,
    deskScopeString: DESK_SCOPE_STRING,
    deskRequiredScopes: REQUIRED_DESK_SCOPES,
    codeDuration: SUGGESTED_CODE_DURATION,
    recentLogs
  };
}

/** An optional numeric Zoho Desk id the company typed in, or null when left empty. */
function optionalDeskId(value, kind, label) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  if (kind) return validateFormat(kind, raw);
  const s = readPasted(raw, label, 'departmentId');
  if (!/^\d{5,25}$/.test(s)) throw new CredentialError(`That doesn't look like a ${label} — it is a long number. Leave it empty to use the default.`, 400, { code: 'invalid_format', field: 'departmentId' });
  return s;
}

async function connectFreshdesk(input, { fetchImpl }) {
  const apiKey = validateFormat('freshdeskApiKey', input.apiKey);
  const { host, agentName } = await verifyFreshdesk({ domain: input.freshdeskDomain, apiKey, fetchImpl });
  return {
    provider: 'freshdesk',
    authMode: 'api_key',
    isEnabled: true,
    freshdeskDomain: host,
    apiKey: seal(apiKey),
    credentialHint: credentialHint(apiKey),
    accountLabel: agentName ? `${host} (Freshdesk, key of ${agentName})` : `${host} (Freshdesk)`,
    // clear any previous Zoho Desk link
    region: null, orgId: null, departmentId: null, clientId: null, clientSecret: null,
    refreshToken: null, accessToken: null, tokenExpiry: null,
    ...verifiedData()
  };
}

async function connectZohoDesk(input, { fetchImpl }) {
  const r = validRegion(input.region);
  if (!r) {
    throw new CredentialError(`Choose your Zoho data centre: ${REGIONS.map((x) => regionLabel(x)).join(', ')}.`, 400, { code: 'invalid_region' });
  }
  const orgId = optionalDeskId(input.orgId, 'zohoDeskOrgId');
  const departmentId = optionalDeskId(input.departmentId, null, 'Zoho Desk department ID');

  let tokens;
  try {
    tokens = await exchangeSelfClientCode({ clientId: input.clientId, clientSecret: input.clientSecret, code: input.code, region: r, fetchImpl });
  } catch (err) {
    // The shared exchange words its scope hint for Zoho CRM; Desk needs its own.
    if (err instanceof CredentialError && err.code === 'missing_scope') {
      throw new CredentialError(`Zoho did not accept the scopes on that code. Generate a new code with exactly: ${DESK_SCOPE_STRING}`, 400, { code: 'missing_scope' });
    }
    throw err;
  }

  let desk;
  try {
    desk = await verifyZohoDeskAccess({
      accessToken: tokens.accessToken, region: tokens.region, scopes: tokens.scopes, orgId, departmentId, fetchImpl
    });
  } catch (err) {
    // Not stored, so leave nothing alive at Zoho either.
    await revokeRefreshToken({ refreshToken: tokens.refreshToken, region: tokens.region, fetchImpl });
    throw err;
  }

  const where = [desk.orgName, desk.departmentName].filter(Boolean).join(' · ');
  return {
    tokens,
    data: {
      provider: 'zoho_desk',
      authMode: 'self_client',
      isEnabled: true,
      region: tokens.region,
      orgId: desk.orgId,
      departmentId: desk.departmentId,
      clientId: seal(tokens.clientId),
      clientSecret: seal(tokens.clientSecret),
      refreshToken: seal(tokens.refreshToken),
      accessToken: seal(tokens.accessToken),
      tokenExpiry: tokens.tokenExpiry,
      credentialHint: credentialHint(tokens.clientId),
      accountLabel: where
        ? `${where} (Zoho Desk, ${regionLabel(tokens.region)})`
        : `Zoho Desk, ${regionLabel(tokens.region)}`,
      // clear any previous Freshdesk link
      freshdeskDomain: null, apiKey: null,
      ...verifiedData()
    }
  };
}

/** The company's own earlier Zoho Desk refresh token on a row, if any. */
function ownDeskRefreshToken(row) {
  if (!row || row.provider !== 'zoho_desk' || row.authMode !== 'self_client') return null;
  return unseal(row.refreshToken, { integrationId: row.id });
}

/**
 * Connect (or re-connect) a workspace's helpdesk with the company's own
 * credential. Verifies it against the provider, then stores it sealed. A
 * replaced Zoho Desk Self Client connection is switched off at Zoho.
 * @returns {Promise<object>} the new status (getHelpdeskStatus)
 * @throws {CredentialError|HelpdeskConfigError} plain words, safe to show
 */
async function connectHelpdesk(tenantId, input = {}, { prisma = defaultPrisma, fetchImpl = fetch } = {}) {
  const provider = String(input.provider || '').trim().toLowerCase();
  if (!PROVIDERS.includes(provider)) throw new HelpdeskConfigError('Choose Zoho Desk or Freshdesk.', 400, 'invalid_provider');
  assertCanSeal(); // refuse before calling the provider if the key could not be stored safely

  const existing = await prisma.tenantHelpdeskIntegration.findUnique({ where: { tenantId } }).catch(() => null);

  let data;
  let newRefreshToken = null;
  if (provider === 'freshdesk') {
    data = await connectFreshdesk(input, { fetchImpl });
  } else {
    const result = await connectZohoDesk(input, { fetchImpl });
    data = result.data;
    newRefreshToken = result.tokens.refreshToken;
  }

  await prisma.tenantHelpdeskIntegration.upsert({
    where: { tenantId }, update: data, create: { tenantId, ...data }
  });

  const old = ownDeskRefreshToken(existing);
  if (old && old !== newRefreshToken) await revokeRefreshToken({ refreshToken: old, region: existing.region, fetchImpl });

  logger.info('[helpdesk] connected with the company\'s own credential', { tenantId, provider, region: data.region || undefined });
  return getHelpdeskStatus(tenantId, { prisma });
}

/** Turn ticket mirroring on/off without disconnecting. */
async function setHelpdeskEnabled(tenantId, isEnabled, { prisma = defaultPrisma } = {}) {
  const row = await prisma.tenantHelpdeskIntegration.findUnique({ where: { tenantId } });
  if (!row) throw new HelpdeskConfigError('No helpdesk is connected.', 404, 'not_connected');
  await prisma.tenantHelpdeskIntegration.update({ where: { tenantId }, data: { isEnabled: !!isEnabled } });
  return { isEnabled: !!isEnabled };
}

/**
 * Remove a workspace's helpdesk connection entirely. A Zoho Desk Self Client
 * connection is switched off at Zoho first (best effort). Idempotent.
 * @returns {Promise<{ connected: false, status: 'not_connected', note: string|null, provider?: string }>} provider: the one removed
 */
async function disconnectHelpdesk(tenantId, { prisma = defaultPrisma, fetchImpl = fetch } = {}) {
  const row = await prisma.tenantHelpdeskIntegration.findUnique({ where: { tenantId } }).catch(() => null);
  if (!row) return { connected: false, status: 'not_connected', note: null };

  const refreshToken = ownDeskRefreshToken(row);
  const revoked = refreshToken ? await revokeRefreshToken({ refreshToken, region: row.region, fetchImpl }) : false;
  await prisma.tenantHelpdeskIntegration.deleteMany({ where: { tenantId } });
  logger.info('[helpdesk] disconnected', { tenantId, provider: row.provider, revoked });

  let note = 'KGT has deleted its copy of your helpdesk connection.';
  if (row.provider === 'freshdesk') {
    note = 'KGT has deleted its copy of your Freshdesk API key. To switch the key itself off, reset it in Freshdesk → your profile picture → Profile settings.';
  } else if (row.authMode === 'self_client') {
    note = revoked
      ? 'KGT has switched off its access in Zoho and deleted its copy of your Self Client. You can also delete the Self Client in the Zoho API Console.'
      : 'KGT has deleted its copy of your Self Client, but Zoho could not be reached to switch the access off. Delete the Self Client in the Zoho API Console to be sure.';
  }
  return { connected: false, status: 'not_connected', note, provider: row.provider };
}

module.exports = {
  HelpdeskConfigError,
  PROVIDERS,
  getHelpdeskStatus,
  connectHelpdesk,
  setHelpdeskEnabled,
  disconnectHelpdesk,
  helpdeskHasCredential
};
