-- Reward teachers of the daily teaching: a list chosen by the central admin, and who taught each day (confirmed by him).
CREATE TABLE "DailyTeacher" (
    "id" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DailyTeacher_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DailyTeacher_personId_key" ON "DailyTeacher"("personId");
ALTER TABLE "DailyTeacher" ADD CONSTRAINT "DailyTeacher_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "DailyReading" ADD COLUMN "teacherPersonId" TEXT;
ALTER TABLE "DailyReading" ADD COLUMN "teacherDecision" TEXT;
ALTER TABLE "DailyReading" ADD COLUMN "teacherDecidedAt" TIMESTAMP(3);
