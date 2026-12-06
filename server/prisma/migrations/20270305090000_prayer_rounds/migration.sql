-- AlterTable
ALTER TABLE "AssemblyEvent" ADD COLUMN     "closingMinutes" INTEGER,
ADD COLUMN     "directionEn" TEXT,
ADD COLUMN     "directionFr" TEXT,
ADD COLUMN     "openingMinutes" INTEGER,
ADD COLUMN     "questionsEn" TEXT,
ADD COLUMN     "questionsFr" TEXT;


-- CreateEnum
CREATE TYPE "GatheringLeaderRole" AS ENUM ('LEAD', 'HELPER');

-- AlterTable
ALTER TABLE "EventSeries" ADD COLUMN     "closingMinutes" INTEGER,
ADD COLUMN     "openingMinutes" INTEGER;

-- CreateTable
CREATE TABLE "GatheringLeader" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "role" "GatheringLeaderRole" NOT NULL DEFAULT 'LEAD',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GatheringLeader_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PrayerTopic" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "text" TEXT,
    "audioKey" TEXT,
    "audioMime" TEXT,
    "audioBytes" INTEGER,
    "audioDurationMs" INTEGER,
    "private" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PrayerTopic_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PrayerRound" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "topicId" TEXT,
    "title" TEXT,
    "startedByPersonId" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "plannedMs" INTEGER NOT NULL,
    "endedAt" TIMESTAMP(3),
    "instructionKey" TEXT,
    "instructionMime" TEXT,
    "instructionBytes" INTEGER,
    "instructionMs" INTEGER,
    "mixKey" TEXT,
    "mixMime" TEXT,
    "mixBytes" INTEGER,
    "mixMs" INTEGER,
    "mixVoices" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PrayerRound_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PrayerVoice" (
    "id" TEXT NOT NULL,
    "roundId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "storageKey" TEXT,
    "mime" TEXT,
    "bytes" INTEGER,
    "durationMs" INTEGER,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "PrayerVoice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GatheringLeader_eventId_personId_key" ON "GatheringLeader"("eventId", "personId");

-- CreateIndex
CREATE UNIQUE INDEX "PrayerTopic_audioKey_key" ON "PrayerTopic"("audioKey");

-- CreateIndex
CREATE INDEX "PrayerTopic_eventId_createdAt_idx" ON "PrayerTopic"("eventId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PrayerRound_instructionKey_key" ON "PrayerRound"("instructionKey");

-- CreateIndex
CREATE UNIQUE INDEX "PrayerRound_mixKey_key" ON "PrayerRound"("mixKey");

-- CreateIndex
CREATE INDEX "PrayerRound_eventId_startedAt_idx" ON "PrayerRound"("eventId", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PrayerVoice_storageKey_key" ON "PrayerVoice"("storageKey");

-- CreateIndex
CREATE UNIQUE INDEX "PrayerVoice_roundId_personId_key" ON "PrayerVoice"("roundId", "personId");

-- AddForeignKey
ALTER TABLE "GatheringLeader" ADD CONSTRAINT "GatheringLeader_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "AssemblyEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatheringLeader" ADD CONSTRAINT "GatheringLeader_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrayerTopic" ADD CONSTRAINT "PrayerTopic_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "AssemblyEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrayerTopic" ADD CONSTRAINT "PrayerTopic_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrayerRound" ADD CONSTRAINT "PrayerRound_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "AssemblyEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrayerRound" ADD CONSTRAINT "PrayerRound_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "PrayerTopic"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrayerRound" ADD CONSTRAINT "PrayerRound_startedByPersonId_fkey" FOREIGN KEY ("startedByPersonId") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrayerVoice" ADD CONSTRAINT "PrayerVoice_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "PrayerRound"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrayerVoice" ADD CONSTRAINT "PrayerVoice_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

