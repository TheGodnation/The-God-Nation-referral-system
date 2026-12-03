import { Router } from 'express';
import { requireMember } from '../lib/memberAuth';
import { asyncHandler } from '../lib/asyncHandler';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { memberTokenView, tokenRanking } from '../lib/tokens';
import { spendQuote } from '../lib/tokenSpend';
import { proofFileOf, sealFileOf } from '../lib/tokenAnchor';

// /api/member/tokens — the member's own King's Tokens: balance, history, the
// foundation's balance, and the rate now. Only the member's own data.
const router = Router();
router.use(requireMember);

router.get('/', asyncHandler(async (req, res) => {
  res.json(await memberTokenView(req.member!.personId));
}));

// Every member ranked by the tokens earned from studying (name and total only).
router.get('/ranking', asyncHandler(async (req, res) => {
  res.json(await tokenRanking(req.member!.personId));
}));

// What the member could use toward `count` books right now (nothing while spending is switched off).
router.get('/spend-quote', asyncHandler(async (req, res) => {
  const count = z.coerce.number().int().min(1).max(100).safeParse(req.query.count ?? 1);
  if (!count.success) return res.status(400).json({ error: 'count must be a whole number from 1 to 100.' });
  const settings = await prisma.settings.findUnique({ where: { id: 'singleton' }, select: { trainingBookPrice: true } });
  res.json(await spendQuote(req.member!.personId, settings?.trainingBookPrice ?? 1200, count.data));
}));

// A sealed block's seal file and its Bitcoin proof (OpenTimestamps), to check anywhere (for example on opentimestamps.org).
router.get('/blocks/:number/seal.txt', asyncHandler(async (req, res) => {
  const n = z.coerce.number().int().min(1).safeParse(req.params.number);
  const block = n.success ? await prisma.tokenBlock.findUnique({ where: { number: n.data } }) : null;
  if (!block) return res.status(404).json({ error: 'This block is not sealed yet.' });
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="king-token-block-${block.number}-seal.txt"`);
  res.send(sealFileOf(block));
}));

router.get('/blocks/:number/seal.txt.ots', asyncHandler(async (req, res) => {
  const n = z.coerce.number().int().min(1).safeParse(req.params.number);
  const block = n.success ? await prisma.tokenBlock.findUnique({ where: { number: n.data } }) : null;
  const proof = block ? proofFileOf(block) : null;
  if (!block || !proof) return res.status(404).json({ error: 'This block has no Bitcoin proof yet.' });
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="king-token-block-${block.number}-seal.txt.ots"`);
  res.send(proof);
}));

export default router;
