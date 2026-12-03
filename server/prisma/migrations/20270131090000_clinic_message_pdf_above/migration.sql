-- The December message now opens with "Shalom, Kingdom Citizen!" and points to the PDF sent just above it. A message saved in the
-- app with the earlier wording (it said the book was attached or came with the message) is cleared, so the new one is used.
UPDATE "Settings"
SET "clinicBookMessageEn" = NULL, "clinicBookMessageFr" = NULL, "clinicBookMessageBookId" = NULL
WHERE "clinicBookMessageEn" LIKE '%is attached to this message%' OR "clinicBookMessageEn" LIKE '%comes with this message%';
