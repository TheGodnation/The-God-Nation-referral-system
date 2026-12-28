-- While every microphone is open, the host can still mute one person: who is muted.
ALTER TABLE "LiveEvent" ADD COLUMN "mutedIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
