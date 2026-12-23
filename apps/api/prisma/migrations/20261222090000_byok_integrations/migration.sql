-- Bring-your-own-key integrations. KGT keeps no Zoho, HubSpot or Google app of
-- its own: each tenant creates access in its OWN account and pastes it in.
-- Every credential column below holds AES-256-GCM ciphertext
-- (utils/encryption.js) and is never returned to the client.
-- Additive and nullable. Existing rows become authMode/mode 'oauth' (legacy,
-- made through a KGT app), which the services treat as "reconnect needed";
-- existing Freshdesk rows were already the tenant's own key.

-- CRM: HubSpot Private App token ('token') or the tenant's Zoho Self Client.
ALTER TABLE "TenantCRMIntegration"
  ADD COLUMN "authMode"       TEXT NOT NULL DEFAULT 'oauth',
  ADD COLUMN "clientId"       TEXT,
  ADD COLUMN "clientSecret"   TEXT,
  ADD COLUMN "credentialHint" TEXT,
  ADD COLUMN "accountLabel"   TEXT,
  ADD COLUMN "lastVerifiedAt" TIMESTAMP(3),
  ADD COLUMN "lastError"      JSONB;

ALTER TABLE "TenantCRMIntegration" ADD CONSTRAINT "TenantCRMIntegration_authMode_check"
  CHECK ("authMode" IN ('oauth', 'token', 'self_client'));

-- Helpdesk: Freshdesk API key ('api_key') or the tenant's Zoho Self Client.
ALTER TABLE "TenantHelpdeskIntegration"
  ADD COLUMN "authMode"       TEXT NOT NULL DEFAULT 'oauth',
  ADD COLUMN "clientId"       TEXT,
  ADD COLUMN "clientSecret"   TEXT,
  ADD COLUMN "credentialHint" TEXT,
  ADD COLUMN "accountLabel"   TEXT,
  ADD COLUMN "lastVerifiedAt" TIMESTAMP(3),
  ADD COLUMN "lastError"      JSONB;

UPDATE "TenantHelpdeskIntegration" SET "authMode" = 'api_key' WHERE "provider" = 'freshdesk';

ALTER TABLE "TenantHelpdeskIntegration" ADD CONSTRAINT "TenantHelpdeskIntegration_authMode_check"
  CHECK ("authMode" IN ('oauth', 'api_key', 'self_client'));

-- Google Sheets: an Apps Script web app deployed in the tenant's own sheet.
ALTER TABLE "TenantSheetSync"
  ADD COLUMN "mode"           TEXT NOT NULL DEFAULT 'oauth',
  ADD COLUMN "webAppUrl"      TEXT,
  ADD COLUMN "sharedSecret"   TEXT,
  ADD COLUMN "lastVerifiedAt" TIMESTAMP(3),
  ADD COLUMN "lastError"      JSONB;

ALTER TABLE "TenantSheetSync" ADD CONSTRAINT "TenantSheetSync_mode_check"
  CHECK ("mode" IN ('oauth', 'apps_script'));
