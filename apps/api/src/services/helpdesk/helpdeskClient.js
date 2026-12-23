const {
  resolveDomains, refreshAccessToken, tokenIsFresh, regionLabel
} = require('../crm/zohoAuth');
const {
  CredentialError, providerRequest, normalizeFreshdeskDomain, unseal, seal
} = require('../shared/byokCredentials');
const { logger } = require('../../lib/logger');

// Helpdesk protocol for the two providers a company can connect, both with the
// company's OWN credential (bring-your-own-key). KGT holds no helpdesk app.
//
//   Freshdesk   Basic auth with the company's API key over
//               https://<account>.freshdesk.com/api/v2 (authMode 'api_key').
//   Zoho Desk   The company's own Self Client, made in its own Zoho API Console
//               (authMode 'self_client'). The row holds the sealed Client ID,
//               Client Secret and refresh token; access tokens are minted with
//               THAT client (crm/zohoAuth.refreshAccessToken) at the company's
//               data centre. The Desk API lives at desk.zoho.<tld>.
//               Legacy rows (authMode 'oauth') used a KGT app and must reconnect.
//
// Every call goes through shared/byokCredentials.providerRequest: allowlisted
// hosts only (*.freshdesk.com, desk.zoho.*), https, a timeout, the public-only
// dispatcher, and errors in plain words that never carry a provider's body.
// Everything is injectable (fetchImpl) and nothing here logs a secret.

// Zoho Desk hosts per data centre. The accounts host (token minting) comes from
// zohoAuth.resolveDomains; only the Desk API host differs from the CRM's.
const DESK_DOMAINS = {
  com: 'https://desk.zoho.com',
  in: 'https://desk.zoho.in',
  eu: 'https://desk.zoho.eu',
  au: 'https://desk.zoho.com.au',
  jp: 'https://desk.zoho.jp',
  ca: 'https://desk.zohocloud.ca',
  sa: 'https://desk.zoho.sa'
};

// What the company types in the Self Client "Scope" box when it generates the
// code for Zoho Desk. tickets.CREATE files the ticket (contacts.CREATE lets Zoho
// Desk add the visitor as a contact with it); tickets.READ and basic.READ let
// KGT check the connection and find the organization and department.
const DESK_SCOPES = [
  'Desk.tickets.CREATE',
  'Desk.tickets.READ',
  'Desk.contacts.CREATE',
  'Desk.basic.READ'
];
const REQUIRED_DESK_SCOPES = ['Desk.tickets.CREATE', 'Desk.basic.READ'];
const DESK_SCOPE_STRING = DESK_SCOPES.join(',');

class HelpdeskError extends Error {
  constructor(message, statusCode = 502, { retryable = false, authFailure = false } = {}) {
    super(message);
    this.name = 'HelpdeskError';
    this.statusCode = statusCode;
    this.retryable = retryable;
    this.authFailure = authFailure;
  }
}

/**
 * A Freshdesk account base URL (https://<account>.freshdesk.com). Accepts
 * "acme", "acme.freshdesk.com" or a pasted address; anything that is not a
 * *.freshdesk.com account is refused, so a typed-in domain can never point the
 * server somewhere else.
 */
function freshdeskBase(domain) {
  return normalizeFreshdeskDomain(domain);
}

function deskApiBase(region) {
  const { region: r } = resolveDomains(region);
  return `${DESK_DOMAINS[r] || DESK_DOMAINS.com}/api/v1`;
}

const basicAuth = (apiKey) => `Basic ${Buffer.from(`${apiKey}:X`).toString('base64')}`;

// ── Freshdesk ────────────────────────────────────────────────────────────────

/**
 * Confirm a domain + API key work, and that the key's agent may see tickets.
 * @returns {Promise<{ base: string, host: string, agentName: string|null }>}
 * @throws {CredentialError} in plain words
 */
