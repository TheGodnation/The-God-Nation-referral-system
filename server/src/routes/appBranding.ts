import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireRole } from '../lib/auth';
import { requireCsrf } from '../lib/csrf';
import { requireMember } from '../lib/memberAuth';
import { isCentralAdminPerson } from '../lib/centralAdmin';
import { recordAudit } from '../lib/audit';
import { asyncHandler } from '../lib/asyncHandler';
import { attachmentUploadAuthorizeLimiter, attachmentDownloadLimiter } from '../lib/rateLimit';
import { isStorageConfigured, createUploadUrl, createDownloadUrl, headObject } from '../lib/storage';
import {
  PROFILE_PHOTO_MIME_LIMITS,
  isAllowedProfilePhotoMime,
  generateGroupPhotoStorageKey,
  isStorageKeyForGroupPhoto,
  generateWallpaperStorageKey,
  isStorageKeyForWallpaper,
  type WallpaperTarget,
} from '../lib/attachmentPolicy';
import { groupPhotoPath, wallpaperPath } from '../lib/profilePhoto';

// The ministry's look in the member app, set by the admin only:
//  - the Home page and chat backgrounds,
//  - each group's picture and purpose / vision text.
// Pictures use the usual three steps (ask for an upload link → upload
// straight to storage → confirm, checked by the server) and are viewed by
// signed-in people through short redirects, never public links.

const router = Router();
const adminOnly = [requireAuth, requireRole('ADMIN')];

const authorizeSchema = z.object({ mimeType: z.string().min(1), byteSize: z.number().int().positive() });
const finalizeSchema = z.object({ storageKey: z.string().min(1), mimeType: z.string().min(1), byteSize: z.number().int().positive() });

function checkImage(mimeType: string, byteSize: number): { error: string; code: string } | null {
  if (!isAllowedProfilePhotoMime(mimeType)) return { error: 'Please choose a JPG, PNG or WebP picture.', code: 'UNSUPPORTED_TYPE' };
  if (byteSize > PROFILE_PHOTO_MIME_LIMITS[mimeType]) return { error: 'This picture is too large.', code: 'TOO_LARGE' };
  if (!isStorageConfigured()) return { error: 'Photo uploads are not available right now.', code: 'STORAGE_UNAVAILABLE' };
  return null;
}

async function verifyUpload(storageKey: string, mimeType: string, byteSize: number) {
  const head = await headObject({ storageKey });
  return Boolean(head && head.contentLength === byteSize && (!head.contentType || head.contentType === mimeType));
}

function requireSignedIn(req: Request, res: Response, next: NextFunction) {
  if (!req.member && !req.user) return res.status(401).json({ error: 'Authentication required.' });
  next();
}

// ------------------------------------------------------------ Wallpaper
//
// Home page and chat background — Admin sets ONE for everyone (never a
// per-member choice), separately for 'home' and 'chat'. Either a built-in,
// zero-download preset (client/src/lib/wallpaper.ts; validated server-side
// against the same small allow-list, kept in sync by hand since client and
// server are separate bundles) or an uploaded custom image (same three-step
// upload pattern as group pictures) — never both at once: setting a
// preset clears any uploaded image, and uploading an image clears any
// preset. Clearing resets to the app's own built-in default.

const WALLPAPER_PRESETS = ['classic', 'sky', 'sage', 'blush', 'sand'] as const;

function isWallpaperTarget(value: string): value is WallpaperTarget {
  return value === 'home' || value === 'chat';
}

function requireWallpaperTarget(req: Request, res: Response, next: NextFunction) {
  if (!isWallpaperTarget(req.params.target)) {
    return res.status(404).json({ error: 'Unknown wallpaper target.' });
  }
  next();
}

const presetSchema = z.object({ preset: z.enum(WALLPAPER_PRESETS) });

// PATCH /api/admin/wallpaper/:target — pick a built-in preset.
router.patch('/admin/wallpaper/:target', ...adminOnly, requireWallpaperTarget, requireCsrf, asyncHandler(async (req, res) => {
  const target = req.params.target as WallpaperTarget;
  const parsed = presetSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid wallpaper preset.' });

  const data =
    target === 'home'
      ? { homeWallpaperPreset: parsed.data.preset, homeWallpaperStorageKey: null, homeWallpaperUpdatedAt: new Date() }
      : { chatWallpaperPreset: parsed.data.preset, chatWallpaperStorageKey: null, chatWallpaperUpdatedAt: new Date() };
  await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', ...data }, update: data });
  await recordAudit({ actorId: req.user!.id, actorEmail: req.user!.email, action: 'WALLPAPER_PRESET_SET', targetType: 'Settings', targetId: 'singleton', metadata: { target, preset: parsed.data.preset } });
  res.json({ target, preset: parsed.data.preset, imageUrl: null });
}));

