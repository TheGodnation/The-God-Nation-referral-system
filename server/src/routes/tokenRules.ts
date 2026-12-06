import { Router } from 'express';
import { protocolStatus } from '../lib/tokenProtocol';
import { spendSettings } from '../lib/tokenSpend';
import { ACTIVITY_SHARES } from '../lib/tokenSharing';
import { asyncHandler } from '../lib/asyncHandler';

// GET /api/token-rules — the King's Token rules as they stand today (open to everyone, for the "King's Tokens" explanation page
// that every mention of King's Tokens opens): what each activity earns in today's block, the day's limit and how it is shared,
// the next halving, and whether tokens can pay toward books.
const router = Router();
router.get('/', asyncHandler(async (_req, res) => {
  const spend = await spendSettings();
  res.set('Cache-Control', 'public, max-age=300');
  res.json({ ...protocolStatus(), shares: ACTIVITY_SHARES, spendEnabled: spend.enabled });
}));
export default router;