async function verifyFreshdesk({ domain, apiKey, fetchImpl = fetch }) {
  const base = freshdeskBase(domain);
  const host = new URL(base).hostname;
  const headers = { authorization: basicAuth(apiKey) };

  let agentName = null;
  try {
    const { data } = await providerRequest({
      provider: 'freshdesk', url: `${base}/api/v2/agents/me`, headers, label: 'Freshdesk key check', fetchImpl
    });
    const contact = data && typeof data === 'object' ? data.contact : null;
    agentName = contact?.name ? String(contact.name).slice(0, 80) : null;
  } catch (err) {
    throw freshdeskVerifyError(err, host, 'key');
  }
  try {
    await providerRequest({
      provider: 'freshdesk', url: `${base}/api/v2/tickets?per_page=1`, headers, label: 'Freshdesk tickets check', fetchImpl
    });
  } catch (err) {
    throw freshdeskVerifyError(err, host, 'tickets');
  }
  return { base, host, agentName };
}

function freshdeskVerifyError(err, host, step) {
  if (!(err instanceof CredentialError)) return err;
  if (err.code === 'host_not_allowed' || err.providerStatus === 404) {
    return new CredentialError(`There is no Freshdesk account at ${host}. Check the address you sign in to Freshdesk with.`, 400, { code: 'not_found' });
  }
  if (err.code === 'rejected' && step === 'key' && err.providerStatus === 401) {
    return new CredentialError('Freshdesk did not accept this API key. Copy it again from Freshdesk → your profile picture → Profile settings → View API key.', 400, { code: 'rejected', authFailure: true, providerStatus: 401 });
  }
  if (err.code === 'rejected') {
    return new CredentialError('This Freshdesk API key belongs to an agent who cannot see or create tickets. Use the key of an agent with ticket access (an admin is simplest).', 400, { code: 'missing_scope', authFailure: true, providerStatus: err.providerStatus });
  }
  return err;
}

/**
 * Create a Freshdesk ticket. Freshdesk requires a requester, so a contact email
 * is mandatory here; callers skip the push when they have none yet.
 * @returns {Promise<{ externalId: string }>}
 */
async function createFreshdeskTicket({ domain, apiKey, ticket, fetchImpl = fetch }) {
  if (!apiKey) {
    throw new CredentialError('The saved Freshdesk key can no longer be read. Disconnect and connect Freshdesk again.', 400, { code: 'unreadable', authFailure: true });
  }
  if (!ticket?.email) throw new HelpdeskError('Freshdesk needs a requester email', 400);
  const body = {
    subject: ticket.subject,
    description: ticket.description,
    email: ticket.email,
    priority: ticket.priority || 2, // 1 low … 4 urgent; 2 = medium
    status: 2, // open
    source: 7, // chat
    tags: ticket.tags || []
  };
  const { data } = await providerRequest({
    provider: 'freshdesk', url: `${freshdeskBase(domain)}/api/v2/tickets`, method: 'POST',
    headers: { authorization: basicAuth(apiKey) }, body, label: 'Freshdesk ticket create', fetchImpl
  });
  if (!data?.id) throw new HelpdeskError('Freshdesk did not return a ticket id', 502);
  return { externalId: String(data.id) };
}

// ── Zoho Desk ────────────────────────────────────────────────────────────────

/** The scopes the granted list plainly lacks (Desk.tickets.ALL / Desk.basic.ALL count). */
function missingDeskScopes(granted) {
  if (!granted) return [];
  const g = granted.map((s) => String(s).toLowerCase());
  if (g.includes('desk.all')) return [];
  return REQUIRED_DESK_SCOPES.filter((need) => {
    const n = need.toLowerCase();
    const module = n.replace(/\.[a-z]+$/, '');            // desk.tickets
    const op = n.slice(module.length + 1);                // create
    const ok = op === 'read' ? ['read', 'all'] : [op, 'write', 'all'];
    return !g.some((s) => ok.some((o) => s === `${module}.${o}`));
  });
}

