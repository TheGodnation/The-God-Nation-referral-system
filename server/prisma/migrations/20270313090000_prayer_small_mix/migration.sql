-- AlterTable
ALTER TABLE "PrayerRound" ADD COLUMN     "mixSmallBytes" INTEGER,
ADD COLUMN     "mixSmallKey" TEXT,
ADD COLUMN     "mixSmallMime" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "PrayerRound_mixSmallKey_key" ON "PrayerRound"("mixSmallKey");

