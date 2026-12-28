import { communityNameFor, wantsFrench } from '../lib/communityName';
import { isCentralAdminPerson } from '../lib/centralAdmin';
import { communityGenerations, getHeadquartersCommunityId, getLeadershipTeamCommunityId } from '../lib/tree';
import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireMember } from '../lib/memberAuth';
import { requireCsrf } from '../lib/csrf';
import { memberAssessmentLimiter, memberProfileUpdateLimiter } from '../lib/rateLimit';
import { bookPassedPrompt } from '../lib/bookPayments';
import { sendBookPassedMessage } from '../lib/studentWalk';
import { createAttempt, submitAttempt, AssessmentSubmissionError } from '../lib/assessmentScoring';
import { computeTrainingProgressForPerson } from '../lib/trainingProgress';
import { recordAudit } from '../lib/audit';
import { examAccess } from '../lib/examWorld';
import { shuffleOptionsFor, startTrainingAttempt, trainingExamState, TrainingExamError } from '../lib/trainingExam';
import { asyncHandler } from '../lib/asyncHandler';
import { listResults } from '../lib/examResults';
import { PersonalAnswersError, personalQuestionsFor, prepareAnswers, recordFaith, savePersonalAnswers } from '../lib/faith';
import { groupsJustAddedTo } from '../lib/justAdded';

const router = Router();

router.use(requireMember);

// Who may see/take an exam: devotional exams for members who can see the
// devotional (network-wide, or one of their groups); leadership-training
// book exams only for a paid trainee whose book is open. See
// lib/examWorld.ts. An exam that is neither stays Admin-only.
async function getEligibleAssessmentForMember(personId: string, assessmentId: string) {
  const access = await examAccess(personId, assessmentId);
  if (!access.canView) return null;
  const assessment = await prisma.assessment.findUnique({
    where: { id: assessmentId },
    include: { devotional: true, trainingBook: true },
  });
  return assessment ? { ...assessment, access } : null;
}

// GET /api/member/devotionals — eligible, published devotionals with their
// eligible (published/locked, never draft) assessments.
router.get('/devotionals', asyncHandler(async (req, res) => {
  const personId = req.member!.personId;

  const activeMemberships = await prisma.communityMembership.findMany({
    where: { personId, status: 'ACTIVE' },
    select: { communityId: true },
  });
  const communityIds = activeMemberships.map((m) => m.communityId);

  const devotionals = await prisma.monthlyDevotional.findMany({
    where: {
      status: 'PUBLISHED',
      OR: [{ communityId: null }, { communityId: { in: communityIds } }],
    },
    include: {
      community: { select: { id: true, name: true } },
      assessments: {
        where: { status: { in: ['PUBLISHED', 'LOCKED'] } },
        select: { id: true, titleEn: true, titleFr: true, passMark: true, maxAttempts: true, status: true },
      },
    },
    orderBy: { startDate: 'desc' },
  });

  res.json({ items: devotionals });
}));

// GET /api/member/assessments/:id — detail, only if eligible.
router.get('/assessments/:id', asyncHandler(async (req, res) => {
  const assessment = await getEligibleAssessmentForMember(req.member!.personId, req.params.id);
  if (!assessment) return res.status(404).json({ error: 'Assessment not found.' });

  const teaching = await prisma.teaching.findUnique({ where: { assessmentId: assessment.id }, select: { id: true, title: true } });
  res.json({
    teaching,
    id: assessment.id,
    titleEn: assessment.titleEn,
    titleFr: assessment.titleFr,
    passMark: assessment.passMark,
    maxAttempts: assessment.maxAttempts,
    status: assessment.status,
    devotional: assessment.devotional
      ? { id: assessment.devotional.id, titleEn: assessment.devotional.titleEn, titleFr: assessment.devotional.titleFr }
      : null,
    // Exam World extras.
    weekNumber: assessment.weekNumber,
    trainingBook: assessment.trainingBook
      ? { id: assessment.trainingBook.id, trainingOrder: assessment.trainingBook.trainingOrder, titleEn: assessment.trainingBook.titleEn, titleFr: assessment.trainingBook.titleFr }
      : null,
    // Weekly devotional exams: only the first try counts.
    firstTryCounts: assessment.weekNumber !== null,
    open: assessment.access.canStart,
    // Leadership book exams: one try; a retake is asked for and granted
    // by the central admin, with new questions (lib/trainingExam.ts).
    training: assessment.trainingBookId ? await trainingExamState(req.member!.personId, assessment.id) : null,
  });
}));

