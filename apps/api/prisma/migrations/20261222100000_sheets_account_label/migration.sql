-- Google Sheets (Apps Script): the spreadsheet name the company's script reported,
-- shown as the connected account. Never a secret.
ALTER TABLE "TenantSheetSync" ADD COLUMN "accountLabel" TEXT;
