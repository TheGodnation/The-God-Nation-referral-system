import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireRole } from '../lib/auth';
import { requireMember } from '../lib/memberAuth';
import { requireCsrf } from '../lib/csrf';
import { isCentralAdminPerson } from '../lib/centralAdmin';
import { leadershipMutationLimiter } from '../lib/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { recordAudit } from '../lib/audit';
import { LEVELS, RotaError, addTeacher, adminOverview, loadPlan, matchTeachers, ratingDetail, saveTopic, searchGroups, searchMembers, teacherView, topicPreview, updateSettings, updateTeacher } from '../lib/teachingRota';
import { finishState, finishTeaching, rate } from '../lib/teachingCards';
import { sendAssignmentsNow, sendHowToNow } from '../lib/teachingReminders';
import { addRecordingPart, approvePart, approveTranscript, authorizeRecordingUpload, deletePart, deleteRecording, recordingsFor, retryPart, retryTranscript, savePartText, saveRecording, saveTranscript, RECORDING_MIMES } from '../lib/teachingRecordings';
import { isFrench } from '../lib/privateNotice';

// The weekly teaching rota. Two doors for the central admin (the admin dashboard and the National Coordinator's member
// profile, one set of rules), and one for a teacher, who only ever gets their own assignment.

type Actor = { id: string; email: string };
const onError = (err: unknown, _req: Request, res: any, next: any) => {
  if (err instanceof RotaError) return res.status(err.status).json({ error: err.message, code: err.code });
  next(err);
};

const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const settingsSchema = z.object({ enabled: z.boolean().optional(), frenchChecked: z.boolean().optional(), startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), ratersCommunityId: z.string().min(1).nullable().optional(), endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional() });
const newTeacherSchema = z.object({ name: z.string().trim().min(1).max(200), personId: z.string().min(1).nullable().optional(), dayOfWeek: z.number().int().min(1).max(7), startTime: timeSchema });
const patchTeacherSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  personId: z.string().min(1).nullable().optional(),
  dayOfWeek: z.number().int().min(1).max(7).optional(),
  startTime: timeSchema.optional(),
  active: z.boolean().optional(),
});

