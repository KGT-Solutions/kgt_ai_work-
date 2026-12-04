-- In-chat connect form: "Book consultancy" (sales bot) and "Raise a ticket"
-- (support bot). When the bot detects the visitor is stuck, wants a consultation
-- or a person, it renders a small form in the widget collecting name, email,
-- phone and their requirement. A sales submission becomes a Lead; a support
-- submission becomes a SupportTicket. Both are pushed to the connected CRM.
--
-- All additive: new nullable columns + a widened CHECK constraint. Nothing
-- existing changes, so this is safe to apply on top of live data.

-- ── Tenant: public, visitor-facing contact emails shown in the form, per bot.
-- Separate from teamEmail (the internal alert address), so it never leaks.
ALTER TABLE "Tenant" ADD COLUMN "salesContactEmail" TEXT;
ALTER TABLE "Tenant" ADD COLUMN "supportContactEmail" TEXT;

-- ── SupportTicket: visitor details from the "Raise a ticket" form + its source.
ALTER TABLE "SupportTicket" ADD COLUMN "visitorName" TEXT;
ALTER TABLE "SupportTicket" ADD COLUMN "contactPhone" TEXT;
ALTER TABLE "SupportTicket" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'chat';

-- Widen the kind CHECK to cover 'budget' (already filed by engine/chatEngine.js,
-- previously rejected by this constraint and swallowed) and the new
-- 'support_form' kind raised by the in-chat form.
ALTER TABLE "SupportTicket" DROP CONSTRAINT IF EXISTS "SupportTicket_kind_check";
ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_kind_check"
  CHECK ("kind" IN ('unanswered', 'outage', 'human_request', 'demo_request', 'contact_request', 'budget', 'support_form'));

-- Filtering the tickets queue by source (form-raised vs engine-filed).
CREATE INDEX "SupportTicket_tenantId_source_idx" ON "SupportTicket"("tenantId", "source");

-- ── Lead: visitor details from the "Book consultancy" form + its source.
ALTER TABLE "Lead" ADD COLUMN "name" TEXT;
ALTER TABLE "Lead" ADD COLUMN "phone" TEXT;
ALTER TABLE "Lead" ADD COLUMN "message" TEXT;
ALTER TABLE "Lead" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'chat';
