-- AlterTable
ALTER TABLE "Message" ADD COLUMN "clientId" TEXT;

-- AlterTable
ALTER TABLE "PrivateMessage" ADD COLUMN "clientId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Message_conversationId_clientId_key" ON "Message"("conversationId", "clientId");

-- CreateIndex
CREATE UNIQUE INDEX "PrivateMessage_conversationId_clientId_key" ON "PrivateMessage"("conversationId", "clientId");
