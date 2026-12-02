import { Router, type Response } from 'express';
import { z } from 'zod';
import { requireCsrf } from '../lib/csrf';
import { asyncHandler } from '../lib/asyncHandler';
import { giftStartLimiter } from '../lib/rateLimit';
import { GIFT_KINDS, campaignsWithTotals } from '../lib/giving';
import { GiftOrderError, giftRepresentatives, startVisitorGift, visitorGift } from '../lib/giftOrders';

// /api/give: the public giving page, for anyone, with or without an account. A visitor chooses one of the online
// representatives and gives a name and a WhatsApp number; the representative tells them how to give and confirms when the gift
// has reached the ministry. Nothing here lists who gave.
const router = Router();

export function sendGiftError(res: Response, err: unknown) {
  if (err instanceof GiftOrderError) return res.status(err.status).json({ error: err.message });
  throw err;
}

router.get('/representatives', asyncHandler(async (_req, res) => {
  const [representatives, campaigns] = await Promise.all([giftRepresentatives(), campaignsWithTotals(true)]);
  res.json({ representatives, campaigns });
}));

const startSchema = z.object({
  agentId: z.string().min(1),
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(6).max(30),
  amount: z.number().int().nullable().optional(),
  kind: z.enum(GIFT_KINDS as [string, ...string[]]).optional(),
  campaignId: z.string().min(1).nullable().optional(),
  anonymous: z.boolean().optional(),
  language: z.enum(['en', 'fr']).optional(),
  // A field people never see: a bot that fills it in is told "thank you" and nothing happens.
  website: z.string().max(200).optional().or(z.literal('')),
});

router.post('/orders', giftStartLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = startSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Please give your name and your WhatsApp number.' });
  const d = parsed.data;
  if (d.website) return res.status(201).json({ ok: true });
  try {
    const order = await startVisitorGift({
      agentId: d.agentId,
      name: d.name,
      phone: d.phone,
      amount: d.amount ?? null,
      kind: d.kind as (typeof GIFT_KINDS)[number] | undefined,
      campaignId: d.campaignId ?? null,
      anonymous: d.anonymous,
      language: d.language === 'fr' ? 'fr' : 'en',
    });
    res.status(201).json({ code: order.code, token: order.visitorToken, agentName: order.agentName, whatsappUrl: order.whatsappUrl });
  } catch (err) {
    sendGiftError(res, err);
  }
}));

router.get('/orders/:token', asyncHandler(async (req, res) => {
  const order = await visitorGift(String(req.params.token));
  if (!order) return res.status(404).json({ error: 'Gift not found.' });
  res.json(order);
}));

export default router;
