import { describe, it, expect } from 'vitest';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { capToBlock, dayOfBlock } from '../lib/tokenProtocol';
import { GENESIS_PREV, chainView, forgetChainCheck, lastSealableBlock, sealDueBlocks, verifyChain } from '../lib/tokenSeal';

// The digital seals of the King's Token blocks: a block is sealed 8 days after its day, its rewards fingerprinted together
// with the seal of the block before it, so any change to a past reward breaks the chain; a sealed block takes no more rewards.
const at = (iso: string) => new Date(iso);
let n = 0;
async function reward(block: number, amount: number) {
  n += 1;
  const person = await prisma.person.create({ data: { name: `Earner ${n}`, whatsappNumber: `+2376690${String(n).padStart(5, '0')}` } });
  const entry = await prisma.tokenEntry.create({ data: { personId: person.id, kind: 'EARNED', reason: 'DAILY_READING', amount: new Prisma.Decimal(amount), blockNumber: block, createdAt: dayOfBlock(block) } });
  await prisma.tokenEntry.create({ data: { personId: null, kind: 'EARNED', reason: 'FOUNDATION_SHARE', amount: new Prisma.Decimal(amount * 30 / 70), sourceEntryId: entry.id, blockNumber: block, createdAt: dayOfBlock(block) } });
  return entry;
}

describe('the digital seals of the blocks', () => {
  it('seals a block 8 days after its day, chained to the block before, once', async () => {
    expect(lastSealableBlock(at('2026-12-08T10:00:00Z'))).toBeNull(); // block 8: nothing closed yet
    expect(lastSealableBlock(at('2026-12-09T10:00:00Z'))).toBe(1);
    await reward(1, 10);
    await reward(2, 6);
    expect(await sealDueBlocks(at('2026-12-10T10:00:00Z'))).toBe(2);
    expect(await sealDueBlocks(at('2026-12-10T10:00:00Z'))).toBe(0);
    const blocks = await prisma.tokenBlock.findMany({ orderBy: { number: 'asc' } });
    expect(blocks.map((b) => b.number)).toEqual([1, 2]);
    expect(blocks[0].prevHash).toBe(GENESIS_PREV);
    expect(blocks[1].prevHash).toBe(blocks[0].hash);
    expect(blocks[0]).toMatchObject({ entries: 2 });
    expect(blocks[0].hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await verifyChain()).toMatchObject({ sealed: 2, intact: true, brokenAt: null });
  });

  it('shows at once when a past reward is changed, added or removed', async () => {
    const e = await reward(1, 10);
    await reward(2, 6);
    await sealDueBlocks(at('2026-12-10T10:00:00Z'));
    await prisma.tokenEntry.update({ where: { id: e.id }, data: { amount: new Prisma.Decimal(1000) } });
    expect(await verifyChain()).toMatchObject({ intact: false, brokenAt: 1 });
    await prisma.tokenEntry.update({ where: { id: e.id }, data: { amount: new Prisma.Decimal(10) } });
    expect(await verifyChain()).toMatchObject({ intact: true });
    await reward(2, 1); // slipped into a sealed block
    expect(await verifyChain()).toMatchObject({ intact: false, brokenAt: 2 });
  });

  it('a sealed block takes no more rewards; an open one does', async () => {
    await reward(1, 10);
    await sealDueBlocks(at('2026-12-09T10:00:00Z'));
    expect(await prisma.$transaction((tx) => capToBlock(tx, 1, 5))).toBe(0);
    expect(await prisma.$transaction((tx) => capToBlock(tx, 2, 5))).toBe(5);
  });

  it('a member who leaves keeps their rewards in the chain (their name is not part of the seal)', async () => {
    const e = await reward(1, 10);
    await sealDueBlocks(at('2026-12-09T10:00:00Z'));
    const other = await prisma.person.create({ data: { name: 'Placeholder', whatsappNumber: 'deleted:x', erasedAt: new Date() } });
    await prisma.tokenEntry.update({ where: { id: e.id }, data: { personId: other.id } });
    expect(await verifyChain()).toMatchObject({ intact: true });
  });

  it('the Block Explorer shows the recent seals and when the next one comes', async () => {
    await reward(1, 10);
    await sealDueBlocks(at('2026-12-09T10:00:00Z'));
    forgetChainCheck();
    const view = await chainView(at('2026-12-09T10:00:00Z'));
    expect(view).toMatchObject({ sealed: 1, intact: true, nextSeal: { block: 2, on: dayOfBlock(10).toISOString() } });
    expect(view.recent[0]).toMatchObject({ number: 1, entries: 2 });
    expect(view.recent[0].total).toBeCloseTo(10 + 10 * 30 / 70, 5);
  });
});

describe('earlier rewards are brought in line with the 49 / 21 / 30 split', () => {
  it('turns the old treasury share into 16 for every 49 and creates the keeper pool and project shares, once, never in a sealed block', async () => {
    const { backfillShares } = await import('../lib/tokenShares');
    const open = await reward(2, 7); // old style: treasury 30 for every 70
    const sealedOne = await reward(1, 7);
    await sealDueBlocks(at('2026-12-09T10:00:00Z')); // block 1 sealed
    const r = await backfillShares();
    expect(r.updated).toBe(1);
    expect(r.created).toBe(6);
    const treasury = await prisma.tokenEntry.findFirstOrThrow({ where: { sourceEntryId: open.id } });
    expect(treasury.amount.toNumber()).toBeCloseTo(7 * 16 / 49, 5);
    const shares = await prisma.tokenEntry.findMany({ where: { shareOfEntryId: open.id } });
    expect(shares.map((s) => s.reason).sort()).toEqual(['ECOSYSTEM_SHARE', 'FOUNDER_SHARE', 'KEEPER_POOL_SHARE', 'LIQUIDITY_SHARE', 'PARTNERS_SHARE', 'TEAM_SHARE']);
    expect(shares.every((s) => s.blockNumber === 2)).toBe(true);
    // The sealed block is left as it was, and the chain still matches.
    expect(await prisma.tokenEntry.count({ where: { shareOfEntryId: sealedOne.id } })).toBe(0);
    expect(await verifyChain()).toMatchObject({ intact: true });
    expect(await backfillShares()).toEqual({ updated: 0, created: 0 });
  });
});