const deskHeaders = (token, orgId) => ({
  authorization: `Zoho-oauthtoken ${token}`,
  ...(orgId ? { orgId: String(orgId) } : {})
});

const listOf = (data) => (Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : []);

/**
 * Prove a fresh Self Client connection can file tickets in Zoho Desk, and pick
 * the organization and department they land in.
 *   - orgId given → it must be one of the company's Desk organizations;
 *     otherwise the default one (or the only one) is used.
 *   - departmentId given → it must be an enabled department there; otherwise
 *     the default department (or the first enabled one) is used.
 * @returns {Promise<{ orgId: string, orgName: string|null, departmentId: string, departmentName: string|null }>}
 * @throws {CredentialError} in plain words
 */
async function verifyZohoDeskAccess({ accessToken, region, scopes = null, orgId = null, departmentId = null, fetchImpl = fetch }) {
  const missing = missingDeskScopes(scopes);
  if (missing.length) {
    throw new CredentialError(`That code is missing ${missing.join(', ')}. Generate a new code with exactly: ${DESK_SCOPE_STRING}`, 400, { code: 'missing_scope' });
  }
  const base = deskApiBase(region);
  const call = async (path, label, org) => {
    try {
      return (await providerRequest({ provider: 'zoho', url: `${base}${path}`, headers: deskHeaders(accessToken, org), label, fetchImpl })).data;
    } catch (err) {
      if (err instanceof CredentialError && (err.code === 'rejected' || err.code === 'provider_refused')) {
        throw new CredentialError(`Zoho Desk would not let this connection ${label.toLowerCase()}. Generate a new code with exactly: ${DESK_SCOPE_STRING} — and check that the Zoho user who made the Self Client is a Zoho Desk agent at the ${regionLabel(region)} data centre.`, 400, { code: 'missing_scope', providerStatus: err.providerStatus });
      }
      throw err;
    }
  };

  const orgs = listOf(await call('/organizations', 'Read your organizations'));
  if (!orgs.length) {
    throw new CredentialError(`No Zoho Desk organization was found for this Zoho user at the ${regionLabel(region)} data centre. Open Zoho Desk once with this user (or pick the right data centre) and try again.`, 400, { code: 'no_desk_org' });
  }
  let org;
  if (orgId) {
    org = orgs.find((o) => String(o.id) === String(orgId));
    if (!org) throw new CredentialError('That Zoho Desk organization ID is not one this Zoho user belongs to. Check it in Zoho Desk → Setup → Developer Space → API, or leave it empty to use your default organization.', 400, { code: 'org_not_found' });
  } else {
    org = orgs.length === 1 ? orgs[0] : orgs.find((o) => o.isDefault === true);
    if (!org) throw new CredentialError('This Zoho user belongs to several Zoho Desk organizations. Enter the organization ID (Zoho Desk → Setup → Developer Space → API) and connect again with a new code.', 400, { code: 'choose_org' });
  }
  const theOrgId = String(org.id);

  const departments = listOf(await call('/departments?isEnabled=true&limit=100', 'Read your departments', theOrgId))
    .filter((d) => d && d.id && d.isEnabled !== false);
  let dept;
  if (departmentId) {
    dept = departments.find((d) => String(d.id) === String(departmentId));
    if (!dept) throw new CredentialError('That department ID is not an active department in this Zoho Desk organization. Leave it empty to use the default department.', 400, { code: 'department_not_found' });
  } else {
    dept = departments.find((d) => d.isDefault === true) || departments[0];
    if (!dept) throw new CredentialError('This Zoho Desk organization has no active department to file tickets in. Turn one on in Zoho Desk → Setup → Departments and try again.', 400, { code: 'no_department' });
  }

  // tickets.READ: proves the token reaches the ticket module at all.
  await call('/tickets?limit=1', 'Read tickets', theOrgId);

  return {
    orgId: theOrgId,
    orgName: org.companyName ? String(org.companyName).slice(0, 120) : (org.portalName ? String(org.portalName).slice(0, 120) : null),
    departmentId: String(dept.id),
    departmentName: dept.name ? String(dept.name).slice(0, 80) : null
  };
}

