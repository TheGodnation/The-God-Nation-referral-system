-- Book 12, Set 2, question 17 ("the three steps to live from rights"): the right answer listed four verbs, which looked like
-- four steps. The book has three steps (know it, believe it, then declare and enforce it), so the answer now reads as three.
-- Only that one answer is changed, and only if it still has the original wording (so nothing the founder edited is touched).
UPDATE "Option" o
SET "textEn" = $bp$Not living from his rights: know it, believe it, and then declare and enforce it$bp$,
    "textFr" = $bp$Ne pas vivre de ses droits : le connaître, y croire, puis le déclarer et le faire respecter$bp$
FROM "Question" q
JOIN "Assessment" a ON a."id" = q."assessmentId"
JOIN "LibraryBook" b ON b."id" = a."trainingBookId"
WHERE o."questionId" = q."id"
  AND b."kind" = 'TRAINING' AND b."trainingOrder" = 12
  AND q."setNumber" = 2
  AND o."isCorrect" = TRUE
  AND o."textEn" = $bp$Not living from his rights: know it, believe it, declare it and enforce it$bp$;
