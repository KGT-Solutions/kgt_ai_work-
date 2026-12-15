-- One ticket per (tenant, contact email, conversation) for the "Raise a ticket"
-- in-chat form, so a double click or two tabs can't file two.
--
-- SupportTicket has no unique constraint: engine-filed tickets (source 'chat')
-- are many per session by design — a new ticket per unanswered question. Only
-- the connect form (source 'support_form') must be idempotent, so this index is
-- PARTIAL, leaving every other ticket path untouched. engine/ticketing.js
-- fileSupportTicket adopts the winning row on the resulting P2002 (like
-- services/leads.js captureLead), and services/connectForm.js then claims
-- contactNotifiedAt atomically so the confirmation, team alert and CRM push fire
-- once.
--
-- Scope note: this covers a form submitted ON a conversation (same sessionId =
-- same request). A form submitted with NO conversation (sessionId NULL — the
-- persistent "Talk to our team" button, or an unverified session) is NOT deduped
-- here: NULLs are distinct in a unique index, and more importantly a visitor
-- with no chat may legitimately return later with a different issue, which a
-- per-email index would wrongly reject (and the adopt path would drop its
-- query). That double-click window is handled in engine/ticketing.js instead
-- (SUPPORT_FORM_DEDUP_WINDOW_MS), which collapses a rapid resubmit without
-- blocking a later one. This differs from Lead_sessionless_unique (migration
-- 20261206090000): a Lead is a person (re-submit enriches), a ticket is an event.
--
-- Prisma's schema can't express a partial index, so it lives here only (a
-- `prisma migrate diff` lists it as a DROP — ignore it, like
-- DocumentChunk_embedding_hnsw_idx). Checked before adding: no existing
-- source='support_form' rows collide on (tenantId, contactEmail, sessionId).
CREATE UNIQUE INDEX IF NOT EXISTS "SupportTicket_support_form_unique"
  ON "SupportTicket"("tenantId", "contactEmail", "sessionId")
  WHERE "source" = 'support_form';
