-- The live inside the Meditation and Prayer Room: only additions.
ALTER TABLE "AssemblyEvent" ADD COLUMN "liveVideoId" TEXT;
ALTER TABLE "AssemblyEvent" ADD COLUMN "liveVideoOn" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "LiveEvent" ADD COLUMN "gatheringId" TEXT;
CREATE INDEX "LiveEvent_gatheringId_status_idx" ON "LiveEvent"("gatheringId", "status");
ALTER TABLE "LiveEvent" ADD CONSTRAINT "LiveEvent_gatheringId_fkey" FOREIGN KEY ("gatheringId") REFERENCES "AssemblyEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;
