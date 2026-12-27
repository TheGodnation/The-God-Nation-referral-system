-- The daily scripture teaching: only additions.
-- AlterEnum
ALTER TYPE "TokenReason" ADD VALUE 'SCRIPTURE_QUIZ';

-- AlterTable
ALTER TABLE "TokenEntry" ADD COLUMN     "scriptureAnswerId" TEXT,
ADD COLUMN     "scriptureTurnId" TEXT;

-- CreateTable
CREATE TABLE "ScriptureProgram" (
    "id" TEXT NOT NULL,
    "communityId" TEXT NOT NULL,
    "createdByPersonId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScriptureProgram_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScriptureTurn" (
    "id" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "communityId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "scripture" TEXT NOT NULL DEFAULT '',
    "guidance" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PLANNED',
    "held" BOOLEAN NOT NULL DEFAULT false,
    "voiceKey" TEXT,
    "voiceMime" TEXT,
    "voiceBytes" INTEGER,
    "voiceMs" INTEGER,
    "keptAt" TIMESTAMP(3),
    "transcript" TEXT,
    "translated" TEXT,
    "spokenLang" "Language",
    "questions" JSONB,
    "prepareTries" INTEGER NOT NULL DEFAULT 0,
    "prepareAt" TIMESTAMP(3),
    "postedAt" TIMESTAMP(3),
    "voiceMessageId" TEXT,
    "cardMessageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScriptureTurn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScriptureRemark" (
    "id" TEXT NOT NULL,
    "turnId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScriptureRemark_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScriptureAnswer" (
    "id" TEXT NOT NULL,
    "turnId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "choices" JSONB NOT NULL,
    "correct" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScriptureAnswer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ScriptureProgram_communityId_idx" ON "ScriptureProgram"("communityId");

-- CreateIndex
CREATE UNIQUE INDEX "ScriptureTurn_voiceKey_key" ON "ScriptureTurn"("voiceKey");

-- CreateIndex
CREATE UNIQUE INDEX "ScriptureTurn_voiceMessageId_key" ON "ScriptureTurn"("voiceMessageId");

-- CreateIndex
CREATE UNIQUE INDEX "ScriptureTurn_cardMessageId_key" ON "ScriptureTurn"("cardMessageId");

-- CreateIndex
CREATE INDEX "ScriptureTurn_communityId_startsAt_idx" ON "ScriptureTurn"("communityId", "startsAt");

-- CreateIndex
CREATE INDEX "ScriptureTurn_personId_startsAt_idx" ON "ScriptureTurn"("personId", "startsAt");

-- CreateIndex
CREATE INDEX "ScriptureTurn_status_startsAt_idx" ON "ScriptureTurn"("status", "startsAt");

-- CreateIndex
CREATE UNIQUE INDEX "ScriptureRemark_turnId_personId_key" ON "ScriptureRemark"("turnId", "personId");

-- CreateIndex
CREATE UNIQUE INDEX "ScriptureAnswer_turnId_personId_key" ON "ScriptureAnswer"("turnId", "personId");

-- CreateIndex
CREATE UNIQUE INDEX "TokenEntry_scriptureTurnId_key" ON "TokenEntry"("scriptureTurnId");

-- CreateIndex
CREATE UNIQUE INDEX "TokenEntry_scriptureAnswerId_key" ON "TokenEntry"("scriptureAnswerId");

-- AddForeignKey
ALTER TABLE "ScriptureTurn" ADD CONSTRAINT "ScriptureTurn_programId_fkey" FOREIGN KEY ("programId") REFERENCES "ScriptureProgram"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScriptureTurn" ADD CONSTRAINT "ScriptureTurn_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScriptureRemark" ADD CONSTRAINT "ScriptureRemark_turnId_fkey" FOREIGN KEY ("turnId") REFERENCES "ScriptureTurn"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScriptureRemark" ADD CONSTRAINT "ScriptureRemark_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScriptureAnswer" ADD CONSTRAINT "ScriptureAnswer_turnId_fkey" FOREIGN KEY ("turnId") REFERENCES "ScriptureTurn"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScriptureAnswer" ADD CONSTRAINT "ScriptureAnswer_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

