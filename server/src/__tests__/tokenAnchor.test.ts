import { describe, it, expect } from 'vitest';
import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { dayOfBlock } from '../lib/tokenProtocol';
import { sealDueBlocks } from '../lib/tokenSeal';
import { anchorSeals, bitcoinHeightOf, proofFileOf, sealDigestOf, sealFileOf, walk } from '../lib/tokenAnchor';

// The seals go into Bitcoin through an OpenTimestamps calendar: first a "pending" answer, then, hours later, the path to a
// Bitcoin block. Here a pretend calendar answers the way the real ones do.
const at = (iso: string) => new Date(iso);
const varbytes = (b: Buffer) => Buffer.concat([Buffer.from([b.length]), b]);
const PENDING = Buffer.from('83dfe30d2ef90c8e', 'hex');
const BITCOIN = Buffer.from('0588960d73d71901', 'hex');
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest();

function pretendCalendar() {
  const nonce = Buffer.from('00112233445566778899aabbccddeeff', 'hex');
  const salt = Buffer.from('cafebabe', 'hex');
  const calls: string[] = [];
  const fetchFn = async (url: string, init?: { method?: string; body?: Uint8Array }) => {
    calls.push(`${init?.method ?? 'GET'} ${url}`);
    if (url.endsWith('/digest')) {
      const ops = Buffer.concat([Buffer.from([0xf0]), varbytes(nonce), Buffer.from([0x08]), Buffer.from([0x00]), PENDING, varbytes(Buffer.from('https://a.pool.opentimestamps.org', 'utf8'))]);
      return { ok: true, status: 200, arrayBuffer: async () => ops.buffer.slice(ops.byteOffset, ops.byteOffset + ops.length) };
    }
    if (url.includes('/timestamp/')) {
      const height = Buffer.from([0xc0, 0xa8, 0x35]); // 873,536 as a varuint
      const ops = Buffer.concat([Buffer.from([0xf1]), varbytes(salt), Buffer.from([0x08]), Buffer.from([0x00]), BITCOIN, varbytes(height)]);
      return { ok: true, status: 200, arrayBuffer: async () => ops.buffer.slice(ops.byteOffset, ops.byteOffset + ops.length) };
    }
    return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
  };
  return { fetchFn, calls, nonce, salt };
}

describe('the seals are put in Bitcoin (OpenTimestamps)', () => {
  it('sends each new seal once, then collects the Bitcoin proof after a few hours, and builds a proof file anyone can check', async () => {
    const person = await prisma.person.create({ data: { name: 'Anchor Earner', whatsappNumber: '+237669900001' } });
    await prisma.tokenEntry.create({ data: { personId: person.id, kind: 'EARNED', reason: 'DAILY_READING', amount: new Prisma.Decimal(10), blockNumber: 1, createdAt: dayOfBlock(1) } });
    await sealDueBlocks(at('2026-12-09T10:00:00Z'));
    const cal = pretendCalendar();

    expect(await anchorSeals(cal.fetchFn, at('2026-12-09T11:00:00Z'))).toEqual({ stamped: 1, confirmed: 0 });
    expect(await anchorSeals(cal.fetchFn, at('2026-12-09T11:30:00Z'))).toEqual({ stamped: 0, confirmed: 0 }); // too early to ask again
    const block = await prisma.tokenBlock.findUniqueOrThrow({ where: { number: 1 } });
    expect(block.otsCalendar).toBe('https://a.pool.opentimestamps.org');
    // The pending answer starts from the seal file's fingerprint.
    const digest = sealDigestOf(block);
    expect(digest.equals(sha(Buffer.from(sealFileOf(block), 'utf8')))).toBe(true);
    const end = walk(Buffer.from(block.otsPending!), digest);
    expect(end.commitment.equals(sha(Buffer.concat([digest, cal.nonce])))).toBe(true);

    expect(await anchorSeals(cal.fetchFn, at('2026-12-09T14:00:00Z'))).toEqual({ stamped: 0, confirmed: 1 });
    expect(cal.calls).toContain(`GET https://a.pool.opentimestamps.org/timestamp/${end.commitment.toString('hex')}`);
    const done = await prisma.tokenBlock.findUniqueOrThrow({ where: { number: 1 } });
    expect(done.otsBitcoinHeight).toBe(873536);
    expect(bitcoinHeightOf(Buffer.from(done.otsUpgrade!), end.commitment)).toBe(873536);

    // The proof file: OpenTimestamps header, SHA-256 of the seal file, then the path all the way to Bitcoin.
    const proof = proofFileOf(done)!;
    expect(proof.subarray(1, 15).toString('ascii')).toBe('OpenTimestamps');
    expect(proof.includes(digest)).toBe(true);
    expect(proof.includes(BITCOIN)).toBe(true);
    expect(proof.includes(PENDING)).toBe(false);
  });

  it('tries the next calendar when one does not answer', async () => {
    const person = await prisma.person.create({ data: { name: 'Anchor Earner 2', whatsappNumber: '+237669900002' } });
    await prisma.tokenEntry.create({ data: { personId: person.id, kind: 'EARNED', reason: 'DAILY_READING', amount: new Prisma.Decimal(5), blockNumber: 1, createdAt: dayOfBlock(1) } });
    await sealDueBlocks(at('2026-12-09T10:00:00Z'));
    const cal = pretendCalendar();
    let first = true;
    const flaky = async (url: string, init?: { method?: string; body?: Uint8Array }) => {
      if (first) {
        first = false;
        return { ok: false, status: 503, arrayBuffer: async () => new ArrayBuffer(0) };
      }
      return cal.fetchFn(url, init);
    };
    expect(await anchorSeals(flaky, at('2026-12-09T11:00:00Z'))).toEqual({ stamped: 1, confirmed: 0 });
    expect((await prisma.tokenBlock.findUniqueOrThrow({ where: { number: 1 } })).otsCalendar).toBe('https://b.pool.opentimestamps.org');
  });
});
