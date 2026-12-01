-- The central admin's own share picture for a day of the Dominion Clinic daily teaching (square post and wide link preview).
CREATE TABLE "DailyReadingImage" (
    "readingId" TEXT NOT NULL,
    "square" BYTEA NOT NULL,
    "wide" BYTEA NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DailyReadingImage_pkey" PRIMARY KEY ("readingId")
);

ALTER TABLE "DailyReadingImage" ADD CONSTRAINT "DailyReadingImage_readingId_fkey" FOREIGN KEY ("readingId") REFERENCES "DailyReading"("id") ON DELETE CASCADE ON UPDATE CASCADE;
