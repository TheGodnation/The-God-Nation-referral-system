-- Messages somebody wrote themselves (not the automatic ones). Messages already there stay "false".
ALTER TABLE "PrivateMessage" ADD COLUMN "byHand" BOOLEAN NOT NULL DEFAULT false;
