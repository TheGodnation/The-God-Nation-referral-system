-- The last "how far you have gone" reminder sent to a student.
ALTER TABLE "TrainingEnrollment" ADD COLUMN "lastProgressReminderAt" TIMESTAMP(3);