// GET /api/member/assessments/:id/my-attempts — the member's OWN attempt
// history for this assessment only.
router.get('/assessments/:id/my-attempts', asyncHandler(async (req, res) => {
  const assessment = await getEligibleAssessmentForMember(req.member!.personId, req.params.id);
  if (!assessment) return res.status(404).json({ error: 'Assessment not found.' });

  const attempts = await prisma.attempt.findMany({
    where: { personId: req.member!.personId, assessmentId: assessment.id },
    orderBy: { attemptNumber: 'asc' },
  });

  res.json({ items: attempts });
}));

// POST /api/member/assessments/:id/attempts — start (or resume) the
// member's OWN attempt. The authenticated Person is the only identity ever
// used here; nothing from the request body can override it.
router.post(
  '/assessments/:id/attempts',
  memberAssessmentLimiter,
  requireCsrf,
  asyncHandler(async (req, res) => {
    const personId = req.member!.personId;
    const assessment = await getEligibleAssessmentForMember(personId, req.params.id);
    if (!assessment) return res.status(404).json({ error: 'Assessment not found.' });
    if (!assessment.access.canStart) {
      return res.status(409).json({ error: 'This exam is closed.', code: 'EXAM_CLOSED' });
    }

    if (assessment.trainingBookId) {
      try {
        const { attempt, resumed } = await startTrainingAttempt(personId, assessment.id);
        return res.status(resumed ? 200 : 201).json(attempt);
      } catch (err) {
        if (err instanceof TrainingExamError) return res.status(err.status).json({ error: err.message, code: err.code });
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          return res.status(409).json({ error: 'This exam was already started. Please try again.', code: 'RACE' });
        }
        throw err;
      }
    }

    // Section 17: resume an existing in-progress attempt instead of
    // creating a new one (which would otherwise consume another slot of a
    // limited maxAttempts, or race with the assessment's own attemptNumber
    // uniqueness for no reason).
    const inProgress = await prisma.attempt.findFirst({
      where: { personId, assessmentId: assessment.id, status: 'IN_PROGRESS' },
    });
    if (inProgress) return res.json(inProgress);

    try {
      const attempt = await createAttempt(personId, assessment.id);
      res.status(201).json(attempt);
    } catch (err) {
      if (err instanceof AssessmentSubmissionError) {
        return res.status(err.status).json({ error: err.message });
      }
      throw err;
    }
  }),
);

// GET /api/member/attempts/:id — own attempt only.
router.get('/attempts/:id', asyncHandler(async (req, res) => {
  const attempt = await prisma.attempt.findUnique({ where: { id: req.params.id } });
  // A foreign attempt is reported identically to a missing one — never
  // confirm that another member's attempt exists.
  if (!attempt || attempt.personId !== req.member!.personId) {
    return res.status(404).json({ error: 'Attempt not found.' });
  }
  res.json(attempt);
}));

