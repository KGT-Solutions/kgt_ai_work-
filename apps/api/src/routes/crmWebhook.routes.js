const express = require('express');
const prisma = require('../lib/prisma');
const { applyInboundStatus } = require('../services/crm/zohoSync');
const { applyInboundStatus: applyHubspotStatus } = require('../services/crm/hubspotSync');
const { createIpRateLimiter } = require('../utils/ipRateLimit');
const { zohoWebhookToken, hubspotWebhookToken, platformSecret, safeEqual } = require('../services/crm/zohoWebhookToken');

// Inbound CRM webhooks: a sales rep changing a lead's status inside Zoho
// mirrors back into KGT Orb in real time.
//
//   POST /api/v1/webhooks/zoho?tenant=<slug>&token=<token>   (public; token authenticated)
//
// Zoho workflow "webhook" notifications are configured to POST here with a
// token (header x-zoho-webhook-token or ?token=): the company's own token,
// shown to it as `statusWebhookPath` on GET /client/workspace/crm. KGT's own
// ZOHO_WEBHOOK_SECRET only derives those tokens; it is never accepted itself. The payload is deliberately read loosely — Zoho's
// field names depend on how the workflow is set up — so we accept the record
// id, the new status and (optionally) the email/tenant under several common
// keys. The handler NEVER throws into Express: an unmatched or malformed
// event is acknowledged with a reason, not a 500, so Zoho doesn't hammer us
// with retries over something we can't act on.
const router = express.Router();

// Per-IP flood/brute-force guard, ahead of the shared-secret check so repeated
// token guesses are throttled before any comparison runs. Backed by the shared
// store (Redis in production), so the limit holds across replicas. Default 30
// requests/minute/IP — plenty for a real Zoho workflow, far below a brute force.
const isWebhookRateLimited = createIpRateLimiter({
  name: 'crm-webhook',
  max: Number(process.env.CRM_WEBHOOK_RATE_LIMIT_MAX || 30),
  windowMs: Number(process.env.CRM_WEBHOOK_RATE_LIMIT_WINDOW_MIN || 1) * 60 * 1000
});

const pick = (...vals) => vals.find((v) => v !== undefined && v !== null && v !== '');

const findTenantBySlug = (slug) => prisma.tenant.findUnique({ where: { slug: String(slug) } }).catch(() => null);

router.post('/zoho', async (req, res) => {
  // Throttle before touching the secret, so brute-forcing the token is bounded.
  if (await isWebhookRateLimited(req.ip)) {
    return res.status(429).json({ error: 'Too many requests' });
  }

  if (!platformSecret()) return res.status(503).json({ error: 'CRM webhooks are not configured' });

  const body = req.body || {};
  const provided = req.get('x-zoho-webhook-token') || req.query.token;
  const querySlug = pick(req.query.tenant);
  const bodySlug = pick(body.tenant);

  // Only a company's OWN token is accepted (services/crm/zohoWebhookToken.js),
  // and only together with that company named; the lead lookup is then locked
  // to it, so one company's token can never change another company's leads.
  // There is no KGT master key: the platform secret itself is never accepted.
  const slug = pick(querySlug, bodySlug);
  // Naming two different companies is refused rather than guessed at.
  if (!slug || !provided || (querySlug && bodySlug && String(querySlug) !== String(bodySlug))) {
    return res.status(401).json({ error: 'Invalid webhook token' });
  }
  const tenant = await findTenantBySlug(slug);
  const expected = tenant ? zohoWebhookToken(tenant.id) : null;
  if (!expected || !safeEqual(provided, expected)) {
    return res.status(401).json({ error: 'Invalid webhook token' });
  }
  const tenantId = tenant.id;

  // Only while this company is connected to Zoho with its own Self Client.
  const integration = await prisma.tenantCRMIntegration.findUnique({
    where: { tenantId }, select: { provider: true, authMode: true }
  }).catch(() => null);
  if (!integration || integration.provider !== 'ZOHO' || integration.authMode !== 'self_client') {
    return res.status(200).json({ ok: true, updated: false, reason: 'zoho-not-connected' });
  }

  const first = Array.isArray(body.data) ? body.data[0] || {} : {};
  const recordId = pick(body.recordId, body.record_id, body.id, first.id);
  const zohoStatus = pick(body.status, body.Lead_Status, body.leadStatus, first.Lead_Status, first.status);
  const email = pick(body.email, body.Email, first.Email);

  if (!recordId && !email) return res.status(200).json({ ok: true, updated: false, reason: 'no-record-identifier' });
  if (!zohoStatus) return res.status(200).json({ ok: true, updated: false, reason: 'no-status' });

  const result = await applyInboundStatus({ recordId, zohoStatus, tenantId, email });
  return res.status(200).json({ ok: true, ...result });
});

