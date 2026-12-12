-- AlterEnum
ALTER TYPE "TranslationRetryKind" ADD VALUE 'GATHERING_SHARING';
ALTER TYPE "TranslationRetryKind" ADD VALUE 'GATHERING_WORD';

-- AlterTable
ALTER TABLE "GatheringSharing" ADD COLUMN "spokenLang" "Language", ADD COLUMN "transcript" TEXT, ADD COLUMN "translated" TEXT, ADD COLUMN "transcribedAt" TIMESTAMP(3);
ALTER TABLE "GatheringWord" ADD COLUMN "spokenLang" "Language", ADD COLUMN "transcript" TEXT, ADD COLUMN "translated" TEXT, ADD COLUMN "transcribedAt" TIMESTAMP(3);
