-- King's Token protocol: every reward belongs to a block (one per day, block 1 = 1 December 2026).
ALTER TABLE "TokenEntry" ADD COLUMN "blockNumber" INTEGER;
CREATE INDEX "TokenEntry_blockNumber_idx" ON "TokenEntry"("blockNumber");

-- Daily teaching rewards: the block of the teaching's day.
UPDATE "TokenEntry" t
SET "blockNumber" = (r."date"::date - DATE '2026-12-01') + 1
FROM "DailyReadingAttempt" a
JOIN "DailyReading" r ON r."id" = a."readingId"
WHERE t."dailyAttemptId" = a."id" AND t."reason" = 'DAILY_READING' AND r."date" >= TIMESTAMP '2026-12-01 00:00:00';

-- Exam rewards: the Cameroon day (UTC+1) they were earned.
UPDATE "TokenEntry"
SET "blockNumber" = (("createdAt" + INTERVAL '1 hour')::date - DATE '2026-12-01') + 1
WHERE "reason" = 'CLINIC_EXAM' AND "createdAt" + INTERVAL '1 hour' >= TIMESTAMP '2026-12-01 00:00:00';

-- Foundation shares follow the reward they match.
UPDATE "TokenEntry" f
SET "blockNumber" = s."blockNumber"
FROM "TokenEntry" s
WHERE f."sourceEntryId" = s."id" AND f."reason" = 'FOUNDATION_SHARE' AND s."blockNumber" IS NOT NULL;
