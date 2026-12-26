-- CreateTable
CREATE TABLE "LiveCaption" (
    "id" SERIAL NOT NULL,
    "eventId" TEXT NOT NULL,
    "speakerPersonId" TEXT NOT NULL,
    "lang" TEXT NOT NULL,
    "original" TEXT NOT NULL,
    "en" TEXT NOT NULL,
    "fr" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LiveCaption_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LiveCaption_eventId_id_idx" ON "LiveCaption"("eventId", "id");

-- AddForeignKey
ALTER TABLE "LiveCaption" ADD CONSTRAINT "LiveCaption_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "LiveEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LiveCaption" ADD CONSTRAINT "LiveCaption_speakerPersonId_fkey" FOREIGN KEY ("speakerPersonId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;
