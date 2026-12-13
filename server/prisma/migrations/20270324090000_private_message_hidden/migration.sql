-- "Delete for me" in a private chat: one row per (message, viewer).
CREATE TABLE "PrivateMessageHidden" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "actorKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PrivateMessageHidden_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PrivateMessageHidden_messageId_actorKey_key" ON "PrivateMessageHidden"("messageId", "actorKey");
CREATE INDEX "PrivateMessageHidden_actorKey_idx" ON "PrivateMessageHidden"("actorKey");

ALTER TABLE "PrivateMessageHidden" ADD CONSTRAINT "PrivateMessageHidden_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "PrivateMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
