const defaultPrisma = require('../../lib/prisma');
const { logger } = require('../../lib/logger');
const { crmSyncEnabled } = require('./zohoSync');

// Mirror a support-form ticket's visitor into the tenant's connected CRM as a
// contact, WITHOUT creating a Lead row — tickets stay in Tickets (the feature's
// split: consultancy → Leads, ticket → Tickets), this only adds the person to
// the CRM so sales/success has them. It reuses each provider's own contact
// upsert and token handling (the same calls the lead sync uses), so field
// mapping and auth stay consistent.
//
// Fire-and-forget and defensive: a down, unconfigured or misconfigured CRM only
// logs — it never affects ticket filing or the chat reply. Providers are
// required lazily to avoid a load-time cycle and so neither module loads unless
// it's actually used.

/**
 * @param {{ tenant: {id, slug?}, ticket: { id, contactEmail, visitorName, contactPhone, source } }} args
 * @param {object} [deps] { prisma, fetchImpl, getToken, now } — forwarded for tests
 * @returns {Promise<object>} a result describing what happened (never rejects)
 */
async function syncTicketToCrm({ tenant, ticket }, deps = {}) {
  const prisma = deps.prisma || defaultPrisma;
  let integration;
  try {
    if (!crmSyncEnabled()) return { skipped: 'disabled' };
    const email = ticket && ticket.contactEmail;
    if (!email) return { skipped: 'no-email' }; // nothing to key a contact on

    try {
      integration = await prisma.tenantCRMIntegration.findUnique({ where: { tenantId: tenant.id } });
    } catch (err) {
      logger.error(`[crm] ticket ${ticket.id} contact mirror: could not load integration (tenant ${tenant.slug || tenant.id}): ${err.message}`);
      return { skipped: 'lookup-failed' };
    }
    if (!integration || !integration.isEnabled) return { skipped: 'no-integration' };
    // Only the company's own key is used; an old KGT-app row has to reconnect.
    const ownKey = integration.provider === 'HUBSPOT' ? 'token' : 'self_client';
    if (integration.authMode !== ownKey) return { skipped: 'needs_reconnect' };

    const lead = { email }; // the provider helpers only read `.email` off this
    const extra = { name: ticket.visitorName || null, phone: ticket.contactPhone || null, source: ticket.source || 'support_form' };
    const fieldMapping = integration.fieldMapping || {};
    const ctx = { tenant, ticket, integration, lead, extra, fieldMapping, prisma, deps };

    const result = integration.provider === 'HUBSPOT'
      ? await mirrorHubspot(ctx)
      : await mirrorZoho(ctx); // ZOHO (default) upserts to its Contacts module
    if (result && result.synced) {
      await noteOutcome(prisma, integration, null);
      await noteActivity(prisma, tenant, integration, result.created ? 'Created a contact for a support ticket.' : 'Updated a contact for a support ticket.');
    }
    return result;
  } catch (err) {
    await noteOutcome(prisma, integration, err);
    await noteActivity(prisma, tenant, integration, null, err);
    logger.error(`[crm] ticket ${ticket && ticket.id} contact mirror FAILED (tenant ${tenant && (tenant.slug || tenant.id)}): ${err.message}`);
    return { synced: false, error: err.message };
  }
}

// The company's own key (HubSpot token / Zoho Self Client): tell its
// Integrations page whether it still works. Legacy rows are left alone.
async function noteOutcome(prisma, integration, err) {
  if (!integration || !['token', 'self_client'].includes(integration.authMode)) return;
  const { recordSyncOutcome } = require('../shared/byokCredentials');
  await recordSyncOutcome(prisma.tenantCRMIntegration, { id: integration.id }, err);
}

// The company's activity list (services/integrationActivity.js). Never throws.
async function noteActivity(prisma, tenant, integration, message, err = null) {
  if (!integration || !tenant?.id) return;
  const activity = require('../integrationActivity');
  const base = { tenantId: tenant.id, integration: integration.provider === 'HUBSPOT' ? 'hubspot' : 'zoho_crm', action: 'contact.sent' };
  if (err) return activity.recordFailure(base, err, { prisma });
  return activity.recordEvent({ ...base, message }, { prisma });
}

async function mirrorHubspot({ tenant, ticket, integration, lead, extra, fieldMapping, prisma, deps }) {
  if (integration.provider !== 'HUBSPOT') return { skipped: `provider-${integration.provider}` };
  const { getAccessToken } = require('./hubspotAuth');
  const { upsertContactRecord, contactProperties } = require('./hubspotSync');
  const fetchImpl = deps.fetchImpl || fetch;
  const now = deps.now || Date.now();
  const { accessToken, apiDomain } = await (deps.getToken || getAccessToken)({ integration, prisma, fetchImpl, now });
  // No lifecycle stage: contactProperties places a sales lead at "lead", but a
  // support visitor is usually an existing customer, and stamping "lead" on a
  // ticket would demote that contact (or be refused by HubSpot as a backwards
  // move, failing the whole upsert). Name, email and phone only.
  const { lifecyclestage, ...properties } = contactProperties({ lead, fieldMapping, extra }); // eslint-disable-line no-unused-vars
  const { crmRecordId, created } = await upsertContactRecord({ apiDomain, token: accessToken, email: lead.email, properties, fetchImpl });
  logger.info(`[crm] ticket ${ticket.id} ${created ? 'created' : 'updated'} HubSpot contact ${crmRecordId} (tenant ${tenant.slug || tenant.id})`);
  return { synced: true, crmRecordId, created };
}

async function mirrorZoho({ tenant, ticket, integration, lead, extra, fieldMapping, prisma, deps }) {
  const { getAccessToken } = require('./zohoAuth');
  const { upsertContactRecord, contactFields, duplicateCheckFields } = require('./zohoSync');
  const fetchImpl = deps.fetchImpl || fetch;
  const now = deps.now || Date.now();
  const { accessToken, apiDomain } = await (deps.getToken || getAccessToken)({ integration, prisma, fetchImpl, now });
  // Zoho's Contacts module, NOT its Leads pipeline. This mirrors the HubSpot path
  // above (a Contact, no lead lifecycle stage) and honours this module's contract:
  // a ticket stays a ticket, the visitor is only added to the CRM. Upserting to
  // /Leads would drop a support visitor into sales — the bug this fixed.
  const fields = contactFields({ lead, fieldMapping, extra });
  const { crmRecordId, created } = await upsertContactRecord({
    apiDomain, token: accessToken, fields, duplicateCheck: duplicateCheckFields(fieldMapping, extra), fetchImpl
  });
  logger.info(`[crm] ticket ${ticket.id} ${created ? 'created' : 'updated'} Zoho contact ${crmRecordId} (tenant ${tenant.slug || tenant.id})`);
  return { synced: true, crmRecordId, created };
}

module.exports = { syncTicketToCrm };
