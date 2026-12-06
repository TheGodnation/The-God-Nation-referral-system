-- AlterTable
ALTER TABLE "TokenEntry" ADD COLUMN     "inviteStayPersonId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "TokenEntry_inviteStayPersonId_key" ON "TokenEntry"("inviteStayPersonId");


-- Paying Leadership Academy books with King's Tokens is switched off for now (decided by the central admin on 6 December 2026).
-- Payments already waiting keep the tokens they used. The central admin can switch it back on in King's Tokens settings.
UPDATE "Settings" SET "tokenSpendEnabled" = false;
