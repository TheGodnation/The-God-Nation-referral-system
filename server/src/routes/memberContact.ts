import { Router } from 'express';
import { requireMember } from '../lib/memberAuth';
import { requireCsrf } from '../lib/csrf';
import { asyncHandler } from '../lib/asyncHandler';
import { socialMutationLimiter } from '../lib/rateLimit';
import { isCentralAdminPerson } from '../lib/centralAdmin';
import { contactMessagesList, markContactAnswered, openLeadershipChat } from '../lib/contactLeadership';

// /api/member/contact — "Contact The God Nation leadership team" inside the app: a member's private chat with the founder,
// and, for the founder, the messages visitors sent from the Contact page.
const router = Router();

// POST /leadership-chat — opens (or creates) the member's private chat with the leadership team.
router.post('/leadership-chat', socialMutationLimiter, requireCsrf, requireMember, asyncHandler(async (req, res) => {
  const r = await openLeadershipChat(req.member!.personId);
  if ('error' in r) {
    const status = r.error === 'BLOCKED' ? 403 : r.error === 'SELF' ? 400 : 404;
    return res.status(status).json({ error: r.error === 'SELF' ? 'You are the leadership team.' : 'The leadership chat is not available right now.', code: r.error });
  }
  res.json(r);
}));

// GET /messages — the visitors' messages (central admin only).
router.get('/messages', requireMember, asyncHandler(async (req, res) => {
  if (!(await isCentralAdminPerson(req.member!.personId))) return res.status(403).json({ error: 'Only the leadership team can see these messages.' });
  res.json(await contactMessagesList());
}));

// POST /messages/:id/answered {answered?: boolean} — mark a visitor's message answered (or back to waiting).
router.post('/messages/:id/answered', socialMutationLimiter, requireCsrf, requireMember, asyncHandler(async (req, res) => {
  const personId = req.member!.personId;
  if (!(await isCentralAdminPerson(personId))) return res.status(403).json({ error: 'Only the leadership team can do this.' });
  const ok = await markContactAnswered(req.params.id, personId, req.body?.answered !== false);
  if (!ok) return res.status(404).json({ error: 'Not found.' });
  res.json(await contactMessagesList());
}));

export default router;
