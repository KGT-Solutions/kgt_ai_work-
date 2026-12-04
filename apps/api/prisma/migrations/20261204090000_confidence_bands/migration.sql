-- Confidence = keyword + meaning (engine/confidence.js blendConfidence), read
-- against three bands calibrated on real tenant data
-- (scripts/calibrate-confidence.js):
--   below 30%      off-topic: a kind redirect, ignored fully (missReason 'off_topic')
--   30% to 40%     on-topic but too weak: hand off instead of guessing
--   40% and above  the bot answers, if the model finds it in the documents

-- A reply to an off-topic message is recorded as such, so Improvements can
-- leave it out (it isn't a gap in the company's documents).
ALTER TABLE "ChatMessage" DROP CONSTRAINT "ChatMessage_missReason_check";
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_missReason_check"
  CHECK ("missReason" IS NULL OR "missReason" IN ('no_answer', 'outage', 'budget', 'off_topic'));

-- The answer line moves from 30% to 40% on the blended scale. Only tenants still
-- on the untouched 30% default move; a value an operator set on purpose stays.
ALTER TABLE "Tenant" ALTER COLUMN "minConfidence" SET DEFAULT 0.40;
UPDATE "Tenant" SET "minConfidence" = 0.40 WHERE "minConfidence" = 0.30;