// GET /api/member/attempts/:id/questions — the attempt-taking view. Same
// isCorrect-hiding rule as the Admin path (Phase 3B): never exposed while
// IN_PROGRESS, only visible on the member's own SUBMITTED attempt for review.
router.get('/attempts/:id/questions', asyncHandler(async (req, res) => {
  const attempt = await prisma.attempt.findUnique({ where: { id: req.params.id } });
  if (!attempt || attempt.personId !== req.member!.personId) {
    return res.status(404).json({ error: 'Attempt not found.' });
  }

  // A training book try: only its own set, in its own shuffled order,
  // with the answer choices shuffled too.
  const inSet = attempt.setNumber !== null;
  const found = await prisma.question.findMany({
    where: { assessmentId: attempt.assessmentId, setNumber: attempt.setNumber ?? 1 },
    orderBy: { order: 'asc' },
    include: { options: { orderBy: { order: 'asc' } } },
  });
  const position = new Map(attempt.questionOrder.map((id, i) => [id, i]));
  // A monthly Dominion Clinic exam shows only the questions it drew (in the order drawn).
  const drawnOnly = !inSet && attempt.questionOrder.length > 0;
  const questions = inSet
    ? [...found]
        .sort((a, b) => (position.get(a.id) ?? 1e9) - (position.get(b.id) ?? 1e9))
        .map((q) => ({ ...q, options: shuffleOptionsFor(attempt.id, q.id, q.options) }))
    : drawnOnly
      ? found.filter((q) => position.has(q.id)).sort((a, b) => position.get(a.id)! - position.get(b.id)!)
      : found;

  if (attempt.status === 'IN_PROGRESS') {
    return res.json({
      status: attempt.status,
      questions: questions.map((q, i) => ({
        id: q.id,
        textEn: q.textEn,
        textFr: q.textFr,
        order: inSet ? i : q.order,
        points: q.points,
        options: q.options.map((o, k) => ({ id: o.id, textEn: o.textEn, textFr: o.textFr, order: inSet ? k : o.order })),
      })),
      // Book 1 / Book 2 exams: the personal questions after the marked ones (never scored; the
      // signals and the teacher's guide stay on the server).
      personalQuestions: inSet ? (await personalQuestionsFor(attempt.assessmentId, attempt.setNumber ?? 1)).map((q) => ({
        id: q.id,
        kind: q.kind,
        textEn: q.textEn,
        textFr: q.textFr,
        bodyEn: q.bodyEn,
        bodyFr: q.bodyFr,
        required: q.required,
        options: q.options.map((o) => ({ id: o.id, textEn: o.textEn, textFr: o.textFr })),
      })) : [],
    });
  }

  // After the try (decided by the founder on 3 December 2026, also for leadership book exams): every question with the
  // member's answer, the right answer and the founder's teaching note, so they can correct themselves. A book exam's
  // questions come in the order this try showed them, with its own answer order.
  const answers = await prisma.answer.findMany({ where: { attemptId: attempt.id } });
  const answerByQuestion = new Map(answers.map((a) => [a.questionId, a]));

  res.json({
    status: attempt.status,
    questions: questions.map((q, i) => ({
      id: q.id,
      textEn: q.textEn,
      textFr: q.textFr,
      order: inSet ? i : q.order,
      points: q.points,
      noteEn: q.noteEn,
      noteFr: q.noteFr,
      options: q.options.map((o, k) => ({ id: o.id, textEn: o.textEn, textFr: o.textFr, order: inSet ? k : o.order, isCorrect: o.isCorrect })),
      selectedOptionId: answerByQuestion.get(q.id)?.selectedOptionId ?? null,
      wasCorrect: answerByQuestion.get(q.id)?.wasCorrect ?? null,
    })),
  });
}));

const submitSchema = z.object({
  answers: z
    .array(z.object({ questionId: z.string().min(1), selectedOptionId: z.string().min(1) }))
    .max(500),
  // Book 1 / Book 2 exams: the answers to the personal questions (a chosen option, or typed words).
  personal: z
    .array(z.object({ questionId: z.string().min(1), optionId: z.string().min(1).optional(), text: z.string().max(4000).optional() }))
    .max(50)
    .optional(),
});

// POST /api/member/assessments/:id/retake-request — after failing a
// leadership book's exam: ask the central admin for another try (with a
// new set of questions). One open request at a time.
router.post(
  '/assessments/:id/retake-request',
  memberAssessmentLimiter,
  requireCsrf,
  asyncHandler(async (req, res) => {
    const personId = req.member!.personId;
    const assessment = await getEligibleAssessmentForMember(personId, req.params.id);
    if (!assessment || !assessment.trainingBookId) return res.status(404).json({ error: 'Assessment not found.' });
    const state = await trainingExamState(personId, assessment.id);
    if (state.block === 'RETAKE_REQUESTED') return res.json({ training: state });
    if (state.block !== 'NEEDS_RETAKE' && state.block !== 'RETAKE_DECLINED') {
      return res.status(409).json({ error: 'A retake cannot be requested now.', code: state.block ?? 'CAN_START' });
    }
    const last = await prisma.attempt.findFirst({
      where: { personId, assessmentId: assessment.id, status: 'SUBMITTED' },
      orderBy: { attemptNumber: 'desc' },
      select: { id: true },
    });
    await prisma.examRetakeRequest.create({ data: { personId, assessmentId: assessment.id, afterAttemptId: last!.id } });
    await recordAudit({ action: 'EXAM_RETAKE_REQUESTED', targetType: 'Assessment', targetId: assessment.id, metadata: { personId } });
    res.status(201).json({ training: await trainingExamState(personId, assessment.id) });
  }),
);

