-- 3 December 2026: the central admin wants nobody to open the December Dominion Clinic book until he has sent it himself, with his
-- message. The deliveries made before that (by leaders, or automatically, with only the short line) are taken back, so the book
-- closes for those members until his sending reaches them with the book and his message. Automatic sending is switched off.
DELETE FROM "BookDelivery" d
USING "LibraryBook" b, "MonthlyDevotional" m
WHERE d."bookId" = b."id"
  AND m."id" = b."devotionalId"
  AND m."titleEn" = 'Dominion Clinic, Month 1: You Were Made to Rule'
  AND d."announcedAt" IS NULL;

UPDATE "Settings" SET "clinicAutoSend" = false;
