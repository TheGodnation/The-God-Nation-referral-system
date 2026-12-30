import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireMember } from '../lib/memberAuth';
import { requireCsrf } from '../lib/csrf';
import { asyncHandler } from '../lib/asyncHandler';
import { isCentralAdminPerson } from '../lib/centralAdmin';
import { leadershipMutationLimiter, socialMutationLimiter } from '../lib/rateLimit';
import { recordAudit } from '../lib/audit';
import { createDownloadUrl, isStorageConfigured } from '../lib/storage';
import { hasConversationAccess } from '../lib/communityConversation';
import { fold } from '../lib/personSearch';
import { addBook, createPlan, getRoster, guideFor, listBooks, nextNumber, planGroup, previewPlan, runningPlan, saveRoster, syncPlan } from '../lib/teachingPlan';
import { ScriptureError, answerQuiz, changeTurn, createProgram, dropVoice, giveVoice, groupsForScripture, listTurns, myTurn, previewProgram, quizFor, removeTurn, stopProgram, voiceKeyOf, readWords, saveWords } from '../lib/scriptureTurns';

// The daily scripture teaching (lib/scriptureTurns.ts). Two doors: the National Coordinator's program (/api/member/scripture-program), and the
// members' side (/api/scripture-turns): one's own next teaching, its recording, and the three questions of a teaching.

const onError = (err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (err instanceof ScriptureError) return res.status(err.status).json({ error: err.message, code: err.code });
  next(err);
};
const who = (req: Request) => req.member!.personId;

export const scriptureProgramRoutes = (() => {
  const router = Router();
  router.use(requireMember);
  router.use(asyncHandler(async (req, res, next) => {
    if (!(await isCentralAdminPerson(who(req)))) return res.status(403).json({ error: 'Forbidden.' });
    next();
  }));
  const audit = async (req: Request, action: string, targetId: string, metadata?: Record<string, unknown>) => {
    const user = await prisma.user.findUnique({ where: { personId: who(req) }, select: { id: true, email: true } });
    if (user) await recordAudit({ actorId: user.id, actorEmail: user.email, action, targetType: 'ScriptureProgram', targetId, metadata });
  };
  const programSchema = z.object({
    communityId: z.string().min(1).max(64),
    text: z.string().min(1).max(100_000),
    settings: z.object({ startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), days: z.number().int().min(0).max(366), perDay: z.array(z.number().int().min(0).max(10)).length(7), times: z.array(z.number().int().min(0).max(1439)).min(1).max(10) }),
    choices: z.record(z.string(), z.string().nullable()).optional(),
  });
  const read = (req: Request) => {
    const p = programSchema.safeParse(req.body);
    if (!p.success) throw new ScriptureError('Paste your list, and choose the days and the times.', 400);
    return p.data;
  };

  router.get('/', asyncHandler(async (_req, res) => {
    res.json({ groups: await groupsForScripture(), turns: await listTurns() });
  }));

  // The teaching plan: the saved list of teachers, the books of guides, and the plan that shares them out.
  const planState = async () => {
    const group = await planGroup();
    const [roster, books, running] = await Promise.all([getRoster(group.id), listBooks(), runningPlan(group.id)]);
    return {
      group,
      roster,
      books: await Promise.all(books.map(async (b) => ({ ...b, next: await nextNumber(group.id, b.id) }))),
      running: running ? { programId: running.id, coming: running.turns.filter((t) => t.status !== 'POSTED' && t.startsAt.getTime() > Date.now()).length, waiting: roster.filter((r) => !running.turns.some((t) => t.personId === r.personId)).map((r) => r.name) } : null,
    };
  };
  const planSchema = z.object({
    bookId: z.string().min(1).max(64),
    firstNumber: z.number().int().min(1).max(10000),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    months: z.number().int().min(1).max(6),
    perDay: z.array(z.number().int().min(0).max(10)).length(7),
    times: z.array(z.number().int().min(0).max(1439)).min(1).max(10),
    everyDays: z.number().int().min(0).max(60),
  });
  const readPlan = (req: Request) => {
    const p = planSchema.safeParse(req.body);
    if (!p.success) throw new ScriptureError('Choose the book, the days, the times and the first day.', 400);
    return p.data;
  };
  router.get('/plan', asyncHandler(async (_req, res) => {
    res.json(await planState());
  }));
  router.put('/plan/roster', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const p = z.object({ teachers: z.array(z.object({ personId: z.string().min(1).max(64).nullable().optional(), name: z.string().max(120).optional() })).max(500) }).safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: 'Invalid list.' });
    const group = await planGroup();
    await saveRoster(group.id, p.data.teachers);
    await audit(req, 'TEACHER_LIST_SAVED', group.id, { teachers: p.data.teachers.length });
    res.json(await planState());
  }));
  router.post('/plan/books', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const p = z.object({ title: z.string().min(1).max(120), text: z.string().min(1).max(600_000) }).safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: 'Give the book a name and paste the teachings.' });
    const made = await addBook(p.data.title, p.data.text);
    await audit(req, 'TEACHING_BOOK_ADDED', made.id, { teachings: made.teachings });
    res.status(201).json({ ...made, ...(await planState()) });
  }));
  router.post('/plan/preview', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    res.json(await previewPlan(readPlan(req)));
  }));
  router.post('/plan', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const made = await createPlan(readPlan(req), who(req));
    await audit(req, 'TEACHING_PLAN_SENT', made.programId, { teachings: made.teachings, people: made.people });
    res.status(201).json({ ...made, turns: await listTurns(), ...(await planState()) });
  }));
  router.post('/plan/sync', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const group = await planGroup();
    const result = await syncPlan(group.id, who(req));
    await audit(req, 'TEACHING_PLAN_UPDATED', group.id, { added: result.added.length, removed: result.removed });
    res.json({ ...result, turns: await listTurns(), ...(await planState()) });
  }));
  router.get('/members', asyncHandler(async (req, res) => {
    const communityId = String(req.query.communityId ?? '');
    const words = fold(String(req.query.search ?? '')).split(/\s+/).filter(Boolean);
    if (words.length === 0) return res.json({ items: [] });
    const rows = await prisma.communityMembership.findMany({ where: { communityId, status: 'ACTIVE', person: { erasedAt: null } }, select: { person: { select: { id: true, name: true } } } });
    res.json({ items: rows.map((r) => r.person).filter((p) => words.every((w) => fold(p.name).includes(w))).slice(0, 12) });
  }));
  router.post('/preview', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    res.json(await previewProgram(read(req)));
  }));
  router.post('/', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const made = await createProgram(read(req), who(req));
    await audit(req, 'SCRIPTURE_PROGRAM_SENT', made.programId, { teachings: made.teachings, people: made.people });
    res.status(201).json({ ...made, turns: await listTurns() });
  }));
  router.delete('/programs/:id', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const removed = await stopProgram(req.params.id);
    await audit(req, 'SCRIPTURE_PROGRAM_STOPPED', req.params.id, { removed });
    res.json({ removed, turns: await listTurns() });
  }));
  const changeSchema = z.object({ personId: z.string().min(1).optional(), startsAt: z.string().datetime().optional(), scripture: z.string().max(200).optional(), guidance: z.string().max(1000).nullable().optional(), held: z.boolean().optional() });
  router.patch('/turns/:id', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const p = changeSchema.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: 'Invalid change.' });
    await changeTurn(req.params.id, p.data, who(req));
    res.json({ turns: await listTurns() });
  }));
  router.delete('/turns/:id', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    await removeTurn(req.params.id);
    res.json({ turns: await listTurns() });
  }));
  router.use(onError);
  return router;
})();

