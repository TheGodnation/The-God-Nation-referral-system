import { Router } from 'express';
import { asyncHandler } from '../lib/asyncHandler';
import { wantsFrench } from '../lib/communityName';
import { createDownloadUrl, isStorageConfigured } from '../lib/storage';
import { publicAudioKey, publicGatheringInfo, publicPhotoKey } from '../lib/publicGathering';

// /api/public/gatherings/:eventId — a meditation or prayer card shared on WhatsApp or Facebook, open to anyone (read-only).
// See lib/publicGathering.ts for what is shown and what never is.
const router = Router();

router.get('/:eventId', asyncHandler(async (req, res) => {
  const lang = req.query.lang === 'fr' || (req.query.lang !== 'en' && wantsFrench(req)) ? 'fr' : 'en';
  const info = await publicGatheringInfo(req.params.eventId, lang);
  if (!info) return res.status(404).json({ error: 'Not found.' });
  res.set('Cache-Control', 'no-store');
  res.json(info);
}));

router.get('/:eventId/photo', asyncHandler(async (req, res) => {
  const key = await publicPhotoKey(req.params.eventId, String(req.query.of ?? ''));
  if (!key || !isStorageConfigured()) return res.status(404).json({ error: 'No photo.' });
  const { url } = await createDownloadUrl({ storageKey: key });
  res.setHeader('Cache-Control', 'public, max-age=240');
  res.redirect(302, url);
}));

router.get('/:eventId/audio', asyncHandler(async (req, res) => {
  const key = await publicAudioKey(req.params.eventId, String(req.query.what ?? ''), String(req.query.id ?? ''));
  if (!key) return res.status(404).json({ error: 'Recording not found.' });
  if (!isStorageConfigured()) return res.status(503).json({ error: 'Recordings are not available right now.' });
  const { url, expiresAt } = await createDownloadUrl({ storageKey: key });
  res.json({ url, expiresAt });
}));

export default router;