// POST /api/member/attempts/:id/submit — own attempt only. The same
// server-authoritative scoring library used by the Admin path (Phase 3B)
// computes everything; client-supplied score/percentage/passed/wasCorrect
// values do not exist in this request shape at all.
router.post(
  '/attempts/:id/submit',
  memberAssessmentLimiter,
  requireCsrf,
  asyncHandler(async (req, res) => {
    const attempt = await prisma.attempt.findUnique({ where: { id: req.params.id } });
    if (!attempt || attempt.personId !== req.member!.personId) {
      return res.status(404).json({ error: 'Attempt not found.' });
    }

    const parsed = submitSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'answers must be an array of { questionId, selectedOptionId }.' });
    }

    // Book 1 / Book 2: every personal question must be answered before the exam can be finished.
    // They are not marked and never change pass or fail; they tell the central admin where the person stands.
    let personal: { questions: Awaited<ReturnType<typeof personalQuestionsFor>>; answers: ReturnType<typeof prepareAnswers> } | null = null;
    if (attempt.status === 'IN_PROGRESS' && attempt.setNumber !== null) {
      const questions = await personalQuestionsFor(attempt.assessmentId, attempt.setNumber);
      if (questions.length > 0) {
        try {
          personal = { questions, answers: prepareAnswers(questions, parsed.data.personal ?? []) };
        } catch (err) {
          if (err instanceof PersonalAnswersError) return res.status(400).json({ error: err.message, code: 'PERSONAL_REQUIRED', missing: err.missing });
          throw err;
        }
        await savePersonalAnswers(attempt, personal.answers);
      }
    }

    try {
      const result = await submitAttempt(attempt.id, parsed.data.answers);
      if (personal) await recordFaith(attempt, personal.questions, personal.answers).catch(() => null);
      // After passing a leadership book's exam with books still to pay: a prompt for the result screen.
      const payPrompt = await bookPassedPrompt(attempt.personId, attempt.assessmentId, attempt.id, Boolean((result as { passed?: boolean | null }).passed)).catch(() => null);
      // The founder walks with the student: "Book N completed" in their chat (first pass of a leadership book only).
      await sendBookPassedMessage(attempt.personId, attempt.assessmentId, attempt.id, Boolean((result as { passed?: boolean | null }).passed));
      // King's Token: what this try earned, if it was a first try at a Dominion Clinic exam.
      const earned = await prisma.tokenEntry.findFirst({ where: { attemptId: attempt.id, reason: 'CLINIC_EXAM' }, select: { amount: true } }).catch(() => null);
      const extra = { ...(payPrompt ? { payPrompt } : {}), ...(earned ? { tokensEarned: earned.amount.toNumber() } : {}) };
      res.json(Object.keys(extra).length ? { ...result, ...extra } : result);
    } catch (err) {
      if (err instanceof AssessmentSubmissionError) {
        return res.status(err.status).json({ error: err.message });
      }
      throw err;
    }
  }),
);

// GET /api/member/me/teaching-results — the member's own teaching quizzes:
// each one's score and result, newest first (their own data only).
router.get('/me/teaching-results', asyncHandler(async (req, res) => {
  const { items } = await listResults({ personId: req.member!.personId, kind: 'TEACHING', includeTestData: true }, 0, 100);
  res.json({
    items: items.map((r) => ({
      attemptId: r.attemptId,
      title: r.title,
      assemblyName: r.assemblyName,
      percentage: r.percentage,
      passed: r.passed,
      submittedAt: r.submittedAt,
    })),
  });
}));

