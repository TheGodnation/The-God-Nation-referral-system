-- AlterTable
ALTER TABLE "TeachingSettings" ADD COLUMN     "endDate" TIMESTAMP(3);


-- The central admin stopped the weekly teaching after its second week (6 December 2026): no week from Monday 7 December on is
-- given, reminded or rated (the meditation and prayer start that week). The past weeks and their results stay.
UPDATE "TeachingSettings" SET "endDate" = '2026-12-07 00:00:00' WHERE "endDate" IS NULL;
