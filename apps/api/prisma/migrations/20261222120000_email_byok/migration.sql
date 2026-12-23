-- Email Connection, bring your own key: a company sends from Gmail or Outlook
-- through its OWN OAuth client (Google Cloud OAuth client / Microsoft Entra app
-- registration). KGT keeps no Google or Microsoft app. Client id and secret are
-- AES-256-GCM ciphertext (utils/encryption.js) and never returned to the client.
-- Additive and nullable. Existing rows become authMode 'oauth' (made through
-- KGT's old app), which the service treats as "reconnect needed".
ALTER TABLE "TenantEmailSettings"
  ADD COLUMN "authMode"            TEXT NOT NULL DEFAULT 'oauth',
  ADD COLUMN "clientId"            TEXT,
  ADD COLUMN "clientSecret"        TEXT,
  ADD COLUMN "msTenant"            TEXT,
  ADD COLUMN "credentialHint"      TEXT,
  ADD COLUMN "lastVerifiedAt"      TIMESTAMP(3),
  ADD COLUMN "lastError"           JSONB,
  ADD COLUMN "pendingProvider"     TEXT,
  ADD COLUMN "pendingClientId"     TEXT,
  ADD COLUMN "pendingClientSecret" TEXT,
  ADD COLUMN "pendingMsTenant"     TEXT,
  ADD COLUMN "pendingAt"           TIMESTAMP(3);

ALTER TABLE "TenantEmailSettings" ADD CONSTRAINT "TenantEmailSettings_authMode_check"
  CHECK ("authMode" IN ('oauth', 'own_client'));