export const scriptureTurnRoutes = (() => {
  const router = Router();
  router.use(requireMember);

  router.get('/mine', asyncHandler(async (req, res) => {
    const communityId = String(req.query.communityId ?? '');
    if (!communityId || !(await hasConversationAccess(who(req), communityId))) return res.json({ turn: null });
    res.json({ turn: await myTurn(who(req), communityId) });
  }));
  const voiceSchema = z.object({ storageKey: z.string().min(1).max(300), mimeType: z.string().min(1).max(100), byteSize: z.number().int().positive(), durationMs: z.number().int().nonnegative() });
  router.post('/:id/voice', socialMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const p = voiceSchema.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: 'Invalid recording.' });
    if (!isStorageConfigured()) return res.status(503).json({ error: 'Recordings are not available right now.' });
    res.status(201).json(await giveVoice(req.params.id, who(req), p.data));
  }));
  router.delete('/:id/voice', socialMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    await dropVoice(req.params.id, who(req));
    res.json({ ok: true });
  }));
  router.get('/:id/voice-url', asyncHandler(async (req, res) => {
    const storageKey = await voiceKeyOf(req.params.id, who(req));
    if (!isStorageConfigured()) return res.status(503).json({ error: 'Recordings are not available right now.' });
    res.json(await createDownloadUrl({ storageKey }));
  }));
  router.get('/:id/words', asyncHandler(async (req, res) => {
    res.json(await readWords(req.params.id, req.member!.personId));
  }));
  router.put('/:id/words', socialMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    await saveWords(req.params.id, req.member!.personId, z.object({ words: z.string().max(60_000) }).parse(req.body).words);
    res.json({ ok: true });
  }));
  router.get('/:id/guide', asyncHandler(async (req, res) => {
    const asked = String(req.query.lang ?? '');
    const want = asked.startsWith('fr') ? 'fr' : asked.startsWith('en') ? 'en' : 'auto';
    res.json(await guideFor(req.params.id, who(req), want, String(req.query.ui ?? req.headers['accept-language'] ?? '').startsWith('fr')));
  }));
  router.get('/:id/quiz', asyncHandler(async (req, res) => {
    res.json(await quizFor(req.params.id, who(req)));
  }));
  router.post('/:id/quiz', socialMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const p = z.object({ choices: z.array(z.number().int().min(0).max(9)).max(10) }).safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: 'Please answer all the questions.' });
    res.json(await answerQuiz(req.params.id, who(req), p.data.choices));
  }));
  router.use(onError);
  return router;
})();
