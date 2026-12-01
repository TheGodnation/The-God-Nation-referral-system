import { Router } from 'express';
import { asyncHandler } from '../lib/asyncHandler';
import { publicReading, shareImage } from '../lib/dailyReadings';

// A shared day of the Dominion Clinic, for anyone who opens the link (visitors included): the teaching only, never the
// questions or the answers, and only once the day has been posted. Plus the day's share pictures.
const router = Router();

router.get('/:id', asyncHandler(async (req, res) => {
  const lang = req.query.lang === 'fr' ? 'fr' : 'en';
  const r = await publicReading(req.params.id, lang);
  if (!r) return res.status(404).json({ error: 'This teaching is not open yet.' });
  res.json(r);
}));

router.get('/:id/:kind(square|wide).jpg', asyncHandler(async (req, res) => {
  const kind = req.params.kind as 'square' | 'wide';
  const img = await shareImage(req.params.id, kind);
  if (!img) return res.status(404).type('text/plain').send('Not found');
  if ('bytes' in img) {
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    return res.type('image/jpeg').send(img.bytes);
  }
  res.redirect(302, `/daily-images/day-${img.dayNumber}-${kind}.jpg`);
}));

export default router;
