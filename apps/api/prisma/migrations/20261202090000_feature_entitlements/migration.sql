-- Plan-gated chat features: operator-controlled entitlements on Tenant +
-- tenant-controlled preferences on TenantGuardrails. A feature is live only when
-- the entitlement AND the preference are both true (services/featureAccess.js).

-- Entitlements (what the subscription includes). Default false: a NEW tenant has
-- nothing until a KGT operator switches it on.
ALTER TABLE "Tenant" ADD COLUMN "entImageUpload"    BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Tenant" ADD COLUMN "entVoiceInput"     BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Tenant" ADD COLUMN "entSpeechToSpeech" BOOLEAN NOT NULL DEFAULT false;

-- Tenant on/off preferences. Default true so a feature is live as soon as it is
-- entitled; the tenant can switch it off from the Instructions page.
ALTER TABLE "TenantGuardrails" ADD COLUMN "voiceInputEnabled"     BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "TenantGuardrails" ADD COLUMN "speechToSpeechEnabled" BOOLEAN NOT NULL DEFAULT true;

-- Grandfather EXISTING tenants: every company created before this migration keeps
-- all three features it already had access to. New tenants created after this
-- point start locked (default false) until an operator entitles them per plan.
UPDATE "Tenant" SET "entImageUpload" = true, "entVoiceInput" = true, "entSpeechToSpeech" = true;
