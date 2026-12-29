import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { pipeline } from 'stream/promises';
import { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { getObjectStream, isStorageConfigured, putObject } from './storage';
import { ffmpegAvailable, runFfmpeg } from './prayerMixServer';

// Voice recordings that not every phone can play (Opus sound, inside MP4 or WebM: what many Android phones record) are converted on
// the server into AAC in MP4, which every phone plays (the founder, 28 December 2026). Newest first, one at a time, gently. The
// original file is kept in storage and written down in AudioConversion; nothing is ever removed here.

/** The parts an MP4 file is made of, in order, with each track number: what is logged for a file that cannot be opened (never its sound). */
export function mp4Parts(b: Buffer, start = 0, end = b.length, out: string[] = []): string[] {
  const inside = new Set(['moov', 'trak', 'moof', 'traf', 'mvex']);
  for (let i = start; i + 8 <= end && out.length < 24; ) {
    let size = b.readUInt32BE(i);
    const type = b.toString('latin1', i + 4, i + 8).replace(/[^a-zA-Z0-9]/g, '?');
    if (size === 0) size = end - i;
    if (size < 8) {
      out.push(`bad(${type},${size})`);
      break;
    }
    const whole = i + size <= end;
    if (type === 'tfhd' && i + 16 <= end) out.push(`tfhd:${b.readUInt32BE(i + 12)}`);
    else if (type === 'tkhd' && i + 24 <= end) out.push(`tkhd:${b.readUInt32BE(i + (b[i + 8] === 1 ? 28 : 20))}`);
    else out.push(whole ? type : `${type}(cut)`);
    if (inside.has(type)) mp4Parts(b, i + 8, Math.min(end, i + size), out);
    i += size;
  }
  return out;
}

/**
 * Some Android phones' MP4 recorder saves a piece of sound in front of the file's opening part (ftyp, moov), and then nothing can open
 * the file (seen on recordings of December 2026). Put back in order: the opening, that piece, then the rest. Null when the file is not so.
 */
export function openingFirst(b: Buffer): Buffer | null {
  const boxes: { type: string; start: number; end: number }[] = [];
  for (let i = 0; i + 8 <= b.length && boxes.length < 200; ) {
    const size = b.readUInt32BE(i);
    if (size < 8) break;
    boxes.push({ type: b.toString('latin1', i + 4, i + 8), start: i, end: Math.min(b.length, i + size) });
    i += size;
  }
  const opening = boxes.find((x) => x.type === 'ftyp');
  const moov = boxes.find((x) => x.type === 'moov');
  if (!opening || !moov || opening.start === 0 || moov.start < opening.start) return null;
  return Buffer.concat([b.subarray(opening.start, moov.end), b.subarray(0, opening.start), b.subarray(moov.end)]);
}

export type AudioSource = 'GROUP' | 'PRIVATE' | 'SHARING_EN' | 'SHARING_FR' | 'WORD_EN' | 'WORD_FR';

interface Candidate {
  source: AudioSource;
  rowId: string;
  key: string;
  mime: string;
}

const MAX_TRIES = 3;
/** A recording that could not be converted is tried again after this long (storage may have been out of reach). */
const RETRY_AFTER_MS = 60 * 60 * 1000;
/** A recording is left alone for this long after it arrived (it is being posted, and the sender's phone is showing it). */
const SETTLE_MS = 2 * 60 * 1000;
const IDLE_MS = 2 * 60 * 1000;
const BETWEEN_MS = 1500;

/** The newest recording not yet looked at, or null. */
async function nextCandidate(now: Date): Promise<Candidate | null> {
  const before = new Date(now.getTime() - SETTLE_MS);
  const retryBefore = new Date(now.getTime() - RETRY_AFTER_MS);
  const seen = (key: Prisma.Sql) =>
    Prisma.sql`NOT EXISTS (SELECT 1 FROM "AudioConversion" c WHERE c."currentKey" = ${key} AND (c."status" <> 'FAILED' OR c."tries" >= ${MAX_TRIES} OR c."createdAt" > ${retryBefore}))`;
  const rows = await prisma.$queryRaw<(Candidate & { at: Date })[]>(Prisma.sql`
    (SELECT 'GROUP' AS source, a."id" AS "rowId", a."storageKey" AS key, a."mimeType" AS mime, a."createdAt" AS at FROM "MessageAttachment" a
      WHERE a."mimeType" LIKE 'audio/%' AND a."createdAt" < ${before} AND ${seen(Prisma.sql`a."storageKey"`)} ORDER BY a."createdAt" DESC LIMIT 1)
    UNION ALL
    (SELECT 'PRIVATE', a."id", a."storageKey", a."mimeType", a."createdAt" FROM "PrivateMessageAttachment" a
      WHERE a."mimeType" LIKE 'audio/%' AND a."createdAt" < ${before} AND ${seen(Prisma.sql`a."storageKey"`)} ORDER BY a."createdAt" DESC LIMIT 1)
    UNION ALL
    (SELECT 'SHARING_EN', s."id", s."enKey", s."enMime", s."createdAt" FROM "GatheringSharing" s
      WHERE s."enKey" IS NOT NULL AND s."enMime" LIKE 'audio/%' AND s."createdAt" < ${before} AND ${seen(Prisma.sql`s."enKey"`)} ORDER BY s."createdAt" DESC LIMIT 1)
    UNION ALL
    (SELECT 'SHARING_FR', s."id", s."frKey", s."frMime", s."createdAt" FROM "GatheringSharing" s
      WHERE s."frKey" IS NOT NULL AND s."frMime" LIKE 'audio/%' AND s."createdAt" < ${before} AND ${seen(Prisma.sql`s."frKey"`)} ORDER BY s."createdAt" DESC LIMIT 1)
    UNION ALL
    (SELECT 'WORD_EN', w."id", w."enKey", w."enMime", w."createdAt" FROM "GatheringWord" w
      WHERE w."enKey" IS NOT NULL AND w."enMime" LIKE 'audio/%' AND w."createdAt" < ${before} AND ${seen(Prisma.sql`w."enKey"`)} ORDER BY w."createdAt" DESC LIMIT 1)
    UNION ALL
    (SELECT 'WORD_FR', w."id", w."frKey", w."frMime", w."createdAt" FROM "GatheringWord" w
      WHERE w."frKey" IS NOT NULL AND w."frMime" LIKE 'audio/%' AND w."createdAt" < ${before} AND ${seen(Prisma.sql`w."frKey"`)} ORDER BY w."createdAt" DESC LIMIT 1)
    ORDER BY at DESC LIMIT 1`);
  return rows[0] ?? null;
}

async function record(c: Candidate, status: 'DONE' | 'SKIPPED' | 'FAILED', more: { currentKey?: string; rowId?: string; detail?: string; now?: Date } = {}): Promise<void> {
  const data = { source: c.source, rowId: more.rowId ?? c.rowId, oldRowId: more.rowId && more.rowId !== c.rowId ? c.rowId : null, currentKey: more.currentKey ?? c.key, originalMime: c.mime, status, detail: more.detail?.slice(0, 300) ?? null, createdAt: more.now ?? new Date() };
  await prisma.audioConversion.upsert({ where: { originalKey: c.key }, create: { ...data, originalKey: c.key }, update: { ...data, tries: { increment: 1 } } });
}

/** Points the recording's row at the new file, only if it still holds the old one. Returns the row's id afterwards, or null. */
async function swap(c: Candidate, key: string, bytes: number): Promise<string | null> {
  if (c.source === 'GROUP' || c.source === 'PRIVATE') {
    // A new id, so that a phone that kept the old file fetches the new one.
    const id = crypto.randomUUID();
    const where = { id: c.rowId, storageKey: c.key };
    const row = c.source === 'GROUP' ? await prisma.messageAttachment.findFirst({ where, select: { originalFilename: true } }) : await prisma.privateMessageAttachment.findFirst({ where, select: { originalFilename: true } });
    if (!row) return null;
    const args = { where, data: { id, storageKey: key, mimeType: 'audio/mp4', byteSize: bytes, originalFilename: `${row.originalFilename.replace(/\.[A-Za-z0-9]{1,5}$/, '')}.m4a` } };
    const done = c.source === 'GROUP' ? await prisma.messageAttachment.updateMany(args) : await prisma.privateMessageAttachment.updateMany(args);
    return done.count === 1 ? id : null;
  }
  const lang = c.source.endsWith('_EN') ? 'en' : 'fr';
  const data = { [`${lang}Key`]: key, [`${lang}Mime`]: 'audio/mp4', [`${lang}Bytes`]: bytes };
  const where = { id: c.rowId, [`${lang}Key`]: c.key };
  const done = c.source.startsWith('SHARING') ? await prisma.gatheringSharing.updateMany({ where, data }) : await prisma.gatheringWord.updateMany({ where, data });
  return done.count === 1 ? c.rowId : null;
}

/** Looks at the next recording and converts it if some phones could not play it. Returns false when there is nothing left to look at. */
export async function convertNextAudio(now = new Date()): Promise<boolean> {
  const c = await nextCandidate(now);
  if (!c) return false;
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'audio-'));
  let made = '';
  try {
    const file = await getObjectStream({ storageKey: c.key });
    if (!file) {
      await record(c, 'SKIPPED', { detail: 'file not in storage' });
      return true;
    }
    const input = path.join(dir, 'in');
    await pipeline(file.body, fs.createWriteStream(input));
    made = input;
    const inOrder = openingFirst(await fs.promises.readFile(input));
    if (inOrder) await fs.promises.writeFile(input, inOrder);
    const probe = await runFfmpeg(['-hide_banner', '-nostdin', '-i', input, '-t', '0.1', '-f', 'null', '-']);
    const container = /Input #0, ([^ ]+),/.exec(probe.stderr)?.[1] ?? '';
    const codec = /Audio: (\w+)/.exec(probe.stderr)?.[1] ?? '';
    // A file that had to be put in order is always written anew: the stored one still cannot be opened.
    if (!inOrder && ((codec === 'aac' && container.includes('mp4')) || codec === 'mp3')) {
      await record(c, 'SKIPPED', { detail: `already plays everywhere (${codec})` });
      return true;
    }
    const output = path.join(dir, 'out.m4a');
    await runFfmpeg(['-hide_banner', '-nostdin', '-y', '-i', input, '-vn', '-c:a', 'aac', '-b:a', '64k', '-ac', '1', '-movflags', '+faststart', output]);
    const body = await fs.promises.readFile(output);
    const key = `${c.key.slice(0, c.key.lastIndexOf('/') + 1)}${crypto.randomUUID()}`;
    await putObject({ storageKey: key, body, mimeType: 'audio/mp4' });
    const rowId = await swap(c, key, body.length);
    if (!rowId) return true; // changed or removed meanwhile: looked at again as it now is
    await record(c, 'DONE', { currentKey: key, rowId, detail: `${codec} -> aac, ${body.length} bytes` });
    console.log(`[audio-convert] ${c.source} ${codec || '?'} -> aac (${body.length} bytes)`);
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const bytes = made ? await fs.promises.readFile(made).catch(() => null) : null;
    console.error(`[audio-convert] could not convert ${c.source} ${c.mime} ${bytes?.length ?? 0} bytes: ${bytes ? mp4Parts(bytes).join(' ') : '-'} | ${message.replace(/\s+/g, ' ').slice(-200)}`);
    await record(c, 'FAILED', { detail: message, now });
    return true;
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}

