import { Router, type Request } from 'express';
import { z } from 'zod';
import { requireMember } from '../lib/memberAuth';
import { requireCsrf } from '../lib/csrf';
import { leadershipMutationLimiter } from '../lib/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { recordAudit } from '../lib/audit';
import { prisma } from '../lib/prisma';
import { ScheduleError } from '../lib/scheduledTeachings';
import { addPart, appendPartClip, createSeries, deletePartClip, deleteSeries, finishSeries, getSeries, listSeries, removePart, scheduleSeries, sendNextNow, setPartClip, setPartWait, updateSeries } from '../lib/teachingSeries';

// A teaching in parts (profile → Teaching series): record the parts ahead (English and French), choose automatic or manual sending
// and the groups, then it goes out part by part. See lib/teachingSeries.ts.

const onError = (err: unknown, _req: Request, res: any, next: any) => {
  if (err instanceof ScheduleError) return res.status(err.status).json({ error: err.message, code: err.code });
  next(err);
};

const clipSchema = z.object({ language: z.enum(['en', 'fr']), storageKey: z.string().min(1).max(300), mimeType: z.string().min(1).max(100), byteSize: z.number().int().positive() });
const settingsSchema = z.object({
  title: z.string().max(200).optional(),
  mode: z.enum(['AUTOMATIC', 'MANUAL']).optional(),
  startsAt: z.string().datetime().nullable().optional(),
  gapMinutes: z.number().int().optional(),
  allGroups: z.boolean().optional(),
  communityIds: z.array(z.string().min(1)).max(500).optional(),
});

export const memberTeachingSeriesRoutes = (() => {
  const router = Router();
  router.use(requireMember);
  const me = (req: Request) => req.member!.personId;
  const audit = async (req: Request, action: string, targetId: string) => {
    const user = await prisma.user.findUnique({ where: { personId: me(req) }, select: { id: true, email: true } });
    if (user) await recordAudit({ actorId: user.id, actorEmail: user.email, action, targetType: 'TeachingSeries', targetId });
  };
  const toInput = (d: z.infer<typeof settingsSchema>) => ({ ...d, startsAt: d.startsAt === undefined ? undefined : d.startsAt === null ? null : new Date(d.startsAt) });

  router.get('/', asyncHandler(async (req, res) => {
    res.json({ items: await listSeries(me(req)) });
  }));
  // The groups the author may send to (for "choose groups").
  router.get('/groups', asyncHandler(async (req, res) => {
    const { targetGroups } = await import('../lib/teachingSeries');
    const ids = await targetGroups({ authorPersonId: me(req), allGroups: true, communityIds: [] });
    const rows = await prisma.community.findMany({ where: { id: { in: ids } }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
    res.json({ items: rows });
  }));
  router.post('/', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const p = settingsSchema.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: 'Check the settings.' });
    const made = await createSeries(me(req), toInput(p.data));
    await audit(req, 'TEACHING_SERIES_CREATED', made.id);
    res.status(201).json(made);
  }));
  router.get('/:id', asyncHandler(async (req, res) => {
    res.json(await getSeries(me(req), req.params.id));
  }));
  router.patch('/:id', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const p = settingsSchema.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: 'Check the settings.' });
    res.json(await updateSeries(me(req), req.params.id, toInput(p.data)));
  }));
  router.post('/:id/parts', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const p = z.object({ clips: z.array(clipSchema).max(2) }).safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: 'Check the recordings.' });
    res.status(201).json(await addPart(me(req), req.params.id, p.data.clips));
  }));
  router.put('/:id/parts/:partId/clip', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const p = clipSchema.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: 'Check the recording.' });
    res.json(await setPartClip(me(req), req.params.id, req.params.partId, p.data));
  }));
  router.post('/:id/parts/:partId/append', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const p = clipSchema.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: 'Check the recording.' });
    res.json(await appendPartClip(me(req), req.params.id, req.params.partId, p.data));
  }));
  router.delete('/:id/parts/:partId/clip/:language', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const lang = z.enum(['en', 'fr']).safeParse(req.params.language);
    if (!lang.success) return res.status(400).json({ error: 'Check the language.' });
    res.json(await deletePartClip(me(req), req.params.id, req.params.partId, lang.data));
  }));
  router.patch('/:id/parts/:partId', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const p = z.object({ waitForBoth: z.boolean() }).safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: 'Check the settings.' });
    res.json(await setPartWait(me(req), req.params.id, req.params.partId, p.data.waitForBoth));
  }));
  router.delete('/:id/parts/:partId', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    res.json(await removePart(me(req), req.params.id, req.params.partId));
  }));
  router.post('/:id/schedule', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const made = await scheduleSeries(me(req), req.params.id);
    await audit(req, 'TEACHING_SERIES_SCHEDULED', req.params.id);
    res.json(made);
  }));
  router.post('/:id/send-next', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const made = await sendNextNow(me(req), req.params.id);
    await audit(req, 'TEACHING_SERIES_PART_SENT', req.params.id);
    res.json(made);
  }));
  router.post('/:id/finish', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const made = await finishSeries(me(req), req.params.id);
    await audit(req, 'TEACHING_SERIES_FINISHED', req.params.id);
    res.json(made);
  }));
  router.delete('/:id', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    await deleteSeries(me(req), req.params.id);
    await audit(req, 'TEACHING_SERIES_DELETED', req.params.id);
    res.json({ ok: true });
  }));
  router.use(onError);
  return router;
})();