router.post('/admin/wallpaper/:target/authorize', ...adminOnly, requireWallpaperTarget, attachmentUploadAuthorizeLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const target = req.params.target as WallpaperTarget;
  const parsed = authorizeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid photo.' });
  const problem = checkImage(parsed.data.mimeType, parsed.data.byteSize);
  if (problem) return res.status(problem.code === 'STORAGE_UNAVAILABLE' ? 503 : 400).json(problem);
  const storageKey = generateWallpaperStorageKey(target);
  const { url, expiresAt } = await createUploadUrl({ storageKey, mimeType: parsed.data.mimeType });
  res.json({ storageKey, uploadUrl: url, expiresAt });
}));

router.post('/admin/wallpaper/:target', ...adminOnly, requireWallpaperTarget, requireCsrf, asyncHandler(async (req, res) => {
  const target = req.params.target as WallpaperTarget;
  const parsed = finalizeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid photo.' });
  const d = parsed.data;
  if (!isStorageKeyForWallpaper(d.storageKey, target)) return res.status(400).json({ error: 'Invalid photo reference.' });
  const problem = checkImage(d.mimeType, d.byteSize);
  if (problem) return res.status(problem.code === 'STORAGE_UNAVAILABLE' ? 503 : 400).json(problem);
  if (!(await verifyUpload(d.storageKey, d.mimeType, d.byteSize))) {
    return res.status(400).json({ error: 'The photo upload could not be verified. Please try again.' });
  }
  const data =
    target === 'home'
      ? { homeWallpaperStorageKey: d.storageKey, homeWallpaperUpdatedAt: new Date(), homeWallpaperPreset: null }
      : { chatWallpaperStorageKey: d.storageKey, chatWallpaperUpdatedAt: new Date(), chatWallpaperPreset: null };
  const settings = await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', ...data }, update: data });
  await recordAudit({ actorId: req.user!.id, actorEmail: req.user!.email, action: 'WALLPAPER_IMAGE_SET', targetType: 'Settings', targetId: 'singleton', metadata: { target } });
  res.json({ target, preset: null, imageUrl: wallpaperPath(target, settings) });
}));

router.delete('/admin/wallpaper/:target', ...adminOnly, requireWallpaperTarget, requireCsrf, asyncHandler(async (req, res) => {
  const target = req.params.target as WallpaperTarget;
  const data =
    target === 'home'
      ? { homeWallpaperPreset: null, homeWallpaperStorageKey: null, homeWallpaperUpdatedAt: new Date() }
      : { chatWallpaperPreset: null, chatWallpaperStorageKey: null, chatWallpaperUpdatedAt: new Date() };
  await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton' }, update: data });
  await recordAudit({ actorId: req.user!.id, actorEmail: req.user!.email, action: 'WALLPAPER_RESET', targetType: 'Settings', targetId: 'singleton', metadata: { target } });
  res.json({ target, preset: null, imageUrl: null });
}));

// GET /api/wallpaper/:target — the uploaded wallpaper image, for signed-in
// people. Only ever reached when a custom image is actually set — the
// client otherwise renders a built-in preset with no request at all.
router.get('/wallpaper/:target', requireWallpaperTarget, requireSignedIn, attachmentDownloadLimiter, asyncHandler(async (req, res) => {
  const target = req.params.target as WallpaperTarget;
  const settings = await prisma.settings.findUnique({
    where: { id: 'singleton' },
    select: { homeWallpaperStorageKey: true, chatWallpaperStorageKey: true },
  });
  const storageKey = target === 'home' ? settings?.homeWallpaperStorageKey : settings?.chatWallpaperStorageKey;
  if (!storageKey || !isStorageConfigured()) return res.status(404).json({ error: 'No wallpaper.' });
  const { url } = await createDownloadUrl({ storageKey });
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.redirect(302, url);
}));

// ------------------------------------------------------------ Group details

async function findCommunity(req: Request, res: Response) {
  const community = await prisma.community.findUnique({ where: { id: req.params.communityId } });
  if (!community) {
    res.status(404).json({ error: 'Community not found.' });
    return null;
  }
  return community;
}

// The three steps for a group's picture, shared by the admin dashboard and by the National Coordinator inside the member app.
type Who = { actorId: string | null; actorEmail: string | null; personId?: string };

async function authorizeGroupPhoto(req: Request, res: Response) {
  const community = await findCommunity(req, res);
  if (!community) return;
  const parsed = authorizeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid photo.' });
  const problem = checkImage(parsed.data.mimeType, parsed.data.byteSize);
  if (problem) return res.status(problem.code === 'STORAGE_UNAVAILABLE' ? 503 : 400).json(problem);
  const storageKey = generateGroupPhotoStorageKey(community.id);
  const { url, expiresAt } = await createUploadUrl({ storageKey, mimeType: parsed.data.mimeType });
  res.json({ storageKey, uploadUrl: url, expiresAt });
}

