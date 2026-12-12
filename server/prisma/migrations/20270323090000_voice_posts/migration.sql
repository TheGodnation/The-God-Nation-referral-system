-- A voice recording with a Home post, a comment, or a prayer request.
ALTER TABLE "UpdatePost" ADD COLUMN "voiceStorageKey" TEXT, ADD COLUMN "voiceMimeType" TEXT, ADD COLUMN "voiceByteSize" INTEGER, ADD COLUMN "voiceDurationMs" INTEGER;
ALTER TABLE "UpdateComment" ADD COLUMN "voiceStorageKey" TEXT, ADD COLUMN "voiceMimeType" TEXT, ADD COLUMN "voiceByteSize" INTEGER, ADD COLUMN "voiceDurationMs" INTEGER;
ALTER TABLE "PrayerRequest" ADD COLUMN "voiceStorageKey" TEXT, ADD COLUMN "voiceMimeType" TEXT, ADD COLUMN "voiceByteSize" INTEGER, ADD COLUMN "voiceDurationMs" INTEGER;
