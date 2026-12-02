import { Router } from 'express';
import { z } from 'zod';
import { requireMember } from '../lib/memberAuth';
import { requireCsrf } from '../lib/csrf';
import { asyncHandler } from '../lib/asyncHandler';
import { messageSendLimiter, socialMutationLimiter } from '../lib/rateLimit';
import { GIFT_KINDS, campaignsWithTotals } from '../lib/giving';
import { cancelGift, giftDesk, giftOrderFor, giftRepresentatives, giftsWaiting, markGiftReceived, myGiftOrders, postGiftMessage, recordSupport, startMemberGift } from '../lib/giftOrders';
import { givingInstructions } from '../lib/giving';
import { sendGiftError } from './give';

// /api/member/gift-orders: giving through a representative from the app (with a chat in the app, and WhatsApp), and the
// representative's gift desk (the central admin sees every representative's gifts).
const router = Router();
router.use(requireMember);

router.get('/representatives', asyncHandler(async (req, res) => {
  const lang = req.member!.preferredLanguage === 'fr' ? 'fr' : 'en';
  const [representatives, campaigns, mine, instructions] = await Promise.all([giftRepresentatives(req.member!.personId), campaignsWithTotals(true), myGiftOrders(req.member!.personId), givingInstructions(lang)]);
  res.json({ instructions, representatives, campaigns, mine });
}));

router.get('/desk', asyncHandler(async (req, res) => {
  res.json(await giftDesk(req.member!.personId));
}));

router.get('/waiting', asyncHandler(async (req, res) => {
  res.json({ waiting: await giftsWaiting(req.member!.personId) });
}));

const startSchema = z.object({
  agentId: z.string().min(1),
  amount: z.number().int().nullable().optional(),
  kind: z.enum(GIFT_KINDS as [string, ...string[]]).optional(),
  campaignId: z.string().min(1).nullable().optional(),
  anonymous: z.boolean().optional(),
});

router.post('/', socialMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = startSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Choose a representative.' });
  try {
    const order = await startMemberGift(req.member!.personId, {
      agentId: parsed.data.agentId,
      amount: parsed.data.amount ?? null,
      kind: parsed.data.kind as (typeof GIFT_KINDS)[number] | undefined,
      campaignId: parsed.data.campaignId ?? null,
      anonymous: parsed.data.anonymous,
      language: req.member!.preferredLanguage === 'fr' ? 'fr' : 'en',
    });
    res.status(201).json({ id: order.id, code: order.code, whatsappUrl: order.whatsappUrl });
  } catch (err) {
    sendGiftError(res, err);
  }
}));

router.get('/:id', asyncHandler(async (req, res) => {
  try {
    res.json(await giftOrderFor(req.member!.personId, String(req.params.id)));
  } catch (err) {
    sendGiftError(res, err);
  }
}));

router.post('/:id/messages', messageSendLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const body = z.object({ body: z.string().trim().min(1).max(2000) }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: 'Write a message.' });
  try {
    res.json(await postGiftMessage(req.member!.personId, String(req.params.id), body.data.body));
  } catch (err) {
    sendGiftError(res, err);
  }
}));

// A representative records support a visitor told them about on WhatsApp: recorded at once as received.
const recordSchema = z.object({
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(30).optional(),
  amount: z.number().int(),
  kind: z.enum(GIFT_KINDS as [string, ...string[]]).optional(),
  campaignId: z.string().min(1).nullable().optional(),
  reference: z.string().trim().max(100).optional(),
});

router.post('/record', socialMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = recordSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Give the name and the amount received.' });
  try {
    res.status(201).json(await recordSupport(req.member!.personId, { ...parsed.data, kind: parsed.data.kind as (typeof GIFT_KINDS)[number] | undefined }));
  } catch (err) {
    sendGiftError(res, err);
  }
}));

router.post('/:id/received', socialMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const body = z
    .object({ amount: z.number().int(), reference: z.string().trim().max(100).optional(), kind: z.enum(GIFT_KINDS as [string, ...string[]]).optional(), campaignId: z.string().min(1).nullable().optional() })
    .safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: 'Give the amount that was received.' });
  try {
    res.json(
      await markGiftReceived(req.member!.personId, String(req.params.id), body.data.amount, body.data.reference ?? null, {
        kind: body.data.kind as (typeof GIFT_KINDS)[number] | undefined,
        campaignId: body.data.campaignId ?? null,
      }),
    );
  } catch (err) {
    sendGiftError(res, err);
  }
}));

router.post('/:id/cancel', socialMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  try {
    res.json(await cancelGift(req.member!.personId, String(req.params.id)));
  } catch (err) {
    sendGiftError(res, err);
  }
}));

export default router;
