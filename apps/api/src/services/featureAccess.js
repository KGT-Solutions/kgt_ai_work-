// Plan-gated chat features — the single place that decides whether image upload,
// voice input and speech-to-speech are LIVE for a tenant.
//
// Two layers, both required (AND):
//   1. Entitlement — what the tenant's subscription includes. Columns on Tenant
//      (entImageUpload / entVoiceInput / entSpeechToSpeech), set ONLY by KGT
//      operators (routes/tenantAdmin.routes.js). Default false: a new company
//      has nothing until an operator switches on what they paid for.
//   2. Preference — the tenant's own on/off, on TenantGuardrails
//      (imagesEnabled / voiceInputEnabled / speechToSpeechEnabled), set from the
//      dashboard Guardrails page. Default true, so a feature is live the moment
//      it is entitled; the tenant can then switch it off.
//
// A feature is effective only when entitlement AND preference are both true, so a
// tenant can never enable something the subscription doesn't include. Every
// enforcement point (the /theme payload, the /transcribe and /voice-chat routes,
// and the image gate in services/tenantChat.js) reads its answer from here.
//
// Fail-closed on entitlement (missing/!==true ⇒ off, because an un-entitled
// feature must stay sold-separately) but fail-open on preference (missing field
// ⇒ on, matching the existing imagesEnabled default), so a guardrails row that
// predates these columns doesn't silently disable an entitled feature.

/** A preference flag is "on" unless explicitly false (absent ⇒ on). */
const prefOn = (v) => v !== false;
/** An entitlement flag is "on" only when explicitly true (absent ⇒ off). */
const entOn = (v) => v === true;

/**
 * Effective feature access for a tenant.
 * @param {object|null} tenant - the Tenant row (needs ent* columns)
 * @param {object|null} guardrails - the TenantGuardrails row / defaults (needs *Enabled)
 * @returns {{
 *   imageUpload: boolean, voiceInput: boolean, speechToSpeech: boolean,
 *   entitlements: { imageUpload: boolean, voiceInput: boolean, speechToSpeech: boolean },
 *   preferences: { imageUpload: boolean, voiceInput: boolean, speechToSpeech: boolean }
 * }}
 *   The top-level booleans are what to ENFORCE. entitlements/preferences are the
 *   raw layers, so the dashboard can tell "off because not in your plan" (locked,
 *   show upgrade) from "off because you switched it off" (a normal toggle).
 */
function featureAccess(tenant, guardrails) {
  const t = tenant || {};
  const g = guardrails || {};

  const entitlements = {
    imageUpload: entOn(t.entImageUpload),
    voiceInput: entOn(t.entVoiceInput),
    speechToSpeech: entOn(t.entSpeechToSpeech)
  };
  const preferences = {
    imageUpload: prefOn(g.imagesEnabled),
    voiceInput: prefOn(g.voiceInputEnabled),
    speechToSpeech: prefOn(g.speechToSpeechEnabled)
  };

  return {
    imageUpload: entitlements.imageUpload && preferences.imageUpload,
    voiceInput: entitlements.voiceInput && preferences.voiceInput,
    speechToSpeech: entitlements.speechToSpeech && preferences.speechToSpeech,
    entitlements,
    preferences
  };
}

module.exports = { featureAccess };
