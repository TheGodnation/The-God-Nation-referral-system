-- Dominion Clinic daily teaching: one card a day in Headquarters, the reading, its five questions (one try within 7 days) and their King's Tokens.
-- AlterEnum
ALTER TYPE "MessageKind" ADD VALUE 'DAILY_READING';

-- AlterEnum
ALTER TYPE "TokenReason" ADD VALUE 'DAILY_READING';

-- AlterTable
ALTER TABLE "TokenEntry" ADD COLUMN     "dailyAttemptId" TEXT;

-- CreateTable
CREATE TABLE "DailyReading" (
    "id" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "dayNumber" INTEGER NOT NULL,
    "bookTitle" TEXT NOT NULL,
    "dateLine" TEXT NOT NULL,
    "hookTitle" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "questions" JSONB NOT NULL,
    "answers" JSONB NOT NULL,
    "hookTitleFr" TEXT,
    "bodyFr" TEXT,
    "questionsFr" JSONB,
    "answersFr" JSONB,
    "postedAt" TIMESTAMP(3),
    "postedVia" TEXT,
    "postedByPersonId" TEXT,
    "messageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DailyReading_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DailyReadingRead" (
    "id" TEXT NOT NULL,
    "readingId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DailyReadingRead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DailyReadingAttempt" (
    "id" TEXT NOT NULL,
    "readingId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "choices" JSONB NOT NULL,
    "correct" INTEGER NOT NULL,
    "tokens" DECIMAL(12,6) NOT NULL,
    "doubled" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DailyReadingAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DailyReading_date_key" ON "DailyReading"("date");

-- CreateIndex
CREATE UNIQUE INDEX "DailyReading_messageId_key" ON "DailyReading"("messageId");

-- CreateIndex
CREATE INDEX "DailyReading_postedAt_idx" ON "DailyReading"("postedAt");

-- CreateIndex
CREATE INDEX "DailyReadingRead_personId_idx" ON "DailyReadingRead"("personId");

-- CreateIndex
CREATE UNIQUE INDEX "DailyReadingRead_readingId_personId_key" ON "DailyReadingRead"("readingId", "personId");

-- CreateIndex
CREATE INDEX "DailyReadingAttempt_personId_idx" ON "DailyReadingAttempt"("personId");

-- CreateIndex
CREATE UNIQUE INDEX "DailyReadingAttempt_readingId_personId_key" ON "DailyReadingAttempt"("readingId", "personId");

-- CreateIndex
CREATE UNIQUE INDEX "TokenEntry_dailyAttemptId_key" ON "TokenEntry"("dailyAttemptId");

-- AddForeignKey
ALTER TABLE "DailyReadingRead" ADD CONSTRAINT "DailyReadingRead_readingId_fkey" FOREIGN KEY ("readingId") REFERENCES "DailyReading"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyReadingRead" ADD CONSTRAINT "DailyReadingRead_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyReadingAttempt" ADD CONSTRAINT "DailyReadingAttempt_readingId_fkey" FOREIGN KEY ("readingId") REFERENCES "DailyReading"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyReadingAttempt" ADD CONSTRAINT "DailyReadingAttempt_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

