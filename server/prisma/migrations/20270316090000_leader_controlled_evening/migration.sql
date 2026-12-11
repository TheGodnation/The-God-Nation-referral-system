-- AlterEnum
ALTER TYPE "RoomStep" ADD VALUE 'WELCOME';

-- AlterTable
ALTER TABLE "AssemblyEvent" ADD COLUMN     "contributionsOpenedAt" TIMESTAMP(3),
ADD COLUMN     "meditationAlertedAt" TIMESTAMP(3),
ADD COLUMN     "meditationEndsAt" TIMESTAMP(3),
ADD COLUMN     "topicsOpenedAt" TIMESTAMP(3);

