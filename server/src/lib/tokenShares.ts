import { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { MEMBER_REASONS, round6 } from './tokenProtocol';
import { isSealed } from './tokenSeal';

// ---------------------------------------------------------------------------
// The shares created with every member reward (decided by the central admin on 3 December 2026).
//
// Of every 100 King's Tokens created, 70 go to the community: 49 to the member for their faithfulness, 16 to the general
// treasury and 5 to the Faithful Keeper pool (which opens in December 2028 to reward members who lock their tokens). The other
// 30 support the project: 10 to the founder, 5 to the development team, 5 to future contracts and partners, 5 to ecosystem
// development and 5 to a liquidity reserve. Nothing is created in advance: each share is created at the moment a member earns,
// in the same block, so the split is exactly 49 / 21 / 30 at every moment. (The treasury and the keeper pool together are the
// same 30 for every 70 members earn that the community was told about.)
//
// Release (decided by the central admin on 3 December 2026, replacing the earlier "4 years, day by day"): everyone who can
// release tokens goes at the same pace. The general treasury, the founder and the development team are fully locked until
// 1 December 2030; from then, at most 5% of each share can be released per month, the same pace as members, and whatever is
// not released stays locked. The treasury is only ever spent by decision for the community. The liquidity reserve can only be
// used to open the exchange pool, all at once on the day of listing, and that pool is then itself locked for years. The keeper
// pool is locked until it opens (December 2028) and is only paid out as Keeper bonuses. The partners' and ecosystem shares are
// not locked; every payment from them is published.
// ---------------------------------------------------------------------------

export const MEMBER_PARTS = 49;
export const KEEPER_POOL_OPENS = new Date('2028-11-30T23:00:00Z'); // 1 December 2028, midnight in Cameroon
/** 1 December 2030, midnight in Cameroon: nothing of the treasury, founder or team shares opens before. */
export const RELEASE_STARTS = new Date('2030-11-30T23:00:00Z');
/** From then, the most of each of those shares that can be released per month (the members' pace too). */
export const MONTHLY_RELEASE_PERCENT = 5;

export type ShareReason = 'FOUNDATION_SHARE' | 'KEEPER_POOL_SHARE' | 'FOUNDER_SHARE' | 'TEAM_SHARE' | 'PARTNERS_SHARE' | 'ECOSYSTEM_SHARE' | 'LIQUIDITY_SHARE';

/** RELEASE: locked until 1 December 2030, then 5% a month. KEEPER: until the keeper pool opens. LISTING: only for the exchange pool. */
export type ShareLock = 'RELEASE' | 'KEEPER' | 'LISTING' | null;

export const SHARES: { reason: ShareReason; parts: number; lock: ShareLock; side: 'community' | 'project' }[] = [
  { reason: 'FOUNDATION_SHARE', parts: 16, lock: 'RELEASE', side: 'community' },
  { reason: 'KEEPER_POOL_SHARE', parts: 5, lock: 'KEEPER', side: 'community' },
  { reason: 'FOUNDER_SHARE', parts: 10, lock: 'RELEASE', side: 'project' },
  { reason: 'TEAM_SHARE', parts: 5, lock: 'RELEASE', side: 'project' },
  { reason: 'PARTNERS_SHARE', parts: 5, lock: null, side: 'project' },
  { reason: 'ECOSYSTEM_SHARE', parts: 5, lock: null, side: 'project' },
  { reason: 'LIQUIDITY_SHARE', parts: 5, lock: 'LISTING', side: 'project' },
];
export const SHARE_REASONS: ShareReason[] = SHARES.map((s) => s.reason);
/** Everything created by Faithfulness Mining: the members' rewards and every share created with them. */
export const MINED_REASONS = [...MEMBER_REASONS, ...SHARE_REASONS] as const;

/** A share of a member reward. */
export function shareOf(memberTokens: number, parts: number): number {
  return round6((memberTokens * parts) / MEMBER_PARTS);
}

/** The general treasury's share of a member reward (16 for every 49). */
export function treasuryShareOf(memberTokens: number): number {
  return shareOf(memberTokens, 16);
}

/** The earliest moment any of a share can open. The liquidity reserve has no date: it opens only for the listing. */
function lockFor(lock: ShareLock): Date | null {
  if (lock === 'RELEASE') return RELEASE_STARTS;
  if (lock === 'KEEPER') return KEEPER_POOL_OPENS;
  return null;
}

/** Creates every share of a member reward, in the reward's block and at its moment. Returns the treasury's share. */
export async function createShares(
  tx: Prisma.TransactionClient,
  reward: { id: string; amount: number; createdAt: Date; blockNumber: number | null; assessmentId?: string | null },
): Promise<number> {
  let treasury = 0;
  for (const s of SHARES) {
    const amount = shareOf(reward.amount, s.parts);
    if (amount <= 0) continue;
    if (s.reason === 'FOUNDATION_SHARE') treasury = amount;
    await tx.tokenEntry.create({
      data: {
        personId: null,
        kind: 'EARNED',
        reason: s.reason,
        amount: new Prisma.Decimal(amount),
        assessmentId: reward.assessmentId ?? null,
        ...(s.reason === 'FOUNDATION_SHARE' ? { sourceEntryId: reward.id } : { shareOfEntryId: reward.id }),
        lockedUntil: lockFor(s.lock),
        blockNumber: reward.blockNumber,
        createdAt: reward.createdAt,
      },
    });
  }
  return treasury;
}

/**
 * Brings the rewards earned before the split (from the start) in line with it, once: the treasury's share becomes 16 for every
 * 49, and the keeper pool and project shares are created in the same block and at the same moment. Rewards in a sealed block are
 * never touched. Safe to run again.
 */
export async function backfillShares(): Promise<{ updated: number; created: number }> {
  const rewards = await prisma.tokenEntry.findMany({
    where: { reason: { in: MEMBER_REASONS }, kind: 'EARNED' },
    select: { id: true, amount: true, createdAt: true, blockNumber: true, assessmentId: true },
  });
  let updated = 0;
  let created = 0;
  for (const r of rewards) {
    if (await isSealed(prisma, r.blockNumber)) continue;
    const amount = r.amount.toNumber();
    await prisma.$transaction(async (tx) => {
      const existing = await tx.tokenEntry.findMany({
        where: { OR: [{ sourceEntryId: r.id, reason: 'FOUNDATION_SHARE' }, { shareOfEntryId: r.id }] },
        select: { id: true, reason: true, amount: true },
      });
      for (const s of SHARES) {
        const want = shareOf(amount, s.parts);
        const have = existing.find((e) => e.reason === s.reason);
        if (have) {
          if (Math.abs(have.amount.toNumber() - want) > 0.0000005) {
            await tx.tokenEntry.update({ where: { id: have.id }, data: { amount: new Prisma.Decimal(want) } });
            updated += 1;
          }
          continue;
        }
        if (want <= 0) continue;
        await tx.tokenEntry.create({
          data: {
            personId: null,
            kind: 'EARNED',
            reason: s.reason,
            amount: new Prisma.Decimal(want),
            assessmentId: r.assessmentId,
            ...(s.reason === 'FOUNDATION_SHARE' ? { sourceEntryId: r.id } : { shareOfEntryId: r.id }),
            lockedUntil: lockFor(s.lock),
            blockNumber: r.blockNumber,
            createdAt: r.createdAt,
          },
        });
        created += 1;
      }
    });
  }
  if (updated + created > 0) console.log('[token-shares] earlier rewards brought in line with the 49 / 21 / 30 split', { updated, created });
  return { updated, created };
}

export interface AllocationRow {
  reason: ShareReason;
  side: 'community' | 'project';
  /** Out of every 100 tokens created. */
  percent: number;
  total: number;
  /** How it is locked: until 1 December 2030 then 5% a month, until the keeper pool opens, only for the listing, or not at all. */
  lock: ShareLock;
  /** The part of it still locked now. */
  locked: number;
  /** The first day any of it opens (the oldest share's lock), if locked. */
  firstUnlock: string | null;
}

/** What each share holds, for the Block Explorer (everyone sees it) and the central admin. */
export async function allocations(now = new Date()): Promise<{ members: number; rows: AllocationRow[] }> {
  const [members, totals, locked, firsts] = await Promise.all([
    prisma.tokenEntry.aggregate({ where: { reason: { in: MEMBER_REASONS }, kind: 'EARNED' }, _sum: { amount: true } }),
    prisma.tokenEntry.groupBy({ by: ['reason'], where: { reason: { in: SHARE_REASONS }, kind: 'EARNED' }, _sum: { amount: true } }),
    prisma.tokenEntry.groupBy({ by: ['reason'], where: { reason: { in: SHARE_REASONS }, kind: 'EARNED', lockedUntil: { gt: now } }, _sum: { amount: true } }),
    prisma.tokenEntry.groupBy({ by: ['reason'], where: { reason: { in: SHARE_REASONS }, kind: 'EARNED', lockedUntil: { not: null } }, _min: { lockedUntil: true } }),
  ]);
  const sumOf = (rows: { reason: string; _sum: { amount: Prisma.Decimal | null } }[], reason: string) => round6(rows.find((r) => r.reason === reason)?._sum.amount?.toNumber() ?? 0);
  return {
    members: round6(members._sum.amount?.toNumber() ?? 0),
    rows: SHARES.map((s) => ({
      reason: s.reason,
      side: s.side,
      percent: s.parts,
      total: sumOf(totals, s.reason),
      lock: s.lock,
      // The liquidity reserve stays locked until the listing.
      locked: s.lock === 'LISTING' ? sumOf(totals, s.reason) : sumOf(locked, s.reason),
      firstUnlock: firsts.find((f) => f.reason === s.reason)?._min.lockedUntil?.toISOString() ?? null,
    })),
  };
}