/** A chat attachment asked for by the id it had before conversion (a list a phone still holds): its id now. */
export async function currentAttachmentId(id: string): Promise<string> {
  const c = await prisma.audioConversion.findFirst({ where: { oldRowId: id, status: 'DONE' }, select: { rowId: true } });
  return c?.rowId ?? id;
}

/** The kept originals of these files, so that they go when the files themselves are removed for good. */
export async function originalsOf(currentKeys: string[]): Promise<string[]> {
  if (currentKeys.length === 0) return [];
  const rows = await prisma.audioConversion.findMany({ where: { currentKey: { in: currentKeys }, status: 'DONE' }, select: { originalKey: true } });
  return rows.map((r) => r.originalKey);
}

export function startAudioConvertLoop(): void {
  if (process.env.AUDIO_CONVERT === 'off') return;
  const again = (ms: number) => setTimeout(run, ms).unref();
  const run = async () => {
    try {
      if (!isStorageConfigured() || !(await ffmpegAvailable())) return void again(IDLE_MS);
      again((await convertNextAudio()) ? BETWEEN_MS : IDLE_MS);
    } catch (err) {
      console.error('[audio-convert] round failed', { err: String((err as Error)?.message ?? err).slice(0, 160) });
      again(IDLE_MS);
    }
  };
  again(20_000);
}
