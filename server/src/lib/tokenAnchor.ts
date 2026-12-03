import crypto from 'crypto';
import { prisma } from './prisma';

// ---------------------------------------------------------------------------
// The public proof of the King's Token seals in Bitcoin (decided by the central admin on 3 December 2026), with OpenTimestamps,
// the free open standard for this.
//
// Each sealed block's seal is written in a small text file ("the seal of block N"); the SHA-256 of that file is sent to an
// OpenTimestamps calendar server, which gathers many such codes and writes one combined code into a Bitcoin transaction, usually
// within a few hours. Once Bitcoin has confirmed it, the calendar gives the rest of the proof. The proof file (.ots) and the seal
// file can then be checked by anyone, anywhere (for example on opentimestamps.org), without trusting us: not even we could change a
// past block without everyone seeing it.
//
// Only the small part of the OpenTimestamps format we need is written here: the calendars answer with a straight list of
// operations ending in a "pending" note, then, once in Bitcoin, with the rest of the path to a Bitcoin block.
// ---------------------------------------------------------------------------

export const CALENDARS = ['https://a.pool.opentimestamps.org', 'https://b.pool.opentimestamps.org', 'https://a.pool.eternitywall.com', 'https://ots.btc.catallaxy.com'];
/** A calendar is asked for the Bitcoin part of a proof only after this long. */
const UPGRADE_AFTER_MS = 2 * 60 * 60 * 1000;
const TIMEOUT_MS = 15_000;

const MAGIC = Buffer.concat([Buffer.from([0x00]), Buffer.from('OpenTimestamps', 'ascii'), Buffer.from([0x00, 0x00]), Buffer.from('Proof', 'ascii'), Buffer.from([0x00, 0xbf, 0x89, 0xe2, 0xe8, 0x84, 0xe8, 0x92, 0x94])]);
const PENDING_TAG = Buffer.from('83dfe30d2ef90c8e', 'hex');
const BITCOIN_TAG = Buffer.from('0588960d73d71901', 'hex');

/** The text file whose fingerprint is put in Bitcoin for a block. */
export function sealFileOf(block: { number: number; hash: string }): string {
  return `The God Nation · King's Token · block ${block.number}\nseal ${block.hash}\n`;
}
export function sealDigestOf(block: { number: number; hash: string }): Buffer {
  return crypto.createHash('sha256').update(sealFileOf(block), 'utf8').digest();
}

function varuint(n: number): Buffer {
  const out: number[] = [];
  do {
    let b = n & 0x7f;
    n = Math.floor(n / 128);
    if (n > 0) b |= 0x80;
    out.push(b);
  } while (n > 0);
  return Buffer.from(out);
}

class Reader {
  constructor(private buf: Buffer, public pos = 0) {}
  done() {
    return this.pos >= this.buf.length;
  }
  byte() {
    if (this.pos >= this.buf.length) throw new Error('ots: unexpected end');
    return this.buf[this.pos++];
  }
  bytes(n: number) {
    if (this.pos + n > this.buf.length) throw new Error('ots: unexpected end');
    const b = this.buf.subarray(this.pos, this.pos + n);
    this.pos += n;
    return b;
  }
  varuint() {
    let n = 0;
    let shift = 0;
    for (;;) {
      const b = this.byte();
      n += (b & 0x7f) * 2 ** shift;
      if (!(b & 0x80)) return n;
      shift += 7;
      if (shift > 49) throw new Error('ots: number too long');
    }
  }
  varbytes() {
    return this.bytes(this.varuint());
  }
}

/**
 * Walks a straight list of operations from `message`, until an attestation. Returns the message reached (the commitment), where
 * the attestation starts, and the attestation itself.
 */
export function walk(ops: Buffer, message: Buffer): { commitment: Buffer; attestationAt: number; tag: Buffer; payload: Buffer } {
  const r = new Reader(ops);
  let msg = message;
  for (;;) {
    const at = r.pos;
    const op = r.byte();
    if (op === 0x00) {
      const tag = Buffer.from(r.bytes(8));
      const payload = Buffer.from(r.varbytes());
      return { commitment: msg, attestationAt: at, tag, payload };
    }
    if (op === 0xff) throw new Error('ots: a fork is not expected here');
    if (op === 0xf0) msg = Buffer.concat([msg, r.varbytes()]);
    else if (op === 0xf1) msg = Buffer.concat([r.varbytes(), msg]);
    else if (op === 0x08) msg = crypto.createHash('sha256').update(msg).digest();
    else if (op === 0x03) msg = crypto.createHash('ripemd160').update(msg).digest();
    else if (op === 0x02) msg = crypto.createHash('sha1').update(msg).digest();
    else if (op === 0xf2) msg = Buffer.from(msg).reverse();
    else throw new Error(`ots: unknown operation 0x${op.toString(16)}`);
  }
}

