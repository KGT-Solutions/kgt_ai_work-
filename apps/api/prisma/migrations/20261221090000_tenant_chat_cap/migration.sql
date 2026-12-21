-- Per-company chat cap (services/tenantChat.js chatCapFor). NULL keeps the
-- platform default (TENANT_CHAT_RATE_LIMIT_MAX); KGT staff set a number for a
-- busy site's plan. Additive and nullable: no existing row changes.
ALTER TABLE "Tenant" ADD COLUMN "chatRateLimitMax" INTEGER;

-- Same bounds the staff API enforces, so a bad value can't arrive by any path.
ALTER TABLE "Tenant" ADD CONSTRAINT "Tenant_chatRateLimitMax_check"
  CHECK ("chatRateLimitMax" IS NULL OR ("chatRateLimitMax" >= 1 AND "chatRateLimitMax" <= 100000));
