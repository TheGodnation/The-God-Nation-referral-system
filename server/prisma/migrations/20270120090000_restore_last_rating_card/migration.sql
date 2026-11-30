-- One-time repair, asked for by the founder on 30 November 2026: the last rating card in the teaching group was removed by mistake.
-- The newest rating card in the group the teachings use is brought back if it was removed since 29 November (removed for everyone, or
-- hidden from one person's own chat); nothing else is touched. Ratings are kept per teacher and week, not on the card, and were
-- never deleted, so they all show again with it.
UPDATE "Message" SET "deletedAt" = NULL, "deletedByPersonId" = NULL
WHERE "id" = (
  SELECT m."id"
  FROM "Message" m
  JOIN "Conversation" c ON c."id" = m."conversationId"
  JOIN "TeachingSettings" s ON s."id" = 'main' AND s."ratersCommunityId" = c."communityId"
  WHERE m."kind" = 'TEACHING_RATING'
  ORDER BY m."createdAt" DESC
  LIMIT 1
)
AND "deletedAt" IS NOT NULL
AND "deletedAt" > TIMESTAMP '2026-11-29 00:00:00';

DELETE FROM "MessageHiddenForPerson"
WHERE "messageId" = (
  SELECT m."id"
  FROM "Message" m
  JOIN "Conversation" c ON c."id" = m."conversationId"
  JOIN "TeachingSettings" s ON s."id" = 'main' AND s."ratersCommunityId" = c."communityId"
  WHERE m."kind" = 'TEACHING_RATING'
  ORDER BY m."createdAt" DESC
  LIMIT 1
)
AND "createdAt" > TIMESTAMP '2026-11-29 00:00:00';
