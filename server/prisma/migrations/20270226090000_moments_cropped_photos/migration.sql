-- The "Moments from our family" photos, cropped to what matters (a few faces, the laptop, the prayer), and the community
-- representation photo added before the last one. Only rows the founder has not already changed are touched.
UPDATE "MomentPhoto" SET "staticPath" = '/site/moments/prayer.jpg',     "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = 'moment-prayer'     AND "staticPath" = '/site/prayer-group.jpg';
UPDATE "MomentPhoto" SET "staticPath" = '/site/moments/online.jpg',     "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = 'moment-online'     AND "staticPath" = '/site/digital-online.jpg';
UPDATE "MomentPhoto" SET "staticPath" = '/site/moments/skills.jpg',     "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = 'moment-skills'     AND "staticPath" = '/site/skills-learning.jpg';
UPDATE "MomentPhoto" SET "staticPath" = '/site/moments/leadership.jpg', "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = 'moment-leadership' AND "staticPath" = '/site/discipleship-teaching.jpg';
UPDATE "MomentPhoto" SET "staticPath" = '/site/moments/role.jpg',       "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = 'moment-role'       AND "staticPath" = '/site/role-online.jpg';

-- The community photo goes in just before the last one.
UPDATE "MomentPhoto" SET "sortOrder" = 5 WHERE "id" = 'moment-role' AND "sortOrder" = 4;
INSERT INTO "MomentPhoto" ("id", "staticPath", "captionEn", "captionFr", "sortOrder", "updatedAt")
SELECT 'moment-community', '/site/moments/community.jpg', 'Every community has a place', 'Chaque communauté a sa place', 4, CURRENT_TIMESTAMP
WHERE EXISTS (SELECT 1 FROM "MomentPhoto" WHERE "id" = 'moment-role')
  AND NOT EXISTS (SELECT 1 FROM "MomentPhoto" WHERE "id" = 'moment-community');
