-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "TokenReason" ADD VALUE 'INVITE_REWARD';
ALTER TYPE "TokenReason" ADD VALUE 'LEADERSHIP_BOOK';

-- AlterTable
ALTER TABLE "TokenEntry" ADD COLUMN     "invitedPersonId" TEXT,
ADD COLUMN     "leadershipBookKey" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "TokenEntry_invitedPersonId_key" ON "TokenEntry"("invitedPersonId");

-- CreateIndex
CREATE UNIQUE INDEX "TokenEntry_leadershipBookKey_key" ON "TokenEntry"("leadershipBookKey");

