-- The "Moments from our family" photos on the member Chats page, editable by the central admin.
CREATE TABLE "MomentPhoto" (
  "id" TEXT NOT NULL,
  "staticPath" TEXT,
  "storageKey" TEXT,
  "mimeType" TEXT,
  "byteSize" INTEGER,
  "captionEn" TEXT NOT NULL DEFAULT '',
  "captionFr" TEXT NOT NULL DEFAULT '',
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "MomentPhoto_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "MomentPhoto_sortOrder_idx" ON "MomentPhoto"("sortOrder");

-- The founder's five first choices (the website's own photographs), in his order.
INSERT INTO "MomentPhoto" ("id", "staticPath", "captionEn", "captionFr", "sortOrder", "updatedAt") VALUES
  ('moment-prayer',      '/site/prayer-group.jpg',        'Together in prayer',         'Ensemble dans la prière',         0, CURRENT_TIMESTAMP),
  ('moment-online',      '/site/digital-online.jpg',      'Together, even online',      'Ensemble, même en ligne',         1, CURRENT_TIMESTAMP),
  ('moment-skills',      '/site/skills-learning.jpg',     'Growing our skills',         'Développer nos compétences',      2, CURRENT_TIMESTAMP),
  ('moment-leadership',  '/site/discipleship-teaching.jpg','Learning to lead',          'Apprendre à diriger',             3, CURRENT_TIMESTAMP),
  ('moment-role',        '/site/role-online.jpg',         'Everyone has a role',        'Chacun a un rôle',                4, CURRENT_TIMESTAMP);
