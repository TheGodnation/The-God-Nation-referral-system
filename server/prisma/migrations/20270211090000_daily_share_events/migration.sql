-- CreateEnum
CREATE TYPE "DailyShareEventKind" AS ENUM ('OPENED', 'READ_END', 'JOIN_TAP', 'SHARED');

-- CreateTable
CREATE TABLE "DailyShareEvent" (
    "id" TEXT NOT NULL,
    "readingId" TEXT NOT NULL,
    "visitorId" TEXT NOT NULL,
    "kind" "DailyShareEventKind" NOT NULL,
    "source" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DailyShareEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DailyShareEvent_readingId_kind_idx" ON "DailyShareEvent"("readingId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "DailyShareEvent_readingId_visitorId_kind_key" ON "DailyShareEvent"("readingId", "visitorId", "kind");

-- AddForeignKey
ALTER TABLE "DailyShareEvent" ADD CONSTRAINT "DailyShareEvent_readingId_fkey" FOREIGN KEY ("readingId") REFERENCES "DailyReading"("id") ON DELETE CASCADE ON UPDATE CASCADE;

