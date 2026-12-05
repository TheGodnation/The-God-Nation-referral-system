import { Router } from 'express';
import { requireAuth, requireRole } from '../lib/auth';
import { requireMember } from '../lib/memberAuth';
import { asyncHandler } from '../lib/asyncHandler';
import { isCentralAdminPerson } from '../lib/centralAdmin';
import { addDailyTeacher, dailyTeachersList, dayTeacherView, decideDayTeacher, nameDayTeacher, practisingCandidates, removeDailyTeacher } from '../lib/dailyTeachers';
import { searchPersonIds } from '../lib/personSearch';
import { prisma } from '../lib/prisma';
import { clearDailyImage, dailyImagesList, dailyRecordDay, dailyRecordsByMember, dailyRecordsOverview, DailyReadingError, setDailyImage } from '../lib/dailyReadings';

// The Dominion Clinic daily teaching records, for the central admin: each day (who read, who answered, scores, ratings and
// King's Tokens, and who has not read it yet) and each member's month. Read-only. The same in the admin dashboard and in the
// central admin's own profile.
function buildRouter(actorOf: (req: any) => string | null = () => null) {
  const router = Router();
  const fail = (res: any, err: unknown) => {
    if (err instanceof DailyReadingError) return res.status(err.status).json({ error: err.message, code: err.code });
    throw err;
  };
  router.get('/', asyncHandler(async (_req, res) => {
    res.json(await dailyRecordsOverview());
  }));
  router.get('/members', asyncHandler(async (_req, res) => {
    res.json(await dailyRecordsByMember());
  }));
  // The pictures each day is shared with: the ready-made one, or the central admin's own (one upload makes both sizes).
  router.get('/images', asyncHandler(async (_req, res) => {
    res.json(await dailyImagesList());
  }));
  router.put('/:id/image', asyncHandler(async (req, res) => {
    const m = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(typeof req.body?.image === 'string' ? req.body.image : '');
    if (!m) return res.status(400).json({ error: 'Choose a picture (JPEG, PNG or WebP).' });
    try {
      await setDailyImage(req.params.id, Buffer.from(m[2], 'base64'));
    } catch (err) {
      if (err instanceof DailyReadingError) return res.status(err.status).json({ error: err.message, code: err.code });
      throw err;
    }
    res.json({ ok: true });
  }));
  router.delete('/:id/image', asyncHandler(async (req, res) => {
    await clearDailyImage(req.params.id);
    res.json({ ok: true });
  }));
  // The reward teachers: the central admin's own short list (pick from his practising teachers, or add any member).
  router.get('/teachers', asyncHandler(async (_req, res) => {
    res.json({ teachers: await dailyTeachersList(), candidates: await practisingCandidates() });
  }));
  // Find any member by name, to add them as a reward teacher.
  router.get('/people', asyncHandler(async (req, res) => {
    const q = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    if (q.length < 2) return res.json({ items: [] });
    const ids = await searchPersonIds(q, { includeTestData: true, limit: 15 });
    const people = ids.length ? await prisma.person.findMany({ where: { id: { in: ids }, erasedAt: null }, select: { id: true, name: true } }) : [];
    res.json({ items: people.map((p) => ({ personId: p.id, name: p.name })).sort((a, b) => a.name.localeCompare(b.name)) });
  }));
  router.post('/teachers', asyncHandler(async (req, res) => {
    const personId = typeof req.body?.personId === 'string' ? req.body.personId : '';
    if (!personId) return res.status(400).json({ error: 'Choose a person.' });
    try {
      await addDailyTeacher(personId, actorOf(req));
    } catch (err) {
      return fail(res, err);
    }
    res.status(201).json({ teachers: await dailyTeachersList(), candidates: await practisingCandidates() });
  }));
  router.delete('/teachers/:personId', asyncHandler(async (req, res) => {
    await removeDailyTeacher(req.params.personId, actorOf(req));
    res.json({ teachers: await dailyTeachersList(), candidates: await practisingCandidates() });
  }));
  // Name a reward teacher for a day (nothing is paid by naming), then confirm "Taught" / "Did not teach".
  router.put('/:id/teacher', asyncHandler(async (req, res) => {
    const personId = typeof req.body?.personId === 'string' && req.body.personId ? req.body.personId : null;
    try {
      await nameDayTeacher(req.params.id, personId, actorOf(req));
    } catch (err) {
      return fail(res, err);
    }
    res.json(await dayTeacherView(req.params.id));
  }));
  router.post('/:id/teacher-decision', asyncHandler(async (req, res) => {
    const decision = req.body?.decision;
    if (decision !== 'TAUGHT' && decision !== 'NOT_TAUGHT') return res.status(400).json({ error: 'Choose Taught or Did not teach.' });
    try {
      await decideDayTeacher(req.params.id, decision, actorOf(req));
    } catch (err) {
      return fail(res, err);
    }
    res.json(await dayTeacherView(req.params.id));
  }));
  router.get('/:id', asyncHandler(async (req, res) => {
    const day = await dailyRecordDay(req.params.id);
    if (!day) return res.status(404).json({ error: 'Day not found.' });
    res.json({ ...day, teacher: await dayTeacherView(req.params.id) });
  }));
  return router;
}

export const adminDailyRecordsRoutes = (() => {
  const router = Router();
  router.use(requireAuth, requireRole('ADMIN'));
  router.use(buildRouter((req) => req.user?.id ?? null));
  return router;
})();

export const memberCentralDailyRecordsRoutes = (() => {
  const router = Router();
  router.use(requireMember);
  router.use(asyncHandler(async (req, res, next) => {
    if (!(await isCentralAdminPerson(req.member!.personId))) return res.status(403).json({ error: 'Forbidden.' });
    next();
  }));
  router.use(buildRouter());
  return router;
})();
