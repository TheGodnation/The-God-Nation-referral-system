-- CreateEnum
CREATE TYPE "SuspensionScope" AS ENUM ('ROOM', 'DAY', 'UNTIL_LIFTED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "GatheringWordKind" ADD VALUE 'LIGHT';
ALTER TYPE "GatheringWordKind" ADD VALUE 'CORRECTION';

-- DropIndex
DROP INDEX "GatheringSharing_eventId_createdAt_idx";

-- DropIndex
DROP INDEX "GatheringSharing_eventId_personId_key";

-- AlterTable
ALTER TABLE "AssemblyEvent" ADD COLUMN     "queuePaused" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "GatheringSharing" ADD COLUMN     "bumpedAt" TIMESTAMP(3),
ADD COLUMN     "enPlayedAt" TIMESTAMP(3),
ADD COLUMN     "frPlayedAt" TIMESTAMP(3),
ADD COLUMN     "muteTold" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "mutedAt" TIMESTAMP(3),
ADD COLUMN     "mutedById" TEXT,
ADD COLUMN     "position" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "GatheringWord" ADD COLUMN     "bumpedAt" TIMESTAMP(3),
ADD COLUMN     "enPlayedAt" TIMESTAMP(3),
ADD COLUMN     "frPlayedAt" TIMESTAMP(3),
ADD COLUMN     "muteTold" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "mutedAt" TIMESTAMP(3),
ADD COLUMN     "mutedById" TEXT,
ADD COLUMN     "targetSharingId" TEXT;

-- CreateTable
CREATE TABLE "GatheringPlayhead" (
    "eventId" TEXT NOT NULL,
    "lang" TEXT NOT NULL,
    "itemType" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GatheringPlayhead_pkey" PRIMARY KEY ("eventId","lang")
);

-- CreateTable
CREATE TABLE "GatheringSuspension" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "scope" "SuspensionScope" NOT NULL,
    "until" TIMESTAMP(3),
    "told" BOOLEAN NOT NULL DEFAULT false,
    "byId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "liftedAt" TIMESTAMP(3),

    CONSTRAINT "GatheringSuspension_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GatheringSuspension_personId_liftedAt_idx" ON "GatheringSuspension"("personId", "liftedAt");

-- CreateIndex
CREATE INDEX "GatheringSuspension_eventId_liftedAt_idx" ON "GatheringSuspension"("eventId", "liftedAt");

-- CreateIndex
CREATE INDEX "GatheringSharing_eventId_personId_idx" ON "GatheringSharing"("eventId", "personId");

-- CreateIndex
CREATE INDEX "GatheringSharing_eventId_position_createdAt_idx" ON "GatheringSharing"("eventId", "position", "createdAt");

-- AddForeignKey
ALTER TABLE "GatheringPlayhead" ADD CONSTRAINT "GatheringPlayhead_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "AssemblyEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatheringSuspension" ADD CONSTRAINT "GatheringSuspension_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "AssemblyEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatheringSuspension" ADD CONSTRAINT "GatheringSuspension_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Sharings already given keep their order: one place each, by the time they were sent.
UPDATE "GatheringSharing" s SET "position" = r.rn
FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY "eventId" ORDER BY "createdAt") AS rn FROM "GatheringSharing") r
WHERE s.id = r.id;
