-- CreateEnum
CREATE TYPE "RoomStep" AS ENUM ('MEDITATE', 'WORD', 'SHARING', 'PRAYER', 'CLOSED');

-- CreateEnum
CREATE TYPE "GatheringWordKind" AS ENUM ('WORD', 'CLOSING');

-- AlterTable
ALTER TABLE "AssemblyEvent" ADD COLUMN     "closedAt" TIMESTAMP(3),
ADD COLUMN     "roomStep" "RoomStep",
ADD COLUMN     "roomStepAt" TIMESTAMP(3),
ADD COLUMN     "sharingsOn" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "topicsOn" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "EventSeries" ADD COLUMN     "sharingsOn" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "topicsOn" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "GatheringPresence" ADD COLUMN     "amenAt" TIMESTAMP(3),
ADD COLUMN     "lastPingAt" TIMESTAMP(3),
ADD COLUMN     "minutes" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "GatheringWord" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "kind" "GatheringWordKind" NOT NULL,
    "enKey" TEXT,
    "enMime" TEXT,
    "enBytes" INTEGER,
    "enDurationMs" INTEGER,
    "frKey" TEXT,
    "frMime" TEXT,
    "frBytes" INTEGER,
    "frDurationMs" INTEGER,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GatheringWord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GatheringReaction" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GatheringReaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GatheringComment" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),
    "deletedByPersonId" TEXT,

    CONSTRAINT "GatheringComment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GatheringWord_enKey_key" ON "GatheringWord"("enKey");

-- CreateIndex
CREATE UNIQUE INDEX "GatheringWord_frKey_key" ON "GatheringWord"("frKey");

-- CreateIndex
CREATE INDEX "GatheringWord_eventId_kind_createdAt_idx" ON "GatheringWord"("eventId", "kind", "createdAt");

-- CreateIndex
CREATE INDEX "GatheringReaction_eventId_createdAt_idx" ON "GatheringReaction"("eventId", "createdAt");

-- CreateIndex
CREATE INDEX "GatheringReaction_eventId_personId_idx" ON "GatheringReaction"("eventId", "personId");

-- CreateIndex
CREATE INDEX "GatheringComment_eventId_createdAt_idx" ON "GatheringComment"("eventId", "createdAt");

-- AddForeignKey
ALTER TABLE "GatheringWord" ADD CONSTRAINT "GatheringWord_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "AssemblyEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatheringWord" ADD CONSTRAINT "GatheringWord_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatheringReaction" ADD CONSTRAINT "GatheringReaction_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "AssemblyEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatheringReaction" ADD CONSTRAINT "GatheringReaction_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatheringComment" ADD CONSTRAINT "GatheringComment_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "AssemblyEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatheringComment" ADD CONSTRAINT "GatheringComment_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- The Saturday prayer also has the meditation and its sharings, and takes prayer topics from members (decided 10 December 2026).
UPDATE "AssemblyEvent" SET "topicsOn" = true WHERE "gatheringKind" = 'PRAYER';
UPDATE "EventSeries" SET "topicsOn" = true WHERE "gatheringKind" = 'PRAYER';
