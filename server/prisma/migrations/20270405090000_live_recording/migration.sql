-- The live teachings of the prayer room, kept for whoever comes later: only additions.
-- CreateTable
CREATE TABLE "LiveRecording" (
    "id" TEXT NOT NULL,
    "gatheringId" TEXT NOT NULL,
    "liveEventId" TEXT,
    "videoId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'RECORDING',
    "storageKey" TEXT,
    "mime" TEXT,
    "bytes" INTEGER,
    "durationMs" INTEGER,
    "lastPieceAt" TIMESTAMP(3),
    "doneAt" TIMESTAMP(3),
    "joinStartedAt" TIMESTAMP(3),
    "tries" INTEGER NOT NULL DEFAULT 0,
    "readyAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LiveRecording_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LiveRecordingPiece" (
    "id" TEXT NOT NULL,
    "recordingId" TEXT NOT NULL,
    "take" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LiveRecordingPiece_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LiveRecording_liveEventId_key" ON "LiveRecording"("liveEventId");

-- CreateIndex
CREATE UNIQUE INDEX "LiveRecording_storageKey_key" ON "LiveRecording"("storageKey");

-- CreateIndex
CREATE INDEX "LiveRecording_status_idx" ON "LiveRecording"("status");

-- CreateIndex
CREATE UNIQUE INDEX "LiveRecording_gatheringId_videoId_key" ON "LiveRecording"("gatheringId", "videoId");

-- CreateIndex
CREATE UNIQUE INDEX "LiveRecordingPiece_recordingId_take_seq_key" ON "LiveRecordingPiece"("recordingId", "take", "seq");

-- AddForeignKey
ALTER TABLE "LiveRecording" ADD CONSTRAINT "LiveRecording_gatheringId_fkey" FOREIGN KEY ("gatheringId") REFERENCES "AssemblyEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LiveRecording" ADD CONSTRAINT "LiveRecording_liveEventId_fkey" FOREIGN KEY ("liveEventId") REFERENCES "LiveEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LiveRecordingPiece" ADD CONSTRAINT "LiveRecordingPiece_recordingId_fkey" FOREIGN KEY ("recordingId") REFERENCES "LiveRecording"("id") ON DELETE CASCADE ON UPDATE CASCADE;

