import { Router, type Request } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../lib/auth';
import { requireMember } from '../lib/memberAuth';
import { requireCsrf } from '../lib/csrf';
import { leadershipMutationLimiter } from '../lib/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { recordAudit } from '../lib/audit';
import { prisma } from '../lib/prisma';
import { profilePhotoPath } from '../lib/profilePhoto';
import { isCentralAdminPerson } from '../lib/centralAdmin';

// Brother or sister (decided by the central admin on 12 December 2026): someone without a photo shows a male or female 3D avatar.
// New members choose it at sign-up; for the people from before, the central admin sets it from a list, since he knows them.

const SEXES = ['MALE', 'FEMALE'] as const;

// GET /api/member/people-sex?ids=a,b,c: which of these people are brothers and which sisters (only those known).
export const memberPeopleSexRoutes = (() => {
  const router = Router();
  router.use(requireMember);
  router.get('/', asyncHandler(async (req, res) => {
    const ids = String(req.query.ids ?? '')
      .split(',')
      .map((x) => x.trim())
      .filter((x) => /^[A-Za-z0-9-]{1,64}$/.test(x))
      .slice(0, 200);
    if (ids.length === 0) return res.json({ sexes: {} });
    const rows = await prisma.person.findMany({ where: { id: { in: ids }, sex: { not: null } }, select: { id: true, sex: true } });
    res.set('Cache-Control', 'private, max-age=300');
    res.json({ sexes: Object.fromEntries(rows.map((r) => [r.id, r.sex])) });
  }));
  return router;
})();

const listSchema = z.object({
  q: z.string().trim().max(80).optional(),
  filter: z.enum(['unset', 'all']).optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
});
const setSchema = z.object({ sex: z.enum(SEXES).nullable() });
const PAGE = 50;

function buildRouter(actor: (req: Request) => { id: string | null; email: string | null }) {
  const router = Router();
  // The people, those not set yet first (members with an account, newest first).
  router.get('/', asyncHandler(async (req, res) => {
    const parsed = listSchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid filter.' });
    const { q, filter = 'unset', page = 1 } = parsed.data;
    const where = {
      memberAccount: { isNot: null },
      ...(filter === 'unset' ? { sex: null } : {}),
      ...(q ? { name: { contains: q, mode: 'insensitive' as const } } : {}),
    };
    const [total, unset, rows] = await Promise.all([
      prisma.person.count({ where }),
      prisma.person.count({ where: { memberAccount: { isNot: null }, sex: null } }),
      prisma.person.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        skip: (page - 1) * PAGE,
        take: PAGE,
        select: { id: true, name: true, sex: true, photoStorageKey: true, photoUpdatedAt: true, locationCity: true, locationCountry: true },
      }),
    ]);
    res.json({
      total,
      unset,
      page,
      pageSize: PAGE,
      items: rows.map((p) => ({ personId: p.id, name: p.name, sex: p.sex, photoUrl: profilePhotoPath(p), place: p.locationCity || p.locationCountry || null })),
    });
  }));

  router.patch('/:personId', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const parsed = setSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Choose brother or sister.' });
    const personId = String(req.params.personId);
    const person = await prisma.person.findUnique({ where: { id: personId }, select: { id: true } });
    if (!person) return res.status(404).json({ error: 'Person not found.' });
    await prisma.person.update({ where: { id: personId }, data: { sex: parsed.data.sex } });
    const who = actor(req);
    await recordAudit({ actorId: who.id, actorEmail: who.email, action: 'PERSON_SEX_SET', targetType: 'Person', targetId: personId, metadata: { sex: parsed.data.sex } }).catch(() => {});
    res.json({ ok: true });
  }));
  return router;
}

export const adminPeopleSexRoutes = (() => {
  const router = Router();
  router.use(requireAuth, requireRole('ADMIN'));
  router.use(buildRouter((req) => ({ id: req.user?.id ?? null, email: req.user?.email ?? null })));
  return router;
})();

export const memberCentralPeopleSexRoutes = (() => {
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
