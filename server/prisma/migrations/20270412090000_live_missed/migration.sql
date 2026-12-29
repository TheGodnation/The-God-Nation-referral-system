-- Who was told "Live now" and who joined, so that those who did not are told afterwards that they missed it.
ALTER TABLE "LiveEvent" ADD COLUMN "announced" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "LiveEvent" ADD COLUMN "joinedIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
