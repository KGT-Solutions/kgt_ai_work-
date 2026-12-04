-- Drop the two dormant columns 20261201090000_consultancy_ticket_forms added.
--
-- They were meant to hold per-bot public contact addresses shown in the in-chat
-- connect form. That line was dropped during the same release: a visitor's
-- confirmation goes from the tenant's own sender, and the team alert from the
-- KGT mailbox with the visitor as Reply-To (services/teamAlerts.js send), so the
-- form never shows a separate address. Nothing has ever read or written these
-- columns.
--
-- Dropped in a separate migration rather than by editing 20261201090000,
-- because that one is already applied on the dev/staging databases on this
-- branch and Prisma refuses a migration whose checksum changed after it ran.
-- Safe: the columns are nullable, unreferenced, and were never populated —
-- this release is the first time either reaches production at all.

ALTER TABLE "Tenant" DROP COLUMN IF EXISTS "salesContactEmail";
ALTER TABLE "Tenant" DROP COLUMN IF EXISTS "supportContactEmail";
