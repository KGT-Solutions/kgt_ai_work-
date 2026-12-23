const crypto = require('crypto');

// Per-company tokens for the inbound Zoho status webhook (routes/crmWebhook.routes.js).
//
// Zoho workflows POST to /api/v1/webhooks/zoho with a token. If every company
// were given the one platform ZOHO_WEBHOOK_SECRET, any company that set up Zoho
// would hold a key that also works for every OTHER company: naming another
// company's slug in the payload would change that company's lead statuses.
//
// So each company gets its own token instead, derived from the platform secret
// and its tenant id with HMAC-SHA256. Nothing new is stored (no migration), the
// token is stable for as long as ZOHO_WEBHOOK_SECRET is unchanged, and a token
// only ever works together with its own company. The platform secret itself
// is never accepted by any webhook and never shown to a company: it only
// derives the per-company tokens, so KGT holds no master key to a company's leads.

function platformSecret() {
  return String(process.env.ZOHO_WEBHOOK_SECRET || '').trim();
}

/** The company's own webhook token, or null when webhooks are not configured. */
function zohoWebhookToken(tenantId) {
  const secret = platformSecret();
  if (!secret || !tenantId) return null;
  return crypto.createHmac('sha256', secret).update(`zoho-webhook:v1:${tenantId}`).digest('hex');
}

/** Timing-safe string equality for any lengths. */
function safeEqual(a, b) {
  const ba = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

/**
 * The webhook address (path and query) a company pastes into its Zoho workflow,
 * or null when webhooks are not configured. Relative to the API's public URL.
 */
function zohoWebhookPath(tenant) {
  const token = zohoWebhookToken(tenant?.id);
  if (!token || !tenant?.slug) return null;
  const qs = new URLSearchParams({ tenant: tenant.slug, token }).toString();
  return `/api/v1/webhooks/zoho?${qs}`;
}

// ── HubSpot. A company's own Private App sends its webhooks to an address that
// carries that company's own token (HubSpot cannot add a custom header), so the
// same per-company HMAC is used, under a different label: a Zoho token never
// works for HubSpot and vice versa. No KGT HubSpot app or app secret involved.

/** The company's own HubSpot webhook token, or null when webhooks are not configured. */
function hubspotWebhookToken(tenantId) {
  const secret = platformSecret();
  if (!secret || !tenantId) return null;
  return crypto.createHmac('sha256', secret).update(`hubspot-webhook:v1:${tenantId}`).digest('hex');
}

/** The Target URL path + query a company pastes into its Private App's Webhooks tab, or null. */
function hubspotWebhookPath(tenant) {
  const token = hubspotWebhookToken(tenant?.id);
  if (!token || !tenant?.slug) return null;
  const qs = new URLSearchParams({ tenant: tenant.slug, token }).toString();
  return `/api/v1/webhooks/hubspot?${qs}`;
}

module.exports = { zohoWebhookToken, zohoWebhookPath, hubspotWebhookToken, hubspotWebhookPath, platformSecret, safeEqual };
