-- Voice recordings converted into a form every phone can play. The original file is kept, and recorded here.
CREATE TABLE "AudioConversion" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "rowId" TEXT NOT NULL,
    "oldRowId" TEXT,
    "originalKey" TEXT NOT NULL,
    "currentKey" TEXT NOT NULL,
    "originalMime" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "tries" INTEGER NOT NULL DEFAULT 1,
    "detail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AudioConversion_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AudioConversion_originalKey_key" ON "AudioConversion"("originalKey");
CREATE INDEX "AudioConversion_currentKey_idx" ON "AudioConversion"("currentKey");
CREATE INDEX "AudioConversion_oldRowId_idx" ON "AudioConversion"("oldRowId");