function buildAdminRouter(resolveActor: (req: Request) => Promise<Actor | null>) {
  const router = Router();
  const actorOr403 = async (req: Request, res: any) => {
    const a = await resolveActor(req);
    if (!a) res.status(403).json({ error: 'Forbidden.' });
    return a;
  };

  router.get('/overview', asyncHandler(async (_req, res) => {
    res.json(await adminOverview());
  }));

  router.get('/topics/:number', asyncHandler(async (req, res) => {
    const n = Number(req.params.number);
    if (!Number.isInteger(n)) return res.status(400).json({ error: 'Bad topic number.' });
    res.json(await topicPreview(n));
  }));

  router.put('/topics/:number', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const n = Number(req.params.number);
    if (!Number.isInteger(n)) return res.status(400).json({ error: 'Bad topic number.' });
    const actor = await actorOr403(req, res);
    if (!actor) return;
    const saved = await saveTopic(n, req.body);
    await recordAudit({ actorId: actor.id, actorEmail: actor.email, action: 'TEACHING_TOPIC_SAVED', targetType: 'TeachingTopic', targetId: String(n), metadata: { number: n, french: Boolean(saved.fr) } });
    res.json({ topic: saved, overview: await adminOverview() });
  }));

  router.post('/topics', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const actor = await actorOr403(req, res);
    if (!actor) return;
    const saved = await saveTopic(null, req.body);
    await recordAudit({ actorId: actor.id, actorEmail: actor.email, action: 'TEACHING_TOPIC_ADDED', targetType: 'TeachingTopic', targetId: String(saved.number), metadata: { number: saved.number } });
    res.status(201).json({ topic: saved, overview: await adminOverview() });
  }));

  router.get('/members', asyncHandler(async (req, res) => {
    res.json(await searchMembers(String(req.query.search ?? '')));
  }));

  router.get('/groups', asyncHandler(async (req, res) => {
    res.json({ items: await searchGroups(String(req.query.search ?? '')) });
  }));

  router.get('/ratings/:teacherId', asyncHandler(async (req, res) => {
    res.json(await ratingDetail(String(req.params.teacherId)));
  }));

  router.post('/send-assignments', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const actor = await actorOr403(req, res);
    if (!actor) return;
    const result = await sendAssignmentsNow();
    await recordAudit({ actorId: actor.id, actorEmail: actor.email, action: 'TEACHING_ASSIGNMENTS_SENT', targetType: 'TeachingSettings', targetId: 'main', metadata: { sent: result.sent, alreadySent: result.alreadySent } });
    res.json({ ...result, overview: await adminOverview() });
  }));

  router.post('/send-howto', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const actor = await actorOr403(req, res);
    if (!actor) return;
    const again = req.body?.again === true;
    const result = await sendHowToNow(again);
    await recordAudit({ actorId: actor.id, actorEmail: actor.email, action: 'TEACHING_HOWTO_SENT', targetType: 'TeachingSettings', targetId: 'main', metadata: { sent: result.sent, alreadySent: result.alreadySent, again } });
    res.json(result);
  }));

  router.post('/plan', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const actor = await actorOr403(req, res);
    if (!actor) return;
    const summary = await loadPlan(req.body);
    await recordAudit({ actorId: actor.id, actorEmail: actor.email, action: 'TEACHING_PLAN_LOADED', targetType: 'TeachingSettings', targetId: 'main', metadata: summary });
    res.json({ summary, overview: await adminOverview() });
  }));

  router.post('/match', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const actor = await actorOr403(req, res);
    if (!actor) return;
    const result = await matchTeachers();
    await recordAudit({ actorId: actor.id, actorEmail: actor.email, action: 'TEACHING_NAMES_MATCHED', targetType: 'TeachingSettings', targetId: 'main', metadata: { matched: result.matched, ambiguous: result.ambiguous.length, notFound: result.notFound.length } });
    res.json({ result, overview: await adminOverview() });
  }));

  router.put('/settings', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const parsed = settingsSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Check the settings and try again.' });
    const actor = await actorOr403(req, res);
    if (!actor) return;
    const overview = await updateSettings(parsed.data);
    await recordAudit({ actorId: actor.id, actorEmail: actor.email, action: 'TEACHING_SETTINGS_UPDATED', targetType: 'TeachingSettings', targetId: 'main', metadata: parsed.data });
    res.json(overview);
  }));

  router.post('/teachers', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const parsed = newTeacherSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Enter a name, a day and a time.' });
    const actor = await actorOr403(req, res);
    if (!actor) return;
    const t = await addTeacher(parsed.data);
    await recordAudit({ actorId: actor.id, actorEmail: actor.email, action: 'TEACHING_TEACHER_ADDED', targetType: 'TeachingTeacher', targetId: t.id, metadata: { dayOfWeek: t.dayOfWeek, startMinute: t.startMinute } });
    res.status(201).json(await adminOverview());
  }));

  // "See their page": exactly what this teacher sees on their My teaching page (the central admin checking it).
  router.get('/teachers/:id/page', asyncHandler(async (req, res) => {
    const teacher = await prisma.teachingTeacher.findUnique({ where: { id: String(req.params.id) }, select: { personId: true } });
    if (!teacher) return res.status(404).json({ error: 'Teacher not found.' });
    if (!teacher.personId) return res.status(409).json({ error: 'This name is not matched to a member yet, so there is no page to show.' });
    res.json(await teacherView(teacher.personId));
  }));

  router.patch('/teachers/:id', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const parsed = patchTeacherSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Check the details and try again.' });
    const actor = await actorOr403(req, res);
    if (!actor) return;
    const t = await updateTeacher(String(req.params.id), parsed.data);
    await recordAudit({ actorId: actor.id, actorEmail: actor.email, action: 'TEACHING_TEACHER_UPDATED', targetType: 'TeachingTeacher', targetId: t.id, metadata: parsed.data });
    res.json(await adminOverview());
  }));

  router.use(onError);
  return router;
}

// Admin dashboard (admin sign-in).
export const adminTeachingRotaRoutes = (() => {
  const router = Router();
  router.use(requireAuth, requireRole('ADMIN'));
  router.use(buildAdminRouter(async (req) => (req.user ? { id: req.user.id, email: req.user.email } : null)));
  return router;
})();

// The National Coordinator's own member profile (member sign-in).
export const memberCentralTeachingRotaRoutes = (() => {
  const router = Router();
  router.use(requireMember);
  router.use(
    asyncHandler(async (req, res, next) => {
      if (!(await isCentralAdminPerson(req.member!.personId))) return res.status(403).json({ error: 'Forbidden.' });
      next();
    }),
  );
  router.use(
    buildAdminRouter(async (req) => {
      const user = await prisma.user.findUnique({ where: { personId: req.member!.personId }, select: { id: true, email: true, role: true, active: true } });
      return user && user.role === 'ADMIN' && user.active ? { id: user.id, email: user.email } : null;
    }),
  );
  return router;
})();

