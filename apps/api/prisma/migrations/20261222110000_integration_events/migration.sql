-- Integration activity: the company's own audit trail of connect / disconnect /
-- settings changes and its Google Sheets deliveries. Never holds a key, token,
-- URL or secret. Deleted with the company (ON DELETE CASCADE).
CREATE TABLE "IntegrationEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "integration" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'success',
    "message" TEXT,
    "actorType" TEXT NOT NULL DEFAULT 'company',
    "actorEmail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IntegrationEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "IntegrationEvent_tenantId_createdAt_idx" ON "IntegrationEvent"("tenantId", "createdAt");

ALTER TABLE "IntegrationEvent"
    ADD CONSTRAINT "IntegrationEvent_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
