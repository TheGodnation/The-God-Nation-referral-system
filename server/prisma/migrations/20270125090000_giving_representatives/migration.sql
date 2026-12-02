-- CreateEnum
CREATE TYPE "GiftOrderStatus" AS ENUM ('OPEN', 'RECEIVED', 'CANCELLED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'GIFT_ORDER_NEW';
ALTER TYPE "NotificationType" ADD VALUE 'GIFT_ORDER_MESSAGE';

-- AlterTable
ALTER TABLE "PaymentAgent" ADD COLUMN     "gifts" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "GiftOrder" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "personId" TEXT,
    "visitorName" TEXT,
    "visitorPhone" TEXT,
    "visitorToken" TEXT,
    "language" TEXT NOT NULL DEFAULT 'en',
    "kind" "GiftKind" NOT NULL DEFAULT 'FREE_WILL',
    "campaignId" TEXT,
    "anonymous" BOOLEAN NOT NULL DEFAULT false,
    "amountPlanned" INTEGER,
    "status" "GiftOrderStatus" NOT NULL DEFAULT 'OPEN',
    "giftId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "GiftOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GiftOrderMessage" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "senderPersonId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GiftOrderMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GiftOrder_code_key" ON "GiftOrder"("code");

-- CreateIndex
CREATE UNIQUE INDEX "GiftOrder_visitorToken_key" ON "GiftOrder"("visitorToken");

-- CreateIndex
CREATE UNIQUE INDEX "GiftOrder_giftId_key" ON "GiftOrder"("giftId");

-- CreateIndex
CREATE INDEX "GiftOrder_agentId_status_createdAt_idx" ON "GiftOrder"("agentId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "GiftOrder_personId_createdAt_idx" ON "GiftOrder"("personId", "createdAt");

-- CreateIndex
CREATE INDEX "GiftOrderMessage_orderId_createdAt_idx" ON "GiftOrderMessage"("orderId", "createdAt");

-- AddForeignKey
ALTER TABLE "GiftOrder" ADD CONSTRAINT "GiftOrder_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "PaymentAgent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GiftOrder" ADD CONSTRAINT "GiftOrder_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GiftOrderMessage" ADD CONSTRAINT "GiftOrderMessage_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "GiftOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GiftOrderMessage" ADD CONSTRAINT "GiftOrderMessage_senderPersonId_fkey" FOREIGN KEY ("senderPersonId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

