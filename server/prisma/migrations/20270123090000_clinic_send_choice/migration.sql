-- The monthly Dominion Clinic book goes out by itself only when the central admin switches it on; until then they choose who gets it.
ALTER TABLE "Settings" ADD COLUMN "clinicAutoSend" BOOLEAN NOT NULL DEFAULT false;
