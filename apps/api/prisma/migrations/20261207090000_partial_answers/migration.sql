-- Partial answers reach Improvements.
--
-- The confidence % can't tell "the documents are about this topic" from "the
-- documents answer this question": calibration put uncovered on-topic
-- questions at ~60-77%, above the 40% answer line. The model now names any part
-- of a question the excerpts didn't cover (engine/promptBuilder.js
-- MISSING_INFO); the reply is still answered for the visitor, recorded with
-- missReason 'partial' and what was missing, and listed in Improvements.

ALTER TABLE "ChatMessage" ADD COLUMN "missingInfo" TEXT;

ALTER TABLE "ChatMessage" DROP CONSTRAINT IF EXISTS "ChatMessage_missReason_check";
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_missReason_check"
  CHECK ("missReason" IS NULL OR "missReason" IN ('no_answer', 'outage', 'budget', 'off_topic', 'partial'));
