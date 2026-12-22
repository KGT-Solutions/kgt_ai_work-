-- Page total of the uploaded PDF a document section came from, shown on the
-- Documents page (API field pageCount, services/shared/docSource.js). Null for
-- non-PDF documents and for PDFs uploaded before this column existed.
-- Additive and nullable: no existing row changes.
ALTER TABLE "TenantDocument" ADD COLUMN "sourcePageCount" INTEGER;

-- An upload over 150 pages is refused (pdfIngest MAX_PDF_PAGES); the bound is
-- looser so raising that limit later needs no migration.
ALTER TABLE "TenantDocument" ADD CONSTRAINT "TenantDocument_sourcePageCount_check"
  CHECK ("sourcePageCount" IS NULL OR ("sourcePageCount" >= 1 AND "sourcePageCount" <= 10000));
