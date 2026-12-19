import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireRole } from '../lib/auth';
import { requireMember } from '../lib/memberAuth';
import { requireCsrf } from '../lib/csrf';
import { recordAudit } from '../lib/audit';
import { communityMutationLimiter } from '../lib/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { pushToPerson, pushToUser } from '../lib/push';
import { ALERT_BODY_MAX, ALERT_TITLE_MAX, DEFAULT_ALERT_URL, bilingual, countAudience, sendAlertNow, type AlertAudience } from '../lib/adminAlerts';

// "Send an alert": the National Coordinator (the central admin) writes a phone alert, sees how many people it will reach,
// tests it on their own phone, and sends it now or later. Nobody else can.
interface Actor { id: string; email: string; personId: string | null }
const actorOf = (res: any): Actor => res.locals.alertActor;

function audit(res: any, action: string, targetId: string, metadata?: Record<string, unknown>) {
  const a = actorOf(res);
  return recordAudit({ actorId: a.id, actorEmail: a.email, action, targetType: 'AdminAlert', targetId, metadata });
}

function buildAlertsRouter(): Router {
  const router = Router();
  const audienceSchema = z.object({
    audience: z.enum(['EVERYONE', 'LEADERS', 'GROUP', 'STUDENTS']),
    communityId: z.string().min(1).optional(),
  });

  const textSchema = z.object({
    title: z.string().trim().min(1).max(ALERT_TITLE_MAX),
    body: z.string().trim().min(1).max(ALERT_BODY_MAX),
    // Only a page inside the app.
    url: z.string().trim().regex(/^\/[^\s]*$/).max(300).optional().or(z.literal('')),
  });

  const previewSchema = audienceSchema.merge(textSchema.partial());

  async function audienceOrError(audience: AlertAudience, communityId: string | undefined) {
    if (audience !== 'GROUP') return { communityId: null as string | null, groupName: null as string | null };
    if (!communityId) return { error: 'Choose the group.' as const };
    const c = await prisma.community.findUnique({ where: { id: communityId }, select: { id: true, name: true } });
    if (!c) return { error: 'That group was not found.' as const };
    return { communityId: c.id, groupName: c.name };
  }

  // POST /api/admin/alerts/preview — how many people it is for / will reach, and the other language of the text.
  // GET /api/admin/alerts/groups — the groups an alert can be sent to.
  router.get('/groups', asyncHandler(async (_req, res) => {
    const rows = await prisma.community.findMany({ where: { active: true }, select: { id: true, name: true, kind: true }, orderBy: { name: 'asc' }, take: 500 });
    res.json({ items: rows });
  }));

  router.post('/preview', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const parsed = previewSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Check the alert and try again.' });
    const who = await audienceOrError(parsed.data.audience, parsed.data.communityId);
    if ('error' in who) return res.status(400).json({ error: who.error });
    const count = await countAudience(parsed.data.audience, who.communityId);
    const title = parsed.data.title ? await bilingual(parsed.data.title) : null;
    const body = parsed.data.body ? await bilingual(parsed.data.body) : null;
    res.json({
      people: count.people,
      reachable: count.reachable,
      groupName: who.groupName,
      titleEn: title?.en ?? null,
      titleFr: title?.fr ?? null,
      bodyEn: body?.en ?? null,
      bodyFr: body?.fr ?? null,
      translated: Boolean((title?.translated ?? true) && (body?.translated ?? true)),
    });
  }));

  // POST /api/admin/alerts/test — the alert goes to the coordinator's own phones only.
  router.post('/test', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const parsed = textSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Write a title and a message first.' });
    const payload = { title: `🔔 ${parsed.data.title}`, body: parsed.data.body, url: parsed.data.url || DEFAULT_ALERT_URL, tag: 'alert-test' };
    const mine = await pushToUser(actorOf(res).id, payload);
    const myPersonId = actorOf(res).personId;
    const person = myPersonId ? await pushToPerson(myPersonId, payload) : { devices: 0, sent: 0 };
    res.json({ devices: mine.devices + person.devices, sent: mine.sent + person.sent });
  }));

  const createSchema = audienceSchema.merge(textSchema).extend({
    titleFr: z.string().trim().min(1).max(ALERT_TITLE_MAX + 40).optional(),
    bodyFr: z.string().trim().min(1).max(ALERT_BODY_MAX + 80).optional(),
    titleEn: z.string().trim().min(1).max(ALERT_TITLE_MAX + 40).optional(),
    bodyEn: z.string().trim().min(1).max(ALERT_BODY_MAX + 80).optional(),
    // Omitted: send now. Otherwise the time to send (must be in the future).
    sendAt: z.string().datetime().optional(),
  });

  // POST /api/admin/alerts — send now, or keep it for the chosen time.
  router.post('/', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Check the alert and try again.' });
    const d = parsed.data;
    const who = await audienceOrError(d.audience, d.communityId);
    if ('error' in who) return res.status(400).json({ error: who.error });
    const sendAt = d.sendAt ? new Date(d.sendAt) : null;
    if (sendAt && sendAt.getTime() < Date.now() + 30_000) return res.status(400).json({ error: 'Choose a time in the future.' });
    // The text in both languages: what the coordinator confirmed in the preview, otherwise made now.
    let titleEn = d.titleEn;
    let titleFr = d.titleFr;
    let bodyEn = d.bodyEn;
    let bodyFr = d.bodyFr;
    if (!titleEn || !titleFr) {
      const t = await bilingual(d.title);
      titleEn = titleEn ?? t.en;
      titleFr = titleFr ?? t.fr;
    }
    if (!bodyEn || !bodyFr) {
      const b = await bilingual(d.body);
      bodyEn = bodyEn ?? b.en;
      bodyFr = bodyFr ?? b.fr;
    }
    const alert = await prisma.adminAlert.create({
      data: {
        titleEn, titleFr, bodyEn, bodyFr,
        url: d.url || null,
        audience: d.audience,
        communityId: who.communityId,
        groupName: who.groupName,
        status: 'SCHEDULED',
        scheduledFor: sendAt ?? new Date(),
        createdByUserId: actorOf(res).id,
      },
    });
    await audit(res, sendAt ? 'ALERT_SCHEDULED' : 'ALERT_SENT', alert.id, { audience: d.audience, communityId: who.communityId, sendAt: sendAt?.toISOString() ?? null });
    if (!sendAt) {
      const result = await sendAlertNow(alert.id);
      return res.status(201).json({ id: alert.id, status: 'SENT', reachable: result?.reachable ?? 0, delivered: result?.delivered ?? 0 });
    }
    res.status(201).json({ id: alert.id, status: 'SCHEDULED', scheduledFor: sendAt.toISOString() });
  }));

  // GET /api/admin/alerts — what is waiting and what was sent (newest first).
  router.get('/', asyncHandler(async (_req, res) => {
    const rows = await prisma.adminAlert.findMany({ orderBy: { createdAt: 'desc' }, take: 60 });
    res.json({
      items: rows.map((a) => ({
        id: a.id,
        titleEn: a.titleEn,
        titleFr: a.titleFr,
        bodyEn: a.bodyEn,
        bodyFr: a.bodyFr,
        url: a.url,
        audience: a.audience,
        groupName: a.groupName,
        status: a.status,
        scheduledFor: a.scheduledFor,
        sentAt: a.sentAt,
        reachable: a.reachable,
        delivered: a.delivered,
        createdAt: a.createdAt,
      })),
    });
  }));

  // POST /api/admin/alerts/:id/cancel — an alert still waiting for its time.
  router.post('/:id/cancel', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const changed = await prisma.adminAlert.updateMany({ where: { id: req.params.id, status: 'SCHEDULED' }, data: { status: 'CANCELLED' } });
    if (changed.count === 0) return res.status(409).json({ error: 'It was already sent or cancelled.' });
    await audit(res, 'ALERT_CANCELLED', req.params.id);
    res.json({ id: req.params.id, status: 'CANCELLED' });
  }));

  return router;
}

export const adminAlertsRoutes = (() => {
  const router = Router();
  router.use(requireAuth, requireRole('ADMIN'));
  router.use((req, res, next) => {
    res.locals.alertActor = { id: req.user!.id, email: req.user!.email, personId: req.user!.personId ?? null } satisfies Actor;
    next();
  });
  router.use(buildAlertsRouter());
  return router;
})();

// The same screen inside the app (the National Coordinator's own profile).
export const memberCentralAlertsRoutes = (() => {
  const router = Router();
  router.use(requireMember);
  router.use(
    asyncHandler(async (req, res, next) => {
      const user = await prisma.user.findUnique({ where: { personId: req.member!.personId }, select: { id: true, email: true, role: true, active: true, personId: true } });
      if (!user || user.role !== 'ADMIN' || !user.active) return res.status(403).json({ error: 'Forbidden.' });
      res.locals.alertActor = { id: user.id, email: user.email, personId: user.personId } satisfies Actor;
      next();
    }),
  );
  router.use(buildAlertsRouter());
  return router;
})();

export default adminAlertsRoutes;
