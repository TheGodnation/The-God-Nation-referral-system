import { Router } from 'express';
import { protocolStatus } from '../lib/tokenProtocol';

// GET /api/token-rules — the King's Token rules as they stand today (open to everyone, for the "King's Tokens" explanation page
// that every mention of King's Tokens opens): what each activity earns in today's block, the day's limit and the next halving.
const router = Router();
router.get('/', (_req, res) => {
  res.set('Cache-Control', 'public, max-age=300');
  res.json(protocolStatus());
});
export default router;
