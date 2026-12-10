-- AlterTable
ALTER TABLE "DailyReadingImage" ADD COLUMN     "full" BYTEA,
ADD COLUMN     "hasFull" BOOLEAN NOT NULL DEFAULT false;

