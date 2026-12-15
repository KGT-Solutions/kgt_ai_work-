-- One lead per (tenant, bot, email) when there is no conversation.
--
-- Lead's @@unique([tenantId, botType, sessionId, email]) is what makes
-- services/leads.js captureLead race-safe: of two simultaneous captures, the
-- loser's insert fails (P2002) and it adopts the winner's row. But Postgres
-- treats NULLs as distinct, so with sessionId NULL (a "Book consultancy" form
-- sent without a conversation) two simultaneous submissions — a double click,
-- two tabs — both inserted: two leads, two team alerts, two CRM pushes.
--
-- This partial index closes that gap for the NULL case only; rows with a
-- sessionId are already covered by the @@unique above. Prisma's schema can't
-- express a partial index, so it lives here only (a `prisma migrate diff`
-- lists it as a DROP — ignore it, like DocumentChunk_embedding_hnsw_idx).
-- Checked before adding: no existing sessionless duplicates.
CREATE UNIQUE INDEX IF NOT EXISTS "Lead_sessionless_unique"
  ON "Lead"("tenantId", "botType", "email")
  WHERE "sessionId" IS NULL;
