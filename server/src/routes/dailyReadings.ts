import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireMember } from '../lib/memberAuth';
import { requireCsrf } from '../lib/csrf';
import { asyncHandler } from '../lib/asyncHandler';
import { appLanguage } from '../lib/appLanguage';
import { answerReading, DailyReadingError, postTodayByTeacher, readingForMember, readingsForMember, todayState } from '../lib/dailyReadings';

// The Dominion Clinic daily teaching for members: the days posted so far, one day (teaching + questions; answers after
// answering), the one try at its questions, and the teacher's "Teaching finished: post today's reading".
const router = Router();
router.use(requireMember);

async function langOf(req: Parameters<typeof appLanguage>[0], personId: string): Promise<'en' | 'fr'> {
  const person = await prisma.person.findUnique({ where: { id: personId }, select: { preferredLanguage: true } });
  return appLanguage(req, person?.preferredLanguage) === 'fr' ? 'fr' : 'en';
}

function fail(res: any, err: unknown) {
  if (err instanceof DailyReadingError) return res.status(err.status).json({ error: err.message, code: err.code });
  throw err;
}

router.get('/', asyncHandler(async (req, res) => {
  const personId = req.member!.personId;
  res.json({ items: await readingsForMember(personId, await langOf(req, personId)) });
}));

router.get('/today', asyncHandler(async (req, res) => {
  res.json(await todayState(req.member!.personId));
}));

router.post('/today/post', requireCsrf, asyncHandler(async (req, res) => {
  try {
    res.json(await postTodayByTeacher(req.member!.personId));
  } catch (err) {
    fail(res, err);
  }
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const personId = req.member!.personId;
  try {
    res.json(await readingForMember(personId, req.params.id, await langOf(req, personId)));
  } catch (err) {
    fail(res, err);
  }
}));

// original: the picks were made on the shared page, in the book's own order (see checkPublicReading), not in this member's shuffled order.
const answerSchema = z.object({ choices: z.array(z.enum(['A', 'B', 'C'])).length(5), original: z.boolean().optional() });
router.post('/:id/answers', requireCsrf, asyncHandler(async (req, res) => {
  const parsed = answerSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Please answer all five questions.', code: 'INCOMPLETE' });
  const personId = req.member!.personId;
  try {
    res.json(await answerReading(personId, req.params.id, parsed.data.choices, await langOf(req, personId), new Date(), parsed.data.original ? 'original' : 'shown'));
  } catch (err) {
    fail(res, err);
  }
}));

export default router;
