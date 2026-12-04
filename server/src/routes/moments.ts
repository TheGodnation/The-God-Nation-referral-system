import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireRole } from '../lib/auth';
import { requireCsrf } from '../lib/csrf';
import { recordAudit } from '../lib/audit';
import { asyncHandler } from '../lib/asyncHandler';
import { attachmentUploadAuthorizeLimiter, attachmentDownloadLimiter } from '../lib/rateLimit';
import { isStorageConfigured, createUploadUrl, createDownloadUrl, headObject } from '../lib/storage';
import { PROFILE_PHOTO_MIME_LIMITS, isAllowedProfilePhotoMime, generateMomentPhotoStorageKey, isStorageKeyForMomentPhoto } from '../lib/attachmentPolicy';
import { wantsFrench } from '../lib/communityName';

// "Moments from our family": the photos in the strip under the welcome banner on the member Chats page. Everyone signed in sees
// them; only the central admin changes them (add by upload, remove, reorder, write the English and French captions).
// Uploads use the usual three steps (ask for an upload link, upload straight to storage, confirm: checked by the server) and are
// shown through short redirects, never public links. A photo can also be one of the website's own pictures (a file under /site/).

const router = Router();
const adminOnly = [requireAuth, requireRole('ADMIN')];
const MAX_MOMENTS = 12;

function requireSignedIn(req: Request, res: Response, next: NextFunction) {
  if (!req.member && !req.user) return res.status(401).json({ error: 'Authentication required.' });
  next();
}

const authorizeSchema = z.object({ mimeType: z.string().min(1), byteSize: z.number().int().positive() });
const finalizeSchema = z.object({ storageKey: z.string().min(1), mimeType: z.string().min(1), byteSize: z.number().int().positive() });
const captionSchema = z.object({ captionEn: z.string().trim().max(60).optional(), captionFr: z.string().trim().max(60).optional() });

function checkImage(mimeType: string, byteSize: number): { error: string; code: string } | null {
  if (!isAllowedProfilePhotoMime(mimeType)) return { error: 'Please choose a JPG, PNG or WebP picture.', code: 'UNSUPPORTED_TYPE' };
  if (byteSize > PROFILE_PHOTO_MIME_LIMITS[mimeType]) return { error: 'This picture is too large.', code: 'TOO_LARGE' };
  if (!isStorageConfigured()) return { error: 'Photo uploads are not available right now.', code: 'STORAGE_UNAVAILABLE' };
  return null;
}

type Row = { id: string; staticPath: string | null; storageKey: string | null; captionEn: string; captionFr: string; sortOrder: number; updatedAt: Date };

const urlFor = (m: Row) => m.staticPath ?? `/api/moment-photos/${m.id}?v=${m.updatedAt.getTime()}`;

const list = () => prisma.momentPhoto.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });

// GET /api/moments — for signed-in people: the photos in order, with the caption in their language.
router.get('/moments', requireSignedIn, asyncHandler(async (req, res) => {
  const fr = wantsFrench(req);
  const items = await list();
  res.json({
    items: items.map((m) => ({ id: m.id, url: urlFor(m), caption: (fr ? m.captionFr || m.captionEn : m.captionEn || m.captionFr) || '' })),
  });
}));

// GET /api/moment-photos/:id — an uploaded photo, for signed-in people.
router.get('/moment-photos/:id', requireSignedIn, attachmentDownloadLimiter, asyncHandler(async (req, res) => {
  const m = await prisma.momentPhoto.findUnique({ where: { id: req.params.id }, select: { storageKey: true } });
  if (!m?.storageKey || !isStorageConfigured()) return res.status(404).json({ error: 'No photo.' });
  const { url } = await createDownloadUrl({ storageKey: m.storageKey });
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.redirect(302, url);
}));

// GET /api/admin/moments — the photos with both captions, to edit.
router.get('/admin/moments', ...adminOnly, asyncHandler(async (_req, res) => {
  const items = await list();
  res.json({ items: items.map((m) => ({ id: m.id, url: urlFor(m), captionEn: m.captionEn, captionFr: m.captionFr })), max: MAX_MOMENTS });
}));

