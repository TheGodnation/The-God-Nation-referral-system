-- A teaching in parts (English + French recordings of each part), released one after another.
CREATE TYPE "TeachingSeriesMode" AS ENUM ('AUTOMATIC', 'MANUAL');
CREATE TYPE "TeachingSeriesStatus" AS ENUM ('DRAFT', 'SCHEDULED', 'RUNNING', 'DONE');

CREATE TABLE "TeachingSeries" (
    "id" TEXT NOT NULL,
    "authorPersonId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "homeCommunityId" TEXT NOT NULL,
    "mode" "TeachingSeriesMode" NOT NULL DEFAULT 'AUTOMATIC',
    "startsAt" TIMESTAMP(3),
    "gapMinutes" INTEGER NOT NULL DEFAULT 5,
    "allGroups" BOOLEAN NOT NULL DEFAULT true,
    "communityIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "TeachingSeriesStatus" NOT NULL DEFAULT 'DRAFT',
    "releasedCount" INTEGER NOT NULL DEFAULT 0,
    "lastReleasedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TeachingSeries_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "TeachingSeries_status_startsAt_idx" ON "TeachingSeries"("status", "startsAt");
CREATE INDEX "TeachingSeries_authorPersonId_idx" ON "TeachingSeries"("authorPersonId");

ALTER TABLE "ScheduledTeaching" ADD COLUMN "seriesId" TEXT, ADD COLUMN "partNumber" INTEGER;
CREATE UNIQUE INDEX "ScheduledTeaching_seriesId_partNumber_key" ON "ScheduledTeaching"("seriesId", "partNumber");
ALTER TABLE "ScheduledTeaching" ADD CONSTRAINT "ScheduledTeaching_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "TeachingSeries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Message" ADD COLUMN "teachingSeriesId" TEXT, ADD COLUMN "teachingSeriesTitle" TEXT, ADD COLUMN "teachingPartNumber" INTEGER;
