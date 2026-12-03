-- The day's teacher's reward (decided by the central admin on 3 December 2026).
ALTER TYPE "TokenReason" ADD VALUE 'TEACHER_REWARD';
ALTER TABLE "TokenEntry" ADD COLUMN "teacherReadingId" TEXT;
CREATE UNIQUE INDEX "TokenEntry_teacherReadingId_key" ON "TokenEntry"("teacherReadingId");

-- The release rule (same day): the treasury, founder and team shares open no earlier than 1 December 2030 (then 5% a month);
-- the liquidity reserve has no date (only for the exchange pool, at listing). The seals do not cover these dates.
UPDATE "TokenEntry" SET "lockedUntil" = '2030-11-30 23:00:00' WHERE "reason" IN ('FOUNDATION_SHARE', 'FOUNDER_SHARE', 'TEAM_SHARE') AND "personId" IS NULL AND "kind" = 'EARNED';
UPDATE "TokenEntry" SET "lockedUntil" = NULL WHERE "reason" = 'LIQUIDITY_SHARE';
