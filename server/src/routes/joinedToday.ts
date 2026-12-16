import { Router, type Request } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../lib/auth';
import { requireMember } from '../lib/memberAuth';
import { requireCsrf } from '../lib/csrf';
import { leadershipMutationLimiter } from '../lib/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { recordAudit } from '../lib/audit';
import { prisma } from '../lib/prisma';
import { isCentralAdminPerson } from '../lib/centralAdmin';
import { cameroonDay } from '../lib/dailyReadings';
import { DELETION_MODES, blockContacts, eraseSignupTraces } from '../lib/contactBlocks';

// "Joined today" (decided by the central admin on 16 December 2026, when joining stopped asking for the emailed code): who came in
// today or in the last 7 days, how, who invited them, and a way to follow them up on WhatsApp or, if something is wrong, delete the
// account (the same three choices as the People list). Only people who joined in the last 7 days can be deleted from here.
const DAY_MS = 24 * 60 * 60 * 1000;
const WINDOW_DAYS = 7;
const listSchema = z.object({ days: z.enum(['1', '7']).default('1') });
const deleteSchema = z.object({ mode: z.enum(DELETION_MODES as [string, ...string[]]).default('FREE'), note: z.string().trim().max(500).optional() });

const sinceOf = (days: number, now = new Date()) => new Date(cameroonDay(now).getTime() - (days - 1) * DAY_MS - 60 * 60 * 1000); // midnight in Cameroon (UTC+1)

function buildRouter(actor: (req: Request) => { id: string | null; email: string | null }) {
  const router = Router();

  router.get('/', asyncHandler(async (req, res) => {
    const parsed = listSchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid range.' });
    const days = Number(parsed.data.days);
    const now = new Date();
    const base = { erasedAt: null, isTestData: false };
    const [today, week, rows] = await Promise.all([
      prisma.memberAccount.count({ where: { createdAt: { gte: sinceOf(1, now) }, person: base } }),
      prisma.memberAccount.count({ where: { createdAt: { gte: sinceOf(WINDOW_DAYS, now) }, person: base } }),
      prisma.memberAccount.findMany({
        where: { createdAt: { gte: sinceOf(days, now) }, person: base },
        orderBy: { createdAt: 'desc' },
        take: 300,
        select: {
          id: true, email: true, createdAt: true, lastLoginAt: true,
          person: {
            select: {
              id: true, name: true, whatsappNumber: true, locationCity: true, locationCountry: true,
              registrations: { orderBy: { createdAt: 'asc' }, take: 1, select: { referredByPerson: { select: { name: true } } } },
            },
          },
        },
      }),
    ]);
    // How each one came in, from the record kept when the account was made.
    const made = await prisma.auditLog.findMany({ where: { action: 'MEMBER_ACCOUNT_CREATED', targetId: { in: rows.map((r) => r.id) } }, select: { targetId: true, metadata: true } });
    const viaOf = new Map(made.map((m) => [m.targetId, String((m.metadata as { via?: string } | null)?.via ?? 'signup')]));
    res.json({
      today,
      week,
      items: rows.map((r) => ({
        personId: r.person.id,
        name: r.person.name === r.email ? null : r.person.name,
        email: r.email,
        whatsapp: r.person.whatsappNumber.startsWith('deleted:') ? null : r.person.whatsappNumber,
        joinedAt: r.createdAt.toISOString(),
        place: r.person.locationCity || r.person.locationCountry || null,
        via: viaOf.get(r.id) ?? 'signup',
        invitedBy: r.person.registrations[0]?.referredByPerson?.name ?? null,
        detailsDone: r.person.name !== r.email,
        lastSeenAt: r.lastLoginAt?.toISOString() ?? null,
      })),
    });
  }));

  router.delete('/:personId', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const parsed = deleteSchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'Invalid delete choice.' });
    const { mode, note } = parsed.data;
    const id = String(req.params.personId);
    const person = await prisma.person.findUnique({
      where: { id },
      select: { id: true, name: true, whatsappNumber: true, email: true, memberAccount: { select: { email: true, createdAt: true } }, users: { select: { id: true, email: true } } },
    });
    if (!person) return res.status(404).json({ error: 'Person not found.' });
    if (!person.memberAccount || person.memberAccount.createdAt < sinceOf(WINDOW_DAYS)) return res.status(409).json({ error: 'Only people who joined in the last 7 days can be deleted here. Use the People list.' });
    if (person.users.length > 0 || (await isCentralAdminPerson(id))) return res.status(409).json({ error: 'This person is a leader or the central admin. Use the People list.' });
    const who = actor(req);
    await prisma.$transaction(async (tx) => {
      await blockContacts(tx, { mode: mode as (typeof DELETION_MODES)[number], contacts: { whatsappNumber: person.whatsappNumber, emails: [person.email, person.memberAccount?.email] }, personName: person.name, note, byUserId: who.id });
      await eraseSignupTraces(tx, { personId: id, whatsappNumber: person.whatsappNumber });
      await tx.person.delete({ where: { id } });
    });
    await recordAudit({ actorId: who.id, actorEmail: who.email, action: 'PERSON_DELETED', targetType: 'Person', targetId: id, metadata: { name: person.name, whatsappNumber: person.whatsappNumber, email: person.email, mode, via: 'joined-today' } });
    res.status(204).end();
  }));
  return router;
}

export const adminJoinedTodayRoutes = (() => {
  const router = Router();
  router.use(requireAuth, requireRole('ADMIN'));
  router.use(buildRouter((req) => ({ id: req.user?.id ?? null, email: req.user?.email ?? null })));
  return router;
})();

export const memberCentralJoinedTodayRoutes = (() => {
  const router = Router();
  router.use(requireMember);
  router.use(
    asyncHandler(async (req, res, next) => {
      if (!(await isCentralAdminPerson(req.member!.personId))) return res.status(403).json({ error: 'Forbidden.' });
      next();
    }),
  );
  router.use(buildRouter((req) => ({ id: null, email: req.member?.email ?? null })));
  return router;
})();