// ── Inbound HubSpot webhooks (Feature 9): a sales rep changing a contact's
// lifecycle stage or lead status inside HubSpot mirrors back into KGT Orb.
//
//   POST /api/v1/webhooks/hubspot?tenant=<slug>&token=<token>   (public; token authenticated)
//
// HubSpot POSTs an ARRAY of event objects (portalId, objectId, propertyName,
// propertyValue, subscriptionType). The company's own Private App posts to the
// Target URL it was shown (GET /client/workspace/crm/hubspot → webhookPath),
// which names the company and carries its OWN token. KGT has no HubSpot app, so
// there is no app signature to check and no other way in. The handler NEVER
// throws into Express: an event we can't act on is acknowledged with a reason,
// so HubSpot doesn't retry forever.

const isHubspotWebhookRateLimited = createIpRateLimiter({
  name: 'crm-webhook-hubspot',
  max: Number(process.env.CRM_WEBHOOK_RATE_LIMIT_MAX || 30),
  windowMs: Number(process.env.CRM_WEBHOOK_RATE_LIMIT_WINDOW_MIN || 1) * 60 * 1000
});

// Only these contact property changes carry a status we map back.
const STATUS_PROPERTIES = new Set(['hs_lead_status', 'lifecyclestage']);

router.post('/hubspot', async (req, res) => {
  if (await isHubspotWebhookRateLimited(req.ip)) {
    return res.status(429).json({ error: 'Too many requests' });
  }

  // The company's own token, valid only with that company named. Such a request
  // can only ever touch that company, and only events from the HubSpot account
  // it connected.
  if (!platformSecret()) return res.status(503).json({ error: 'HubSpot webhooks are not configured' });
  const slug = pick(req.query.tenant);
  const tenant = slug ? await findTenantBySlug(slug) : null;
  const expected = tenant ? hubspotWebhookToken(tenant.id) : null;
  const provided = req.get('x-hubspot-webhook-token') || req.query.token;
  // Both must be present: two empty strings would otherwise compare equal.
  if (!expected || !provided || !safeEqual(provided, expected)) {
    return res.status(401).json({ error: 'Invalid webhook token' });
  }
  const integration = await prisma.tenantCRMIntegration.findUnique({
    where: { tenantId: tenant.id }, select: { provider: true, portalId: true, authMode: true }
  }).catch(() => null);
  if (!integration || integration.provider !== 'HUBSPOT' || integration.authMode !== 'token') {
    return res.status(200).json({ ok: true, processed: 0, reason: 'hubspot-not-connected' });
  }
  const tenantId = tenant.id;
  const portalIdOnFile = integration.portalId ? String(integration.portalId) : null;

  // HubSpot sends an array of events; a single object is tolerated too.
  const events = Array.isArray(req.body) ? req.body : (req.body ? [req.body] : []);
  if (!events.length) return res.status(200).json({ ok: true, processed: 0 });

  let updated = 0;
  const results = [];

  for (const ev of events.slice(0, 100)) {
    const propertyName = ev?.propertyName;
    if (!STATUS_PROPERTIES.has(String(propertyName))) { results.push({ reason: 'ignored-property' }); continue; }
    const portalId = ev?.portalId != null ? String(ev.portalId) : null;
    const recordId = ev?.objectId != null ? String(ev.objectId) : null;
    const value = ev?.propertyValue;
    if (!recordId || value === undefined || value === null || value === '') {
      results.push({ reason: 'incomplete-event' });
      continue;
    }

    // Only events from the HubSpot account this company connected count.
    if (portalIdOnFile && portalId !== portalIdOnFile) { results.push({ reason: 'other-portal' }); continue; }

    const r = await applyHubspotStatus({ recordId, propertyName, value, tenantId });
    if (r.updated) updated += 1;
    results.push(r);
  }

  return res.status(200).json({ ok: true, processed: results.length, updated });
});

module.exports = router;
