-- AlterTable
ALTER TABLE "GatheringReaction" ADD COLUMN     "targetId" TEXT,
ADD COLUMN     "targetType" TEXT;

-- CreateIndex
CREATE INDEX "GatheringReaction_eventId_targetId_idx" ON "GatheringReaction"("eventId", "targetId");

