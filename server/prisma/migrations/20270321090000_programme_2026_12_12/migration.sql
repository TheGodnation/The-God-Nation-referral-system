-- The founder's programme for Saturday 12 December 2026, 8 pm (Cameroon), written into that evening's event of the Headquarters
-- assembly at his request (he can still change everything afterwards in Events → Change). Only an event of the Headquarters assembly
-- starting between 7:30 and 8:30 pm Cameroon time that day is touched; on any other database nothing matches and nothing happens.
UPDATE "AssemblyEvent"
SET "title" = 'The Faith That Moves Mountains',
    "titleFr" = 'La foi qui déplace les montagnes',
    "gatheringKind" = 'MEDITATION',
    "sharingsOn" = true,
    "topicsOn" = true,
    "openingMinutes" = 30,
    "scriptureRef" = 'Matthew 17:20–21 (KJV) · Matthieu 17.20-21 (LSG)',
    "scriptureEn" = '20 And Jesus said unto them, Because of your unbelief: for verily I say unto you, If ye have faith as a grain of mustard seed, ye shall say unto this mountain, Remove hence to yonder place; and it shall remove; and nothing shall be impossible unto you.
21 Howbeit this kind goeth not out but by prayer and fasting.',
    "scriptureFr" = '20 C''est à cause de votre incrédulité, leur dit Jésus. Je vous le dis en vérité, si vous aviez de la foi comme un grain de sénevé, vous diriez à cette montagne : Transporte-toi d''ici là, et elle se transporterait ; rien ne vous serait impossible.
21 Mais cette sorte de démon ne sort que par la prière et par le jeûne.',
    "directionEn" = 'Topic: THE FAITH THAT MOVES MOUNTAINS

PART ONE – Corporate meditation (30 minutes)
When the clock starts, read the passage slowly, several times. Seek to understand the words of Jesus and the truths, instructions and principles in His teaching. Use the three questions below.

PART TWO – Teaching and sharing
After the 30 minutes, listen to the teaching. Then, when sharing opens, tap "Tap here and speak" and share your discoveries, revelations, lessons and convictions (3 to 5 minutes).

PART THREE – Prayer requests and corporate prayer
Tap "Ask for prayer" to present your prayer need. Then the leader gives one or two prayer topics: tap "Join the prayer" and pray out loud with everyone. When the leader says Amen, your prayer is sent by itself.

Before you leave, tap "Amen — I was here". 🙏',
    "directionFr" = 'Thème : LA FOI QUI DÉPLACE LES MONTAGNES

PREMIÈRE PARTIE – Méditation collective (30 minutes)
Quand l''horloge démarre, lisez le passage lentement, plusieurs fois. Cherchez à comprendre les paroles de Jésus et les vérités, instructions et principes contenus dans Son enseignement. Servez-vous des trois questions ci-dessous.

DEUXIÈME PARTIE – Enseignement et partage
Après les 30 minutes, écoutez l''enseignement. Ensuite, quand le partage s''ouvre, touchez « Appuyez ici et parlez » et partagez vos découvertes, révélations, leçons et convictions (3 à 5 minutes).

TROISIÈME PARTIE – Sujets de prière et prière collective
Touchez « Demander la prière » pour présenter votre besoin de prière. Ensuite, le responsable donne un ou deux sujets de prière : touchez « Rejoindre la prière » et priez à voix haute avec tout le monde. Quand le responsable dit Amen, votre prière est envoyée toute seule.

Avant de partir, touchez « Amen — j''étais là ». 🙏',
    "questionsEn" = 'What is faith? What does it mean to have faith?
What is a mountain? What situations, challenges or obstacles can be described as mountains in someone''s life?
Why did Jesus say we should speak to the mountain, rather than merely talk about it or complain about it?',
    "questionsFr" = 'Qu''est-ce que la foi ? Que signifie avoir la foi ?
Qu''est-ce qu''une montagne ? Quelles situations, quels défis ou obstacles peuvent être appelés des montagnes dans la vie de quelqu''un ?
Pourquoi Jésus a-t-il dit de parler à la montagne, plutôt que d''en parler seulement ou de s''en plaindre ?'
WHERE "communityId" = (SELECT "headquartersCommunityId" FROM "Settings" WHERE "id" = 'singleton')
  AND "startsAt" >= TIMESTAMP '2026-12-12 18:30:00'
  AND "startsAt" <= TIMESTAMP '2026-12-12 19:30:00'
  AND "cancelledAt" IS NULL;
