-- The public proof of each block's seal in Bitcoin (OpenTimestamps).
ALTER TABLE "TokenBlock" ADD COLUMN "otsCalendar" TEXT,
ADD COLUMN "otsPending" BYTEA,
ADD COLUMN "otsUpgrade" BYTEA,
ADD COLUMN "otsBitcoinHeight" INTEGER,
ADD COLUMN "otsStampedAt" TIMESTAMP(3),
ADD COLUMN "otsConfirmedAt" TIMESTAMP(3);
