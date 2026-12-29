-- The program name of a live in English and French, for the alerts on members' phones.
ALTER TABLE "LiveEvent" ADD COLUMN "titleEn" TEXT;
ALTER TABLE "LiveEvent" ADD COLUMN "titleFr" TEXT;