async function finalizeGroupPhoto(req: Request, res: Response, who: Who) {
  const community = await findCommunity(req, res);
  if (!community) return;
  const parsed = finalizeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid photo.' });
  const d = parsed.data;
  if (!isStorageKeyForGroupPhoto(d.storageKey, community.id)) return res.status(400).json({ error: 'Invalid photo reference.' });
  const problem = checkImage(d.mimeType, d.byteSize);
  if (problem) return res.status(problem.code === 'STORAGE_UNAVAILABLE' ? 503 : 400).json(problem);
  if (!(await verifyUpload(d.storageKey, d.mimeType, d.byteSize))) {
    return res.status(400).json({ error: 'The photo upload could not be verified. Please try again.' });
  }
  const updated = await prisma.community.update({
    where: { id: community.id },
    data: { photoStorageKey: d.storageKey, photoUpdatedAt: new Date() },
  });
  await recordAudit({ actorId: who.actorId, actorEmail: who.actorEmail, action: 'GROUP_PHOTO_UPDATED', targetType: 'Community', targetId: community.id, metadata: who.personId ? { personId: who.personId } : undefined });
  res.json({ photoUrl: groupPhotoPath(updated) });
}

async function removeGroupPhoto(req: Request, res: Response, who: Who) {
  const community = await findCommunity(req, res);
  if (!community) return;
  await prisma.community.update({ where: { id: community.id }, data: { photoStorageKey: null, photoUpdatedAt: new Date() } });
  await recordAudit({ actorId: who.actorId, actorEmail: who.actorEmail, action: 'GROUP_PHOTO_REMOVED', targetType: 'Community', targetId: community.id, metadata: who.personId ? { personId: who.personId } : undefined });
  res.json({ photoUrl: null });
}

const adminWho = (req: Request): Who => ({ actorId: req.user!.id, actorEmail: req.user!.email });

router.post('/admin/communities/:communityId/photo/authorize', ...adminOnly, attachmentUploadAuthorizeLimiter, requireCsrf, asyncHandler((req, res) => authorizeGroupPhoto(req, res)));
router.post('/admin/communities/:communityId/photo', ...adminOnly, requireCsrf, asyncHandler((req, res) => finalizeGroupPhoto(req, res, adminWho(req))));
router.delete('/admin/communities/:communityId/photo', ...adminOnly, requireCsrf, asyncHandler((req, res) => removeGroupPhoto(req, res, adminWho(req))));

// The same, inside the member app: only the National Coordinator (the central admin's own member profile) may change a group's picture.
async function onlyCoordinator(req: Request, res: Response, next: NextFunction) {
  if (!(await isCentralAdminPerson(req.member!.personId))) return res.status(403).json({ error: 'Only the National Coordinator can change a group picture.' });
  next();
}
const memberWho = (req: Request): Who => ({ actorId: null, actorEmail: null, personId: req.member!.personId });
const coordinatorOnly = [requireMember, asyncHandler(onlyCoordinator)];
router.post('/member/communities/:communityId/photo/authorize', ...coordinatorOnly, attachmentUploadAuthorizeLimiter, requireCsrf, asyncHandler((req, res) => authorizeGroupPhoto(req, res)));
router.post('/member/communities/:communityId/photo', ...coordinatorOnly, requireCsrf, asyncHandler((req, res) => finalizeGroupPhoto(req, res, memberWho(req))));
router.delete('/member/communities/:communityId/photo', ...coordinatorOnly, requireCsrf, asyncHandler((req, res) => removeGroupPhoto(req, res, memberWho(req))));

const aboutSchema = z.object({
  aboutEn: z.string().trim().max(1500).optional(),
  aboutFr: z.string().trim().max(1500).optional(),
});

// PATCH /api/admin/communities/:communityId/about — the group's purpose /
// vision text (English and French). An empty value clears it.
router.patch('/admin/communities/:communityId/about', ...adminOnly, requireCsrf, asyncHandler(async (req, res) => {
  const community = await findCommunity(req, res);
  if (!community) return;
  const parsed = aboutSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'The text is too long (1500 characters at most).' });
  const updated = await prisma.community.update({
    where: { id: community.id },
    data: {
      ...(parsed.data.aboutEn !== undefined ? { aboutEn: parsed.data.aboutEn || null } : {}),
      ...(parsed.data.aboutFr !== undefined ? { aboutFr: parsed.data.aboutFr || null } : {}),
    },
  });
  await recordAudit({ actorId: req.user!.id, actorEmail: req.user!.email, action: 'GROUP_ABOUT_UPDATED', targetType: 'Community', targetId: community.id });
  res.json({ aboutEn: updated.aboutEn, aboutFr: updated.aboutFr });
}));

// GET /api/admin/communities/:communityId/details — what the admin form shows.
router.get('/admin/communities/:communityId/details', ...adminOnly, asyncHandler(async (req, res) => {
  const community = await findCommunity(req, res);
  if (!community) return;
  res.json({ photoUrl: groupPhotoPath(community), aboutEn: community.aboutEn, aboutFr: community.aboutFr });
}));

// GET /api/group-photos/:communityId — a group's picture, for signed-in people.
router.get('/group-photos/:communityId', requireSignedIn, attachmentDownloadLimiter, asyncHandler(async (req, res) => {
  const community = await prisma.community.findUnique({ where: { id: req.params.communityId }, select: { photoStorageKey: true } });
  if (!community?.photoStorageKey || !isStorageConfigured()) return res.status(404).json({ error: 'No photo.' });
  const { url } = await createDownloadUrl({ storageKey: community.photoStorageKey });
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.redirect(302, url);
}));

export default router;
