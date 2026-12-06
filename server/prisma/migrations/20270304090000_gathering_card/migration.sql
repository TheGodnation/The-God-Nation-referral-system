-- CreateEnum
CREATE TYPE "GatheringKind" AS ENUM ('MEDITATION', 'PRAYER');

-- AlterEnum
ALTER TYPE "MessageKind" ADD VALUE 'GATHERING';

-- AlterEnum
ALTER TYPE "TokenReason" ADD VALUE 'GATHERING_PRESENCE';

-- AlterTable
ALTER TABLE "AssemblyEvent" ADD COLUMN     "gatheringKind" "GatheringKind",
ADD COLUMN     "gatheringMessageId" TEXT,
ADD COLUMN     "scriptureEn" TEXT,
ADD COLUMN     "scriptureFr" TEXT,
ADD COLUMN     "scriptureRef" TEXT;

-- AlterTable
ALTER TABLE "EventSeries" ADD COLUMN     "gatheringKind" "GatheringKind";

-- AlterTable
ALTER TABLE "TokenEntry" ADD COLUMN     "gatheringPresenceId" TEXT;

-- CreateTable
CREATE TABLE "GatheringPresence" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "startAt" TIMESTAMP(3),
    "endAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GatheringPresence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GatheringSharing" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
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
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GatheringSharing_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GatheringPresence_eventId_personId_key" ON "GatheringPresence"("eventId", "personId");

-- CreateIndex
CREATE UNIQUE INDEX "GatheringSharing_enKey_key" ON "GatheringSharing"("enKey");

-- CreateIndex
CREATE UNIQUE INDEX "GatheringSharing_frKey_key" ON "GatheringSharing"("frKey");

-- CreateIndex
CREATE INDEX "GatheringSharing_eventId_createdAt_idx" ON "GatheringSharing"("eventId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "GatheringSharing_eventId_personId_key" ON "GatheringSharing"("eventId", "personId");

-- CreateIndex
CREATE UNIQUE INDEX "AssemblyEvent_gatheringMessageId_key" ON "AssemblyEvent"("gatheringMessageId");

-- CreateIndex
CREATE UNIQUE INDEX "TokenEntry_gatheringPresenceId_key" ON "TokenEntry"("gatheringPresenceId");

-- AddForeignKey
ALTER TABLE "GatheringPresence" ADD CONSTRAINT "GatheringPresence_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "AssemblyEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatheringPresence" ADD CONSTRAINT "GatheringPresence_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatheringSharing" ADD CONSTRAINT "GatheringSharing_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "AssemblyEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatheringSharing" ADD CONSTRAINT "GatheringSharing_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