/** The Bitcoin block height in an upgraded proof, if it has reached Bitcoin. */
export function bitcoinHeightOf(ops: Buffer, message: Buffer): number | null {
  try {
    const end = walk(ops, message);
    if (!end.tag.equals(BITCOIN_TAG)) return null;
    return new Reader(end.payload).varuint();
  } catch {
    return null;
  }
}

/** The proof file (.ots) of a block: the seal file's fingerprint, then the calendar's path (completed once in Bitcoin). */
export function proofFileOf(block: { number: number; hash: string; otsPending: Uint8Array | null; otsUpgrade: Uint8Array | null }): Buffer | null {
  if (!block.otsPending) return null;
  const pending = Buffer.from(block.otsPending);
  let timestamp = pending;
  if (block.otsUpgrade) {
    // The path up to the calendar's commitment, then the calendar's answer from there to Bitcoin.
    const end = walk(pending, sealDigestOf(block));
    timestamp = Buffer.concat([pending.subarray(0, end.attestationAt), Buffer.from(block.otsUpgrade)]);
  }
  return Buffer.concat([MAGIC, varuint(1), Buffer.from([0x08]), sealDigestOf(block), timestamp]);
}

type Fetch = (url: string, init?: { method?: string; body?: Uint8Array; headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer> }>;

async function call(fetchFn: Fetch, url: string, init?: { method?: string; body?: Uint8Array }): Promise<Buffer | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchFn(url, { ...init, headers: { Accept: 'application/vnd.opentimestamps.v1', 'User-Agent': 'king-token-anchor' }, signal: ctrl.signal });
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Sends the seals of sealed blocks not yet in Bitcoin to a calendar, and asks for the Bitcoin part of pending ones. */
export async function anchorSeals(fetchFn: Fetch = fetch as unknown as Fetch, now = new Date()): Promise<{ stamped: number; confirmed: number }> {
  let stamped = 0;
  let confirmed = 0;
  const unstamped = await prisma.tokenBlock.findMany({ where: { otsPending: null }, orderBy: { number: 'asc' }, take: 50 });
  for (const b of unstamped) {
    const digest = sealDigestOf(b);
    for (const calendar of CALENDARS) {
      const answer = await call(fetchFn, `${calendar}/digest`, { method: 'POST', body: digest });
      if (!answer) continue;
      try {
        const end = walk(answer, digest);
        if (!end.tag.equals(PENDING_TAG)) continue;
      } catch {
        continue;
      }
      await prisma.tokenBlock.update({ where: { number: b.number }, data: { otsCalendar: calendar, otsPending: answer, otsStampedAt: now } });
      stamped += 1;
      break;
    }
  }
  const pending = await prisma.tokenBlock.findMany({
    where: { otsPending: { not: null }, otsConfirmedAt: null, otsStampedAt: { lt: new Date(now.getTime() - UPGRADE_AFTER_MS) } },
    orderBy: { number: 'asc' },
    take: 50,
  });
  for (const b of pending) {
    try {
      const end = walk(Buffer.from(b.otsPending!), sealDigestOf(b));
      const calendar = end.payload.toString('utf8') || b.otsCalendar;
      if (!calendar?.startsWith('https://')) continue;
      const answer = await call(fetchFn, `${calendar.replace(/\/+$/, '')}/timestamp/${end.commitment.toString('hex')}`);
      if (!answer) continue;
      const height = bitcoinHeightOf(answer, end.commitment);
      if (height === null) continue;
      await prisma.tokenBlock.update({ where: { number: b.number }, data: { otsUpgrade: answer, otsBitcoinHeight: height, otsConfirmedAt: now } });
      confirmed += 1;
    } catch (err) {
      console.warn('[token-anchor] could not read a proof', { block: b.number, error: err instanceof Error ? err.message : String(err) });
    }
  }
  if (stamped + confirmed > 0) console.log('[token-anchor] seals in Bitcoin', { stamped, confirmed });
  return { stamped, confirmed };
}

/** Sends new seals and collects confirmations every hour. */
export function startTokenAnchorLoop(): void {
  const run = () => void anchorSeals().catch((err) => console.error('[token-anchor] failed', err));
  setTimeout(run, 60 * 1000).unref();
  setInterval(run, 60 * 60 * 1000).unref();
}
