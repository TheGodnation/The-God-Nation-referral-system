import { Router, type Response } from 'express';
import { asyncHandler } from '../lib/asyncHandler';
import { campaignsWithTotals, givingInstructions } from '../lib/giving';
import { GiftOrderError, giftRepresentatives } from '../lib/giftOrders';

// /api/give: the public support page, for anyone, with or without an account: how to give (the ministry's numbers), then the
// online representatives to write to on WhatsApp once they have given. The representative confirms once they have received it.
// Nothing here lists who gave.
const router = Router();

export function sendGiftError(res: Response, err: unknown) {
  if (err instanceof GiftOrderError) return res.status(err.status).json({ error: err.message });
  throw err;
}

router.get('/representatives', asyncHandler(async (req, res) => {
  const lang = req.query.lang === 'fr' ? 'fr' : 'en';
  const [representatives, campaigns, instructions] = await Promise.all([giftRepresentatives(null, lang), campaignsWithTotals(true), givingInstructions(lang)]);
  res.json({ instructions, representatives, campaigns });
}));

export default router;