// GET /api/member/me/training-progress — Phase 3E. Read-only, derived
// entirely from existing Attempt data (see lib/trainingProgress.ts); the
// Person is always the authenticated member's own — never accepted from a
// query/body param, exactly like every other route in this file.
router.get('/me/training-progress', asyncHandler(async (req, res) => {
  const progress = await computeTrainingProgressForPerson(req.member!.personId);
  res.json(progress);
}));

// ---------------------------------------------------------------------------
// Read-only own Community (Section 20) — no editing, minimal fields, own
// data only. Geography Retirement Step 5B removed this section's own
// GET /me/geographic-assignment route (GeographicAssignment no longer
// exists) — Community is the only organizational membership left here.
// ---------------------------------------------------------------------------

router.get('/me/community-memberships', asyncHandler(async (req, res) => {
  const personId = req.member!.personId;
  const [memberships, central, hqId, leadershipTeamId] = await Promise.all([
    prisma.communityMembership.findMany({
      where: { personId },
      include: { community: { select: { id: true, name: true, nameFr: true } } },
      orderBy: { joinedAt: 'desc' },
    }),
    isCentralAdminPerson(personId),
    getHeadquartersCommunityId(),
    getLeadershipTeamCommunityId(),
  ]);
  // The central admin's own member profile also sees every other active
  // assembly in its chats ("asCoordinator": not a member there).
  const others = central
    ? await prisma.community.findMany({
        where: { active: true, id: { notIn: memberships.map((m) => m.communityId) } },
        select: { id: true, name: true, nameFr: true, createdAt: true },
        orderBy: { name: 'asc' },
      })
    : [];
  // Groups the member was added to lately and has not opened yet: the Chats page shows them a green card.
  const justAdded = await groupsJustAddedTo(personId, memberships);
  // Generation (0 = Headquarters) so the Chats list can keep a fixed order.
  const generationOf = hqId && memberships.length + others.length > 0 ? await communityGenerations(hqId) : () => null;
  res.json({
    items: [
      ...memberships.map((m) => ({
        generation: generationOf(m.community.id),
        isLeadershipTeam: m.community.id === leadershipTeamId,
        // Phase 3M.1: communityId is additive — needed so the client can
        // address this Community's conversation. Every existing field is
        // unchanged.
        communityId: m.community.id,
        communityName: communityNameFor(m.community, wantsFrench(req)),
        status: m.status,
        joinedAt: m.joinedAt,
        ...(justAdded.has(m.community.id) ? { justAdded: true } : {}),
      })),
      ...others.map((c) => ({ communityId: c.id, communityName: communityNameFor(c, wantsFrench(req)), status: 'ACTIVE' as const, joinedAt: c.createdAt, asCoordinator: true, generation: generationOf(c.id), isLeadershipTeam: c.id === leadershipTeamId })),
    ],
  });
}));

// GET /api/member/me/follow-ups — Phase 3M.2. Only FollowUpAssignments
// where the authenticated Member is the followedPersonId — never another
// Person's. Deliberately excludes FollowUpContact entirely (no note, no
// wellbeingStatus, no internal organizational information): that record
// stays a private Leader/Admin log, never exposed to the Member. No
// pagination, matching the existing unpaginated GET /api/leader/follow-ups
// (a Person is not expected to accumulate a large number of followers).
router.get('/me/follow-ups', asyncHandler(async (req, res) => {
  const items = await prisma.followUpAssignment.findMany({
    where: { followedPersonId: req.member!.personId },
    include: { follower: { select: { id: true, name: true } } },
    orderBy: { assignedAt: 'desc' },
  });
  res.json({
    items: items.map((a) => ({
      id: a.id,
      status: a.status,
      assignedAt: a.assignedAt,
      closedAt: a.closedAt,
      follower: a.follower,
    })),
  });
}));

