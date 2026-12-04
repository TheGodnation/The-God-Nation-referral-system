-- "Begin your training": the conditions sent in the person's private chat, and the moment they agreed.
ALTER TABLE "TrainingEnrollment" ADD COLUMN "conditionsSentAt" TIMESTAMP(3);
ALTER TABLE "TrainingEnrollment" ADD COLUMN "agreedAt" TIMESTAMP(3);
