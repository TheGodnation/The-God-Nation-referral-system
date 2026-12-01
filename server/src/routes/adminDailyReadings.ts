import { Router } from 'express';
import { requireAuth, requireRole } from '../lib/auth';
import { requireMember } from '../lib/memberAuth';
import { asyncHandler } from '../lib/asyncHandler';
import { isCentralAdminPerson } from '../lib/centralAdmin';
import { clearDailyImage, dailyImagesList, dailyRecordDay, dailyRecordsByMember, dailyRecordsOverview, DailyReadingError, setDailyImage } from '../lib/dailyReadings';

// The Dominion Clinic daily teaching records, for the central admin: each day (who read, who answered, scores, ratings and
// King's Tokens, and who has not read it yet) and each member's month. Read-only. The same in the admin dashboard and in the
// central admin's own profile.
function buildRouter() {
  const router = Router();
  router.get('/', asyncHandler(async (_req, res) => {
    res.json(await dailyRecordsOverview());
  }));
  router.get('/members', asyncHandler(async (_req, res) => {
    res.json(await dailyRecordsByMember());
  }));
  // The pictures each day is shared with: the ready-made one, or the central admin's own (one upload makes both sizes).
  router.get('/images', asyncHandler(async (_req, res) => {
    res.json(await dailyImagesList());
  }));
  router.put('/:id/image', asyncHandler(async (req, res) => {
    const m = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(typeof req.body?.image === 'string' ? req.body.image : '');
    if (!m) return res.status(400).json({ error: 'Choose a picture (JPEG, PNG or WebP).' });
    try {
      await setDailyImage(req.params.id, Buffer.from(m[2], 'base64'));
    } catch (err) {
      if (err instanceof DailyReadingError) return res.status(err.status).json({ error: err.message, code: err.code });
      throw err;
    }
    res.json({ ok: true });
  }));
  router.delete('/:id/image', asyncHandler(async (req, res) => {
    await clearDailyImage(req.params.id);
    res.json({ ok: true });
  }));
  router.get('/:id', asyncHandler(async (req, res) => {
    const day = await dailyRecordDay(req.params.id);
    if (!day) return res.status(404).json({ error: 'Day not found.' });
    res.json(day);
  }));
  return router;
}

export const adminDailyRecordsRoutes = (() => {
  const router = Router();
  router.use(requireAuth, requireRole('ADMIN'));
  router.use(buildRouter());
  return router;
})();

export const memberCentralDailyRecordsRoutes = (() => {
  const router = Router();
  router.use(requireMember);
  router.use(asyncHandler(async (req, res, next) => {
    if (!(await isCentralAdminPerson(req.member!.personId))) return res.status(403).json({ error: 'Forbidden.' });
    next();
  }));
  router.use(buildRouter());
  return router;
})();