// ---------------------------------------------------------------------------
// Profile self-service (Phase 3F) — a Member may edit only their own
// Person.name, Person.preferredLanguage, and (this phase) their own
// descriptive location fields. Everything else (WhatsApp number,
// Person.email, MemberAccount.email, membership/geography/role/follow-up
// data) is explicitly out of scope and never touched here: the schema below
// is a closed allowlist, not a partial/loose object, so a client sending
// extra fields (whatsappNumber, email, personId, etc.) has them silently
// dropped by Zod before this handler ever sees them, and the Prisma `data`
// object below only ever assembles from these named fields — never a spread
// of the request body.
//
// locationCountry/locationCity/locationArea are member-provided descriptive
// metadata only (see the Person model's own schema comment) — they carry no
// authority and are never consulted by any authorization check. Each is
// optional; a blank/empty value clears it to null, matching the natural
// behavior of a plain text input left empty.
// ---------------------------------------------------------------------------

const locationFieldSchema = z.string().trim().max(100).optional();

const updateProfileSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  preferredLanguage: z.enum(['en', 'fr']).optional(),
  // Brother or sister, for the avatar shown when there is no photo.
  sex: z.enum(['MALE', 'FEMALE']).optional(),
  locationCountry: locationFieldSchema,
  locationCity: locationFieldSchema,
  locationArea: locationFieldSchema,
  locationRegion: locationFieldSchema,
  locationDivision: locationFieldSchema,
  locationSubdivision: locationFieldSchema,
  locationQuarter: locationFieldSchema,
  // A short line shown under the member's name on their wall.
  bio: z.string().trim().max(160).optional(),
});

// An empty string means "clear this field" (null); undefined means "leave
// it unchanged" — the field is omitted from the Prisma `data` object
// entirely in that case.
function toNullableLocationValue(value: string | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  return value === '' ? null : value;
}

router.patch('/me/profile', memberProfileUpdateLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = updateProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid profile update.' });
  }
  const {
    name,
    preferredLanguage,
    sex,
    locationCountry,
    locationCity,
    locationArea,
    locationRegion,
    locationDivision,
    locationSubdivision,
    locationQuarter,
    bio,
  } = parsed.data;

  // Identity is always the authenticated member's own Person — never
  // accepted from the request body, so a client-supplied personId (or any
  // other id-shaped field) can never redirect this update to someone else.
  const updated = await prisma.person.update({
    where: { id: req.member!.personId },
    data: {
      ...(name !== undefined ? { name } : {}),
      ...(preferredLanguage !== undefined ? { preferredLanguage } : {}),
      ...(sex !== undefined ? { sex } : {}),
      ...(locationCountry !== undefined ? { locationCountry: toNullableLocationValue(locationCountry) } : {}),
      ...(locationCity !== undefined ? { locationCity: toNullableLocationValue(locationCity) } : {}),
      ...(locationArea !== undefined ? { locationArea: toNullableLocationValue(locationArea) } : {}),
      ...(locationRegion !== undefined ? { locationRegion: toNullableLocationValue(locationRegion) } : {}),
      ...(locationDivision !== undefined ? { locationDivision: toNullableLocationValue(locationDivision) } : {}),
      ...(locationSubdivision !== undefined ? { locationSubdivision: toNullableLocationValue(locationSubdivision) } : {}),
      ...(locationQuarter !== undefined ? { locationQuarter: toNullableLocationValue(locationQuarter) } : {}),
      ...(bio !== undefined ? { bio: toNullableLocationValue(bio) } : {}),
    },
    select: {
      name: true,
      preferredLanguage: true,
      locationCountry: true,
      locationCity: true,
      locationArea: true,
      locationRegion: true,
      locationDivision: true,
      locationSubdivision: true,
      locationQuarter: true,
      bio: true,
    },
  });

  await recordAudit({
    action: 'MEMBER_PROFILE_UPDATED',
    targetType: 'Person',
    targetId: req.member!.personId,
    metadata: { changedKeys: Object.keys(parsed.data) },
  });

  res.json({
    name: updated.name,
    preferredLanguage: updated.preferredLanguage,
    locationCountry: updated.locationCountry,
    locationCity: updated.locationCity,
    locationArea: updated.locationArea,
    locationRegion: updated.locationRegion,
    locationDivision: updated.locationDivision,
    locationSubdivision: updated.locationSubdivision,
    locationQuarter: updated.locationQuarter,
    bio: updated.bio,
  });
}));

export default router;