/**
 * A Zoho Desk access token for the integration: the cached one while fresh,
 * otherwise a new one minted with the row's own Self Client (cached back,
 * sealed, when prisma is given — best effort).
 * @returns {Promise<{ accessToken: string, cached: boolean }>}
 */
async function deskAccessToken({ integration, prisma = null, fetchImpl = fetch, now = Date.now(), force = false }) {
  // A row made through the old KGT Zoho app is never used, not even its cached token.
  if (integration?.authMode !== 'self_client') {
    throw new HelpdeskError('This Zoho Desk connection used the old KGT sign-in, which is no longer supported. Disconnect it and connect again with your own Zoho Self Client.', 400, { authFailure: true });
  }
  if (!force && tokenIsFresh(integration, now)) {
    const cached = unseal(integration.accessToken, { integrationId: integration.id });
    if (cached) return { accessToken: cached, cached: true };
  }
  // refreshAccessToken reads authMode, region and the sealed client + refresh
  // token, so it works for a helpdesk row exactly as for a CRM row; the
  // apiDomain it returns is the CRM host, which Desk ignores (deskApiBase).
  const fresh = await refreshAccessToken({ integration, fetchImpl, now });
  if (prisma?.tenantHelpdeskIntegration?.update && integration.id) {
    try {
      await prisma.tenantHelpdeskIntegration.update({
        where: { id: integration.id },
        data: { accessToken: seal(fresh.accessToken), tokenExpiry: fresh.tokenExpiry }
      });
    } catch (err) {
      logger.warn('[helpdesk] could not cache a refreshed Zoho Desk token', { integrationId: integration.id, code: err?.code });
    }
  }
  return { accessToken: fresh.accessToken, cached: false };
}

/**
 * Create a Zoho Desk ticket. Zoho Desk requires a department and a contact; the
 * contact is created from the visitor's email/name inline. A cached token that
 * Zoho rejects is replaced once with a freshly minted one.
 * @returns {Promise<{ externalId: string }>}
 */
async function createZohoDeskTicket({ integration, ticket, prisma = null, fetchImpl = fetch, now = Date.now() }) {
  if (!integration?.orgId) throw new HelpdeskError('Zoho Desk needs an organization id', 400);
  if (!integration?.departmentId) throw new HelpdeskError('Zoho Desk needs a department id', 400);
  const contact = { lastName: ticket.contactName || 'Website visitor' };
  if (ticket.email) contact.email = ticket.email;
  const body = {
    subject: ticket.subject,
    description: ticket.description,
    departmentId: String(integration.departmentId),
    channel: 'Chat',
    contact
  };
  const post = (accessToken) => providerRequest({
    provider: 'zoho', url: `${deskApiBase(integration.region)}/tickets`, method: 'POST',
    headers: deskHeaders(accessToken, integration.orgId), body, label: 'Zoho Desk ticket create', fetchImpl
  });

  const first = await deskAccessToken({ integration, prisma, fetchImpl, now });
  let res;
  try {
    res = await post(first.accessToken);
  } catch (err) {
    if (!(first.cached && err instanceof CredentialError && err.providerStatus === 401)) throw err;
    const again = await deskAccessToken({ integration, prisma, fetchImpl, now, force: true });
    res = await post(again.accessToken);
  }
  if (!res.data?.id) throw new HelpdeskError('Zoho Desk did not return a ticket id', 502);
  return { externalId: String(res.data.id) };
}

module.exports = {
  HelpdeskError,
  freshdeskBase,
  deskApiBase,
  DESK_DOMAINS,
  DESK_SCOPES,
  REQUIRED_DESK_SCOPES,
  DESK_SCOPE_STRING,
  missingDeskScopes,
  verifyFreshdesk,
  createFreshdeskTicket,
  verifyZohoDeskAccess,
  createZohoDeskTicket,
  deskAccessToken
};
