-- The founder (31 December 2026): the teachers' messages already sent lose two things: step 6 (the reward) and the link to the group
-- at the end. Only those lines are taken off the teaching programme's own messages; nothing is sent again.
UPDATE "PrivateMessage"
SET "body" = regexp_replace(
  regexp_replace("body", E'\\n6\\. (After your teaching|Après votre enseignement)[^\\n]*', ''),
  E'\\n\\n(Open the group: |Ouvrir le groupe : )https?://[^[:space:]]+$', '')
WHERE ("body" LIKE '%*My instructions for your teaching*%' OR "body" LIKE '%*Mes consignes pour votre enseignement*%'
    OR "body" LIKE '%*How to give your teaching*%' OR "body" LIKE '%*Comment donner votre enseignement*%')
  AND ("body" ~ E'\\n\\n(Open the group: |Ouvrir le groupe : )https?://[^[:space:]]+$'
    OR "body" ~ E'\\n6\\. (After your teaching|Après votre enseignement)');
