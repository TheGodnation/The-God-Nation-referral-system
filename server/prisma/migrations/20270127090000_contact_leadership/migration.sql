-- Visitors' messages to the leadership team: WhatsApp number, topic, answered.
CREATE TYPE "ContactTopic" AS ENUM ('SUPPORT', 'ACADEMY', 'JOINING', 'OTHER');
ALTER TABLE "ContactMessage" ALTER COLUMN "email" DROP NOT NULL;
ALTER TABLE "ContactMessage" ADD COLUMN "whatsapp" TEXT;
ALTER TABLE "ContactMessage" ADD COLUMN "topic" "ContactTopic" NOT NULL DEFAULT 'OTHER';
ALTER TABLE "ContactMessage" ADD COLUMN "answeredAt" TIMESTAMP(3);
ALTER TABLE "ContactMessage" ADD COLUMN "answeredByPersonId" TEXT;
CREATE INDEX "ContactMessage_answeredAt_idx" ON "ContactMessage"("answeredAt");
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'CONTACT_MESSAGE_NEW';
