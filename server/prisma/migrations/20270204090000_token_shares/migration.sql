-- The Faithful Keeper pool and the project's shares, created with every member reward (49 / 16 + 5 / 30).
ALTER TYPE "TokenReason" ADD VALUE 'KEEPER_POOL_SHARE';
ALTER TYPE "TokenReason" ADD VALUE 'FOUNDER_SHARE';
ALTER TYPE "TokenReason" ADD VALUE 'TEAM_SHARE';
ALTER TYPE "TokenReason" ADD VALUE 'PARTNERS_SHARE';
ALTER TYPE "TokenReason" ADD VALUE 'ECOSYSTEM_SHARE';
ALTER TYPE "TokenReason" ADD VALUE 'LIQUIDITY_SHARE';

ALTER TABLE "TokenEntry" ADD COLUMN "shareOfEntryId" TEXT;
CREATE UNIQUE INDEX "TokenEntry_shareOfEntryId_reason_key" ON "TokenEntry"("shareOfEntryId", "reason");
