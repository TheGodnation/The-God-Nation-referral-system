-- The central admin's message that goes with the month's Dominion Clinic book, and when it reached each member.
ALTER TABLE "Settings" ADD COLUMN "clinicBookMessageEn" TEXT;
ALTER TABLE "Settings" ADD COLUMN "clinicBookMessageFr" TEXT;
ALTER TABLE "Settings" ADD COLUMN "clinicBookMessageBookId" TEXT;
ALTER TABLE "BookDelivery" ADD COLUMN "announcedAt" TIMESTAMP(3);
