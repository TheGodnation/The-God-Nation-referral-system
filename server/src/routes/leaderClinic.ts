import { Router } from 'express';
import { requireAuth, requireRole } from '../lib/auth';
import { requireCsrf } from '../lib/csrf';
import { leadershipMutationLimiter } from '../lib/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { requireLinkedPerson } from '../lib/leadership';
import { leaderClinicStatus } from '../lib/clinic';

// Dominion Clinic for a leader: this month's book and how many of their people already have it. Sending it is the central
// admin's alone.
const router = Router();
router.use(requireAuth, requireRole('LEADER'), requireLinkedPerson);

router.get('/clinic', asyncHandler(async (req, res) => {
  res.json(await leaderClinicStatus(req.leaderPersonId!));
}));

// Only the central admin sends the monthly book now (decided on 3 December 2026): nobody can open it until he has sent it.
router.post('/clinic/send', leadershipMutationLimiter, requireCsrf, asyncHandler(async (_req, res) => {
  res.status(403).json({ error: 'Only the central admin sends the Dominion Clinic book.' });
}));

export default router;
