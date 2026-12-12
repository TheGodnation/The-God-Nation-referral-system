-- The founder asked (12 December 2026) to withdraw every "how your studies are going" message sent automatically every 3 days
-- from his profile (lib/trainingReminders.ts): many reached students who had already finished their books on WhatsApp.
-- They are removed completely (not shown as "This message was removed"). Only these automatic messages, sent from the central
-- admin's own member profile, are touched; nothing else.
DELETE FROM "PrivateMessage"
WHERE "senderPersonId" IN (SELECT "personId" FROM "User" WHERE "role" = 'ADMIN' AND "personId" IS NOT NULL)
  AND (
    "body" LIKE 'Hello % 🙏 Here is how your studies are going.%'
    OR "body" LIKE 'Bonjour % 🙏 Voici où en sont vos études.%'
  );
