import { Router } from 'express';
import { asyncHandler } from '../lib/asyncHandler';
import { z } from 'zod';
import { checkPublicReading, DailyReadingError, publicReading, shareImage, shippedPicture } from '../lib/dailyReadings';
import { recordShareEvent } from '../lib/dailyShareStats';
import { referralVisitLimiter } from '../lib/rateLimit';
import { requireCsrf } from '../lib/csrf';

// A shared day of the Dominion Clinic, for anyone who opens the link (visitors included): the teaching only, never the
// questions or the answers, and only once the day has been posted. Plus the day's share pictures.
const router = Router();

router.get('/:id', asyncHandler(async (req, res) => {
  const lang = req.query.lang === 'fr' ? 'fr' : 'en';
  const r = await publicReading(req.params.id, lang);
  if (!r) return res.status(404).json({ error: 'This teaching is not open yet.' });
  res.json(r);
}));

// A visitor's score: the five picks (the book's order) are marked and the right answers shown. Nothing is recorded.
const checkSchema = z.object({ choices: z.array(z.enum(['A', 'B', 'C'])).length(5) });
router.post('/:id/check', referralVisitLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = checkSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Please answer all five questions.', code: 'INCOMPLETE' });
  try {
    const r = await checkPublicReading(req.params.id, parsed.data.choices, req.query.lang === 'fr' ? 'fr' : 'en');
    if (!r) return res.status(404).json({ error: 'This teaching is not open yet.' });
    res.json(r);
  } catch (err) {
    if (err instanceof DailyReadingError) return res.status(err.status).json({ error: err.message, code: err.code });
    throw err;
  }
}));

// What a visitor does on the page: opened it, reached the end of the teaching, tapped Join or Share. Anonymous, once per visitor per day.
const eventSchema = z.object({
  kind: z.enum(['OPENED', 'READ_END', 'JOIN_TAP', 'SHARED', 'QUESTION_TAP', 'WHATSAPP_TAP']),
  utmSource: z.string().max(80).optional(),
  fbclid: z.string().max(500).optional(),
  ttclid: z.string().max(500).optional(),
  gclid: z.string().max(500).optional(),
  referrer: z.string().max(2000).optional(),
});
router.post('/:id/event', referralVisitLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = eventSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid request.' });
  const found = await recordShareEvent(req.params.id, req.visitorId!, parsed.data, req.hostname);
  if (!found) return res.status(404).json({ error: 'This teaching is not open yet.' });
  res.status(201).json({ ok: true });
}));

router.get('/:id/:kind(square|wide|card|full).jpg', asyncHandler(async (req, res) => {
  const kind = req.params.kind as 'square' | 'wide' | 'card' | 'full';
  const img = await shareImage(req.params.id, kind);
  if (!img) return res.status(404).type('text/plain').send('Not found');
  if ('bytes' in img) {
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    return res.type('image/jpeg').send(img.bytes);
  }
  res.redirect(302, `/${shippedPicture(img.date, img.dayNumber, kind === 'square' ? 'square' : 'wide')}`);
}));

export default router;
