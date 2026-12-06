import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireMember } from '../lib/memberAuth';
import { requireCsrf } from '../lib/csrf';
import { asyncHandler } from '../lib/asyncHandler';
import { socialMutationLimiter } from '../lib/rateLimit';
import { wantsFrench } from '../lib/communityName';
import { canSeeEvents } from '../lib/events';
import { createDownloadUrl, isStorageConfigured } from '../lib/storage';
import { GatheringError, gatheringInfo, markPresence, removeSharing, saveSharing, sharingKey } from '../lib/gatherings';

// /api/gatherings/:eventId — the card of a group Bible meditation or prayer in the assembly's chat (see lib/gatherings.ts).
// Only members of the assembly (and the central admin) can see it, mark their presence or share.
const router = Router();
router.use(requireMember);

/** The gathering's event, when the member may see it (else 404). */
async function allowed(req: Request, res: Response): Promise<string | null> {
  const personId = req.member!.personId;
  const event = await prisma.assemblyEvent.findUnique({ where: { id: req.params.eventId }, select: { id: true, communityId: true, gatheringKind: true } });
  if (!event || !event.gatheringKind || !(await canSeeEvents(personId, event.communityId))) {
    res.status(404).json({ error: 'Gathering not found.' });
    return null;
  }
  return personId;
}

function fail(res: Response, err: unknown) {
  if (err instanceof GatheringError) return res.status(err.status).json({ error: err.message, code: err.code });
  throw err;
}

router.get('/:eventId', asyncHandler(async (req, res) => {
  const personId = await allowed(req, res);
  if (!personId) return;
  try {
    res.json(await gatheringInfo(req.params.eventId, personId, wantsFrench(req) ? 'fr' : 'en'));
  } catch (err) {
    fail(res, err);
  }
}));

const presenceSchema = z.object({ phase: z.enum(['START', 'END']) });

router.post('/:eventId/presence', socialMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const personId = await allowed(req, res);
  if (!personId) return;
  const parsed = presenceSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid request.' });
  try {
    const { tokens } = await markPresence(personId, req.params.eventId, parsed.data.phase);
    res.json({ tokens, card: await gatheringInfo(req.params.eventId, personId, wantsFrench(req) ? 'fr' : 'en') });
  } catch (err) {
    fail(res, err);
  }
}));

const clipSchema = z.object({
  storageKey: z.string().min(1).max(300),
  mimeType: z.string().min(1).max(100),
  byteSize: z.number().int().positive(),
  durationMs: z.number().int().nonnegative(),
});
const sharingSchema = z.object({
  en: clipSchema.nullable().optional(),
  fr: clipSchema.nullable().optional(),
  note: z.string().max(4000).nullable().optional(),
});

router.post('/:eventId/sharings', socialMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const personId = await allowed(req, res);
  if (!personId) return;
  const parsed = sharingSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid sharing.' });
  try {
    await saveSharing(personId, req.params.eventId, parsed.data);
    res.status(201).json(await gatheringInfo(req.params.eventId, personId, wantsFrench(req) ? 'fr' : 'en'));
  } catch (err) {
    fail(res, err);
  }
}));

router.delete('/:eventId/sharings/:sharingId', socialMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const personId = await allowed(req, res);
  if (!personId) return;
  try {
    await removeSharing(personId, req.params.eventId, req.params.sharingId);
    res.json(await gatheringInfo(req.params.eventId, personId, wantsFrench(req) ? 'fr' : 'en'));
  } catch (err) {
    fail(res, err);
  }
}));

router.get('/:eventId/sharings/:sharingId/url', asyncHandler(async (req, res) => {
  const personId = await allowed(req, res);
  if (!personId) return;
  const lang = req.query.lang === 'fr' ? 'fr' : 'en';
  try {
    const storageKey = await sharingKey(req.params.eventId, req.params.sharingId, lang);
    if (!isStorageConfigured()) return res.status(503).json({ error: 'Recordings are not available right now.' });
    const { url, expiresAt } = await createDownloadUrl({ storageKey });
    res.json({ url, expiresAt });
  } catch (err) {
    fail(res, err);
  }
}));

export default router;