// A teacher: only their own assignment, never anyone else's.
export const memberTeachingRotaRoutes = (() => {
  const router = Router();
  router.use(requireMember);
  router.get('/me', asyncHandler(async (req, res) => {
    res.json(await teacherView(req.member!.personId));
  }));
  // The teaching group's chat: "I have finished my teaching" (for the teacher), and rating the card (for the members).
  router.get('/finish-state', asyncHandler(async (req, res) => {
    const communityId = z.string().min(1).safeParse(req.query.communityId);
    if (!communityId.success) return res.status(400).json({ error: 'communityId is required.' });
    const person = await prisma.person.findUnique({ where: { id: req.member!.personId }, select: { preferredLanguage: true } });
    res.json(await finishState(req.member!.personId, communityId.data, isFrench(person?.preferredLanguage) ? 'fr' : 'en'));
  }));
  router.post('/finish', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    res.json(await finishTeaching(req.member!.personId));
  }));
  router.post('/rate', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const parsed = z.object({ messageId: z.string().min(1), level: z.enum(LEVELS).nullable() }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Choose how it was.' });
    res.json(await rate(req.member!.personId, parsed.data));
  }));

  // The teacher's own teaching recorded ahead of time: record, check the text in their own language, approve; it is posted by itself.
  const week = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
  router.get('/recordings', asyncHandler(async (req, res) => {
    res.json(await recordingsFor(req.member!.personId));
  }));
  router.post('/recordings/authorize', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const parsed = z.object({ weekStart: week, mimeType: z.enum(RECORDING_MIMES), byteSize: z.number().int().positive() }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'That recording cannot be used.' });
    res.json(await authorizeRecordingUpload(req.member!.personId, parsed.data));
  }));
  router.post('/recordings', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const parsed = z.object({ weekStart: week, storageKey: z.string().min(1).max(300), mimeType: z.enum(RECORDING_MIMES), byteSize: z.number().int().positive() }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'That recording cannot be used.' });
    res.status(201).json(await saveRecording(req.member!.personId, parsed.data));
  }));
  // The next part of the teaching (kept in order, with its own text to check and approve).
  router.post('/recordings/parts', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const parsed = z.object({ weekStart: week, storageKey: z.string().min(1).max(300), mimeType: z.enum(RECORDING_MIMES), byteSize: z.number().int().positive() }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'That recording cannot be used.' });
    res.status(201).json(await addRecordingPart(req.member!.personId, parsed.data));
  }));
  router.put('/recordings/:weekStart/transcript', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const parsed = z.object({ text: z.string().max(60000) }).safeParse(req.body);
    if (!parsed.success || !week.safeParse(req.params.weekStart).success) return res.status(400).json({ error: 'Check the text and try again.' });
    res.json(await saveTranscript(req.member!.personId, req.params.weekStart, parsed.data.text));
  }));
  router.post('/recordings/:weekStart/approve', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    if (!week.safeParse(req.params.weekStart).success) return res.status(400).json({ error: 'Check the week.' });
    res.json(await approveTranscript(req.member!.personId, req.params.weekStart));
  }));
  router.post('/recordings/:weekStart/retry', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    if (!week.safeParse(req.params.weekStart).success) return res.status(400).json({ error: 'Check the week.' });
    res.json(await retryTranscript(req.member!.personId, req.params.weekStart));
  }));
  // Each part after the first has its own text: correct it, approve it, try writing it again, or remove the part.
  const partId = z.string().uuid();
  router.put('/recordings/:weekStart/parts/:partId/transcript', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const parsed = z.object({ text: z.string().max(60000) }).safeParse(req.body);
    if (!parsed.success || !week.safeParse(req.params.weekStart).success || !partId.safeParse(req.params.partId).success) return res.status(400).json({ error: 'Check the text and try again.' });
    res.json(await savePartText(req.member!.personId, req.params.weekStart, req.params.partId, parsed.data.text));
  }));
  router.post('/recordings/:weekStart/parts/:partId/approve', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    if (!week.safeParse(req.params.weekStart).success || !partId.safeParse(req.params.partId).success) return res.status(400).json({ error: 'Check the part.' });
    res.json(await approvePart(req.member!.personId, req.params.weekStart, req.params.partId));
  }));
  router.post('/recordings/:weekStart/parts/:partId/retry', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    if (!week.safeParse(req.params.weekStart).success || !partId.safeParse(req.params.partId).success) return res.status(400).json({ error: 'Check the part.' });
    res.json(await retryPart(req.member!.personId, req.params.weekStart, req.params.partId));
  }));
  router.delete('/recordings/:weekStart/parts/:partId', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    if (!week.safeParse(req.params.weekStart).success || !partId.safeParse(req.params.partId).success) return res.status(400).json({ error: 'Check the part.' });
    res.json(await deletePart(req.member!.personId, req.params.weekStart, req.params.partId));
  }));
  router.delete('/recordings/:weekStart', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    if (!week.safeParse(req.params.weekStart).success) return res.status(400).json({ error: 'Check the week.' });
    res.json(await deleteRecording(req.member!.personId, req.params.weekStart));
  }));
  router.use(onError);
  return router;
})();
