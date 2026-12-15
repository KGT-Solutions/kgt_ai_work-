-- Leads / Tickets separation (services/recordStream.js): the sales bot's
-- follow-ups are Leads, the support bot's are Tickets, and a question the bot
-- couldn't answer is a knowledge gap shown in Improvements for both bots.
-- Additive only: no existing row is changed here. Moving legacy mixed rows is
-- a separate, reviewed step (scripts/backfill-record-streams.js).

-- Why an assistant reply missed, for the Improvements badge.
ALTER TABLE "ChatMessage" ADD COLUMN "missReason" TEXT;
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_missReason_check"
  CHECK ("missReason" IS NULL OR "missReason" IN ('no_answer', 'outage', 'budget'));

-- A support ticket's contact follow-up (visitor confirmation + team alert + CRM
-- mirror) is claimed once through this column; it is also the per-address
-- confirmation cooldown.
ALTER TABLE "SupportTicket" ADD COLUMN "contactNotifiedAt" TIMESTAMP(3);
CREATE INDEX "SupportTicket_tenantId_contactEmail_idx" ON "SupportTicket"("tenantId", "contactEmail");
