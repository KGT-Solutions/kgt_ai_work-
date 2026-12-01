-- Where each piece of knowledge came from (Documents page icons) and which
-- knowledge each answer was drawn from ("Answered from" in transcripts).
-- See services/shared/docSource.js.

ALTER TABLE "TenantDocument" ADD COLUMN "origin" TEXT;
ALTER TABLE "TenantDocument" ADD COLUMN "sourceFile" TEXT;
ALTER TABLE "TenantDocument" ADD COLUMN "authorName" TEXT;
ALTER TABLE "TenantDocument" ADD COLUMN "addedVia" TEXT;

ALTER TABLE "TenantDocument" ADD CONSTRAINT "TenantDocument_origin_check"
  CHECK ("origin" IS NULL OR "origin" IN ('website', 'file', 'written', 'catalog'));

ALTER TABLE "ChatMessage" ADD COLUMN "sources" JSONB;

-- Backfill what the existing rows can tell us.
-- 1. A crawled page has its URL.
UPDATE "TenantDocument" SET "origin" = 'website', "addedVia" = 'crawl'
  WHERE "sourceUrl" IS NOT NULL;

-- 2. The product catalog document (services/catalogIngest.js CATALOG_TITLE).
UPDATE "TenantDocument" SET "origin" = 'catalog', "addedVia" = 'catalog'
  WHERE "origin" IS NULL AND "title" = 'Product Catalog';

-- 3. An answer typed for a support ticket: the ticket's question became the title.
UPDATE "TenantDocument" d SET "origin" = 'written', "addedVia" = 'ticket'
  WHERE d."origin" IS NULL AND EXISTS (
    SELECT 1 FROM "SupportTicket" t
    WHERE t."tenantId" = d."tenantId" AND t."status" = 'answered' AND btrim(t."query") = d."title"
  );

-- 4. A long upload split into parts is titled "<file name> (part N of M)"
--    (services/shared/fileIngest.js); the file name is the part before it.
UPDATE "TenantDocument" SET "origin" = 'file', "addedVia" = 'upload',
  "sourceFile" = btrim(regexp_replace("title", '\s*\(part \d+ of \d+\)\s*$', ''))
  WHERE "origin" IS NULL AND "title" ~ '\(part \d+ of \d+\)\s*$';

-- Anything else stays NULL ("added before source tracking"); the Documents page
-- lets the company set it by hand.
