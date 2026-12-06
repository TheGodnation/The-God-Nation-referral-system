import crypto from 'crypto';
import { settleBlock } from './tokenSharing';
import { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { blockAt, dayOfBlock, round6 } from './tokenProtocol';

// ---------------------------------------------------------------------------
// The digital seal of the King's Token blocks (decided by the central admin on 3 December 2026), which makes the day-by-day
// record a real chain of blocks.
//
// A block stays open while rewards can still come into it: the answers to a day's teaching count in that day's block for
// 7 days. On the 8th day after its day the block is closed and sealed: every reward in it (each entry's id, reason, amount,
// moment and the reward it matches) is fingerprinted with SHA-256, and that fingerprint is fingerprinted again together with
// the seal of the block before it. Changing, adding or removing any past reward would change its block's fingerprint and
// break every seal after it, which the Block Explorer would show at once. A sealed block never takes another reward.
// ---------------------------------------------------------------------------

/** The seal before block 1. */
export const GENESIS_PREV = '0'.repeat(64);
/** A block is sealed this many days after its day (the 7 days of a teaching's answers, plus one). */
export const SEAL_AFTER_DAYS = 8;

const sha256 = (text: string) => crypto.createHash('sha256').update(text).digest('hex');

type Client = Prisma.TransactionClient | typeof prisma;

/** The rewards a block holds, in a fixed order, as the lines that are fingerprinted. */
async function blockLines(client: Client, block: number): Promise<{ lines: string[]; total: number }> {
  const rows = await client.tokenEntry.findMany({
    where: { blockNumber: block },
    select: { id: true, reason: true, amount: true, createdAt: true, sourceEntryId: true },
    orderBy: { id: 'asc' },
  });
  let total = 0;
  const lines = rows.map((r) => {
    const amount = r.amount.toNumber();
    total += amount;
    return `${r.id}|${r.reason}|${amount.toFixed(6)}|${r.createdAt.toISOString()}|${r.sourceEntryId ?? ''}`;
  });
  return { lines, total: round6(total) };
}

export function entriesHashOf(lines: string[]): string {
  return sha256(lines.join('\n'));
}

export function sealOf(block: number, prevHash: string, entriesHash: string, entries: number, total: number): string {
  return sha256(`${block}|${prevHash}|${entriesHash}|${entries}|${total.toFixed(6)}`);
}

/** The last block that may be sealed now (null when none yet). */
export function lastSealableBlock(now = new Date()): number | null {
  const today = blockAt(now);
  if (today === null) return null;
  const last = today - SEAL_AFTER_DAYS;
  return last >= 1 ? last : null;
}

/** Whether a block is already sealed (it then takes no more rewards). */
export async function isSealed(client: Client, block: number | null): Promise<boolean> {
  if (block === null) return false;
  return Boolean(await client.tokenBlock.findUnique({ where: { number: block }, select: { number: true } }));
}

/** Seals every closed block not yet sealed, in order. Safe to run on two servers at once. Returns how many were sealed. */
export async function sealDueBlocks(now = new Date()): Promise<number> {
  const last = lastSealableBlock(now);
  if (last === null) return 0;
  let sealed = 0;
  for (;;) {
    const done = await prisma.$transaction(async (tx) => {
      // One sealer at a time (and no reward can slip into a block while it is being sealed: rewards take the same block lock).
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(${BigInt(7_339_999_999)})::text AS locked`;
      const top = await tx.tokenBlock.findFirst({ orderBy: { number: 'desc' }, select: { number: true, hash: true } });
      const next = (top?.number ?? 0) + 1;
      if (next > last) return false;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(${BigInt(7_340_000_000 + next)})::text AS locked`;
      // A block past its limit is first shared out fairly among the activities (lib/tokenSharing.ts), then sealed for good.
      await settleBlock(tx, next);
      const { lines, total } = await blockLines(tx, next);
      const entriesHash = entriesHashOf(lines);
      const prevHash = top?.hash ?? GENESIS_PREV;
      const hash = sealOf(next, prevHash, entriesHash, lines.length, total);
      await tx.tokenBlock.create({ data: { number: next, day: dayOfBlock(next), entries: lines.length, total: new Prisma.Decimal(total), entriesHash, prevHash, hash } });
      return true;
    });
    if (!done) break;
    sealed += 1;
  }
  if (sealed > 0) console.log('[token-seal] blocks sealed', { sealed, upTo: last });
  return sealed;
}

export interface ChainCheck {
  sealed: number;
  /** True when every sealed block still matches its rewards and the seal before it. */
  intact: boolean;
  /** The first block that no longer matches, if any. */
  brokenAt: number | null;
  checkedAt: string;
}

/** Recomputes every seal from the rewards as they are now. */
export async function verifyChain(): Promise<ChainCheck> {
  const blocks = await prisma.tokenBlock.findMany({ orderBy: { number: 'asc' } });
  let prev = GENESIS_PREV;
  let brokenAt: number | null = null;
  for (const b of blocks) {
    const { lines, total } = await blockLines(prisma, b.number);
    const hash = sealOf(b.number, prev, entriesHashOf(lines), lines.length, total);
    if (b.prevHash !== prev || hash !== b.hash) {
      brokenAt = b.number;
      break;
    }
    prev = b.hash;
  }
  return { sealed: blocks.length, intact: brokenAt === null, brokenAt, checkedAt: new Date().toISOString() };
}

let cached: { at: number; check: ChainCheck } | null = null;
const CHECK_EVERY_MS = 10 * 60 * 1000;

/** The chain check, recomputed at most every 10 minutes. */
async function chainCheck(): Promise<ChainCheck> {
  if (cached && Date.now() - cached.at < CHECK_EVERY_MS) return cached.check;
  const check = await verifyChain();
  cached = { at: Date.now(), check };
  return check;
}

export function forgetChainCheck(): void {
  cached = null;
}

export interface ChainView extends ChainCheck {
  /** The most recent sealed blocks, newest first. */
  recent: { number: number; day: string; entries: number; total: number; hash: string; prevHash: string; bitcoin: 'NONE' | 'PENDING' | 'CONFIRMED'; bitcoinHeight: number | null }[];
  /** How many sealed blocks are confirmed in Bitcoin. */
  inBitcoin: number;
  /** When the next block will be sealed, and which. */
  nextSeal: { block: number; on: string } | null;
}

/** What the Block Explorer shows of the seals. */
export async function chainView(now = new Date()): Promise<ChainView> {
  const [check, recent, inBitcoin] = await Promise.all([
    chainCheck(),
    prisma.tokenBlock.findMany({ orderBy: { number: 'desc' }, take: 7, select: { number: true, day: true, entries: true, total: true, hash: true, prevHash: true, otsStampedAt: true, otsBitcoinHeight: true } }),
    prisma.tokenBlock.count({ where: { otsBitcoinHeight: { not: null } } }),
  ]);
  const nextBlock = (recent[0]?.number ?? 0) + 1;
  const today = blockAt(now);
  const nextSeal = today === null ? null : { block: nextBlock, on: dayOfBlock(nextBlock + SEAL_AFTER_DAYS).toISOString() };
  return {
    ...check,
    recent: recent.map((b) => ({
      number: b.number,
      day: b.day.toISOString(),
      entries: b.entries,
      total: round6(b.total.toNumber()),
      hash: b.hash,
      prevHash: b.prevHash,
      bitcoin: b.otsBitcoinHeight !== null ? ('CONFIRMED' as const) : b.otsStampedAt ? ('PENDING' as const) : ('NONE' as const),
      bitcoinHeight: b.otsBitcoinHeight,
    })),
    inBitcoin,
    nextSeal,
  };
}

/** Seals closed blocks now and then every hour. */
export function startTokenSealLoop(): void {
  const run = () => void sealDueBlocks().then((n) => (n > 0 ? forgetChainCheck() : undefined)).catch((err) => console.error('[token-seal] could not seal', err));
  run();
  setInterval(run, 60 * 60 * 1000).unref();
}