router.post('/admin/moments/photo/authorize', ...adminOnly, attachmentUploadAuthorizeLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = authorizeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid photo.' });
  const problem = checkImage(parsed.data.mimeType, parsed.data.byteSize);
  if (problem) return res.status(problem.code === 'STORAGE_UNAVAILABLE' ? 503 : 400).json(problem);
  if ((await prisma.momentPhoto.count()) >= MAX_MOMENTS) return res.status(400).json({ error: `At most ${MAX_MOMENTS} photos.`, code: 'TOO_MANY' });
  const storageKey = generateMomentPhotoStorageKey();
  const { url, expiresAt } = await createUploadUrl({ storageKey, mimeType: parsed.data.mimeType });
  res.json({ storageKey, uploadUrl: url, expiresAt });
}));

// POST /api/admin/moments/photo — confirm an upload: it becomes the last photo in the strip.
router.post('/admin/moments/photo', ...adminOnly, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = finalizeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid photo.' });
  const d = parsed.data;
  if (!isStorageKeyForMomentPhoto(d.storageKey)) return res.status(400).json({ error: 'Invalid photo reference.' });
  const problem = checkImage(d.mimeType, d.byteSize);
  if (problem) return res.status(problem.code === 'STORAGE_UNAVAILABLE' ? 503 : 400).json(problem);
  const head = await headObject({ storageKey: d.storageKey });
  if (!(head && head.contentLength === d.byteSize && (!head.contentType || head.contentType === d.mimeType))) {
    return res.status(400).json({ error: 'The photo upload could not be verified. Please try again.' });
  }
  const all = await list();
  if (all.length >= MAX_MOMENTS) return res.status(400).json({ error: `At most ${MAX_MOMENTS} photos.`, code: 'TOO_MANY' });
  const created = await prisma.momentPhoto.create({
    data: { storageKey: d.storageKey, mimeType: d.mimeType, byteSize: d.byteSize, sortOrder: (all[all.length - 1]?.sortOrder ?? -1) + 1 },
  });
  await recordAudit({ actorId: req.user!.id, actorEmail: req.user!.email, action: 'MOMENT_PHOTO_ADDED', targetType: 'MomentPhoto', targetId: created.id });
  res.json({ id: created.id, url: urlFor(created) });
}));

// PATCH /api/admin/moments/:id — the captions.
router.patch('/admin/moments/:id', ...adminOnly, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = captionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Captions can be at most 60 letters.' });
  const m = await prisma.momentPhoto.findUnique({ where: { id: req.params.id } });
  if (!m) return res.status(404).json({ error: 'Photo not found.' });
  await prisma.momentPhoto.update({ where: { id: m.id }, data: { ...(parsed.data.captionEn !== undefined ? { captionEn: parsed.data.captionEn } : {}), ...(parsed.data.captionFr !== undefined ? { captionFr: parsed.data.captionFr } : {}) } });
  res.json({ ok: true });
}));

// POST /api/admin/moments/:id/move — one place earlier or later.
router.post('/admin/moments/:id/move', ...adminOnly, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = z.object({ direction: z.enum(['earlier', 'later']) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid move.' });
  const all = await list();
  const i = all.findIndex((m) => m.id === req.params.id);
  if (i < 0) return res.status(404).json({ error: 'Photo not found.' });
  const j = parsed.data.direction === 'earlier' ? i - 1 : i + 1;
  if (j >= 0 && j < all.length) {
    const next = [...all];
    [next[i], next[j]] = [next[j]!, next[i]!];
    await prisma.$transaction(next.map((m, idx) => prisma.momentPhoto.update({ where: { id: m.id }, data: { sortOrder: idx } })));
  }
  res.json({ ok: true });
}));

// DELETE /api/admin/moments/:id — take a photo out of the strip.
router.delete('/admin/moments/:id', ...adminOnly, requireCsrf, asyncHandler(async (req, res) => {
  const m = await prisma.momentPhoto.findUnique({ where: { id: req.params.id } });
  if (!m) return res.status(404).json({ error: 'Photo not found.' });
  await prisma.momentPhoto.delete({ where: { id: m.id } });
  await recordAudit({ actorId: req.user!.id, actorEmail: req.user!.email, action: 'MOMENT_PHOTO_REMOVED', targetType: 'MomentPhoto', targetId: m.id });
  res.json({ ok: true });
}));

export default router;
