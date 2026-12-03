-- 3 December 2026: the earlier sending of the December Dominion Clinic book is withdrawn (the central admin sends the final edition
-- himself, with his message). The short messages that carried it ("Your Dominion Clinic book has arrived..." and the French one) are
-- removed from the private chats, so nobody follows them to the book any more.
DELETE FROM "PrivateMessage"
WHERE "body" LIKE 'Your Dominion Clinic book has arrived:%'
   OR "body" LIKE 'Votre livre Clinique de la Domination est arrivé%';
