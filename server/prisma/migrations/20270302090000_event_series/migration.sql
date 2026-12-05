-- Repeating events and more reminders.
CREATE TYPE "EventRepeat" AS ENUM ('DAILY', 'WEEKLY');

CREATE TABLE "EventSeries" (
    "id" TEXT NOT NULL,
    "communityId" TEXT NOT NULL,
    "repeat" "EventRepeat" NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "location" TEXT,
    "onlineUrl" TEXT,
    "durationMs" INTEGER NOT NULL,
    "lastStartsAt" TIMESTAMP(3) NOT NULL,
    "createdByPersonId" TEXT,
    "stoppedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EventSeries_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "EventSeries_stoppedAt_idx" ON "EventSeries"("stoppedAt");
ALTER TABLE "EventSeries" ADD CONSTRAINT "EventSeries_communityId_fkey" FOREIGN KEY ("communityId") REFERENCES "Community"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AssemblyEvent" ADD COLUMN "dayBeforeSentAt" TIMESTAMP(3),
ADD COLUMN "morningSentAt" TIMESTAMP(3),
ADD COLUMN "startedSentAt" TIMESTAMP(3),
ADD COLUMN "seriesId" TEXT;
CREATE UNIQUE INDEX "AssemblyEvent_seriesId_startsAt_key" ON "AssemblyEvent"("seriesId", "startsAt");
ALTER TABLE "AssemblyEvent" ADD CONSTRAINT "AssemblyEvent_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "EventSeries"("id") ON DELETE SET NULL ON UPDATE CASCADE;
