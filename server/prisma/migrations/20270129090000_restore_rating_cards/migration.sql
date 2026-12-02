-- 2 December 2026: two teachings' rating cards looked as if they stood before the teaching on screens that had the chat open
-- (the server had already moved them after the teacher's last voice note), so the central admin deleted them. They are in the
-- right place: bring them back.
UPDATE "Message"
SET "deletedAt" = NULL, "deletedByPersonId" = NULL
WHERE "kind" = 'TEACHING_RATING'
  AND "createdAt" >= TIMESTAMP '2026-12-02 00:00:00' AND "createdAt" < TIMESTAMP '2026-12-03 00:00:00'
  AND "deletedAt" >= TIMESTAMP '2026-12-02 00:00:00' AND "deletedAt" < TIMESTAMP '2026-12-03 00:00:00';
