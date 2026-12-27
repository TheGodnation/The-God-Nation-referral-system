import fs from 'fs/promises';
import { createWriteStream } from 'fs';
import os from 'os';
import path from 'path';
import { pipeline } from 'stream/promises';
import type { LiveRecording } from '@prisma/client';
import { prisma } from './prisma';
import { GatheringError } from './gatherings';
import { LiveError } from './liveEvents';
import { isCentralAdminPerson } from './centralAdmin';
import { generateStorageKey } from './attachmentPolicy';
import { durationFromLog, ffmpegAvailable, runFfmpeg } from './prayerMixServer';
import { deleteObject, getObjectStream, isStorageConfigured, putObject } from './storage';

// The live teachings of the Meditation and Prayer Room are kept, so that whoever did not take part can come later and listen (the founder,
// 27 December 2026). The teacher's own page records what everyone hears (the teacher, and those who speak) and sends it here a few seconds at
// a time, so a phone that switches off loses only the last seconds. When the live is off the pieces are put together into one small sound
// file. A YouTube live keeps its video.

const MIN = 60_000;
const SEC = 1000;
/** Without a word from the teacher's page, the pieces are joined this long after the last one came. */
export const WAIT_FOR_PIECES_MS = 2 * MIN;
/** A join that never finished (the server was restarted) is taken up again after this. */
const JOIN_LOST_MS = 25 * MIN;
const JOIN_TIMEOUT_MS = 20 * MIN;
const MAX_TRIES = 3;
/** A live turned on and off again at once is not worth keeping. */
export const TOO_SHORT_MS = 5 * SEC;
/** The pieces are kept a day after joining, in case the last ones come late (then it is joined again). */
export const KEEP_PIECES_MS = 24 * 60 * MIN;
/** Pieces are taken for this long after the live is off. */
const LATE_PIECES_MS = 12 * 60 * MIN;
const MAX_PIECES = 5000;
const AUDIO = /^audio\/(webm|ogg|mp4)(;|$)/i;

/** Whether lives can be recorded on this server (storage and the audio tool are there). */
export async function recordingReady(): Promise<boolean> {
  return isStorageConfigured() && (await ffmpegAvailable());
}

// ---- While the live goes on ----

async function ofHost(liveEventId: string, personId: string) {
  const ev = await prisma.liveEvent.findUnique({ where: { id: liveEventId }, select: { id: true, hostPersonId: true, gatheringId: true, status: true, endedAt: true } });
  if (!ev) throw new LiveError(404, 'This live event does not exist.');
  if (ev.hostPersonId !== personId) throw new LiveError(403, 'Only the host can do this.', 'NOT_HOST');
  if (!ev.gatheringId) throw new LiveError(409, 'Only a live held in a prayer room is recorded.', 'NOT_RECORDED');
  return { ...ev, gatheringId: ev.gatheringId };
}

export async function addPiece(liveEventId: string, personId: string, piece: { take: string; seq: number; body: Buffer; mime: string }, now = new Date()): Promise<void> {
  const ev = await ofHost(liveEventId, personId);
  if (!/^\d{13}$/.test(piece.take) || !Number.isInteger(piece.seq) || piece.seq < 0 || piece.seq > MAX_PIECES) throw new LiveError(400, 'Invalid request.', 'BAD_PIECE');
  if (!AUDIO.test(piece.mime) || piece.body.length === 0) throw new LiveError(415, 'This kind of sound cannot be kept.', 'BAD_AUDIO');
  if (!isStorageConfigured()) throw new LiveError(503, 'Recordings are not available right now.', 'NOT_CONFIGURED');
  if (ev.status !== 'LIVE' && ev.endedAt && now.getTime() - ev.endedAt.getTime() > LATE_PIECES_MS) throw new LiveError(409, 'This live event has ended.', 'ENDED');
  const rec = await prisma.liveRecording.upsert({ where: { liveEventId }, create: { liveEventId, gatheringId: ev.gatheringId, lastPieceAt: now }, update: {} });
  const same = { recordingId_take_seq: { recordingId: rec.id, take: piece.take, seq: piece.seq } };
  // Sent twice (the answer was lost on a slow line): it is already here.
  if (await prisma.liveRecordingPiece.findUnique({ where: same, select: { id: true } })) return;
  const storageKey = `live-recordings/${rec.id}/${piece.take}-${piece.seq}`;
  await putObject({ storageKey, body: piece.body, mimeType: piece.mime.split(';')[0] });
  await prisma.liveRecordingPiece.upsert({ where: same, create: { recordingId: rec.id, take: piece.take, seq: piece.seq, storageKey, bytes: piece.body.length }, update: {} });
  // A piece that comes after the joining: it is joined again, with it.
  await prisma.liveRecording.update({ where: { id: rec.id }, data: { lastPieceAt: now, doneAt: null, tries: 0, ...(rec.status === 'JOINING' ? {} : { status: 'RECORDING' }) } });
}

/** The teacher's page has sent everything: once the live is off, the pieces are joined at once. */
export async function finishRecording(liveEventId: string, personId: string, now = new Date()): Promise<void> {
  const ev = await ofHost(liveEventId, personId);
  if (ev.status === 'LIVE') return;
  const done = await prisma.liveRecording.updateMany({ where: { liveEventId, status: 'RECORDING' }, data: { doneAt: now } });
  if (done.count) void processLiveRecordings().catch((err) => console.error('[live-recording] could not start joining', String(err?.message ?? err).slice(0, 200)));
}

export async function keepYoutube(gatheringId: string, videoId: string): Promise<void> {
  await prisma.liveRecording.upsert({ where: { gatheringId_videoId: { gatheringId, videoId } }, create: { gatheringId, videoId, status: 'READY', readyAt: new Date() }, update: {} });
}

// ---- Joining, when the live is off ----

let queue: Promise<unknown> = Promise.resolve();

/** Joins every recording whose live is over and whose pieces have come (one at a time: a small server); every minute, and when a page says it is done. */
export function processLiveRecordings(now = Date.now()): Promise<number> {
  const job = queue.catch(() => {}).then(() => joinDue(now));
  queue = job;
  return job;
}

async function joinDue(now: number): Promise<number> {
  if (!(await recordingReady())) return 0;
  await forgetPieces(now);
  const due = await prisma.liveRecording.findMany({
    where: {
      liveEvent: { status: 'ENDED' },
      tries: { lt: MAX_TRIES },
      OR: [
        { status: 'RECORDING', OR: [{ doneAt: { not: null } }, { lastPieceAt: { lte: new Date(now - WAIT_FOR_PIECES_MS) } }] },
        { status: 'JOINING', joinStartedAt: { lte: new Date(now - JOIN_LOST_MS) } },
      ],
    },
    orderBy: { createdAt: 'asc' },
    take: 5,
  });
  let made = 0;
  for (const rec of due) {
    const claimed = await prisma.liveRecording.updateMany({ where: { id: rec.id, status: rec.status, joinStartedAt: rec.joinStartedAt }, data: { status: 'JOINING', joinStartedAt: new Date(), tries: { increment: 1 } } });
    if (!claimed.count) continue;
    const t = Date.now();
    try {
      const result = await join(rec);
      // A piece that came while joining: it is done again with it.
      const late = (await prisma.liveRecording.findUnique({ where: { id: rec.id }, select: { lastPieceAt: true } }))?.lastPieceAt;
      const again = Boolean(late && rec.lastPieceAt && late > rec.lastPieceAt);
      await prisma.liveRecording.update({ where: { id: rec.id }, data: { ...(result ?? {}), status: again ? 'RECORDING' : result ? 'READY' : 'EMPTY', readyAt: new Date() } });
      if (result && rec.storageKey) await deleteObject({ storageKey: rec.storageKey }).catch(() => {});
      console.log(`[live-recording] ${rec.id}: ${result ? `${Math.round(result.durationMs / 1000)} s kept` : 'nothing worth keeping'} in ${Date.now() - t} ms`);
      made += 1;
    } catch (err) {
      console.error(`[live-recording] ${rec.id} could not be joined`, { error: err instanceof Error ? err.message : String(err) });
      // Tried again at the next minute; after the last try the pieces stay in storage.
      await prisma.liveRecording.updateMany({ where: { id: rec.id }, data: { status: rec.tries + 1 >= MAX_TRIES ? 'FAILED' : 'RECORDING' } });
    }
  }
  return made;
}

async function join(rec: LiveRecording): Promise<{ storageKey: string; mime: string; bytes: number; durationMs: number } | null> {
  const pieces = await prisma.liveRecordingPiece.findMany({ where: { recordingId: rec.id }, orderBy: [{ take: 'asc' }, { seq: 'asc' }] });
  const takes = new Map<string, typeof pieces>();
  for (const p of pieces) takes.set(p.take, [...(takes.get(p.take) ?? []), p]);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'live-'));
  try {
    const files: string[] = [];
    for (const [take, list] of takes) {
      // Only the first piece of a take says what the sound is made of: without it the others cannot be read.
      if (list[0].seq !== 0) continue;
      const file = path.join(dir, take);
      for (const p of list) {
        const got = await getObjectStream({ storageKey: p.storageKey });
        if (!got) throw new Error('a piece could not be read');
        await pipeline(got.body, createWriteStream(file, { flags: 'a' }));
      }
      // Every take is first made on its own: a broken one is left out, the others are kept.
      const clean = `${file}.m4a`;
      try {
        await runFfmpeg(['-hide_banner', '-nostdin', '-y', '-i', file, '-vn', '-af', 'aresample=24000:async=1000,aformat=channel_layouts=mono', '-ac', '1', '-c:a', 'aac', '-b:a', '40k', '-threads', '1', '-movflags', '+faststart', clean], JOIN_TIMEOUT_MS);
        files.push(clean);
      } catch (err) {
        if (takes.size === 1) throw err;
        console.warn('[live-recording] one take could not be read', { recording: rec.id, take });
      }
      await fs.rm(file, { force: true });
    }
    if (files.length === 0) return null;
    let out = files[0];
    if (files.length > 1) {
      const list = path.join(dir, 'list.txt');
      await fs.writeFile(list, files.map((f) => `file '${f}'`).join('\n'));
      out = path.join(dir, 'all.m4a');
      await runFfmpeg(['-hide_banner', '-nostdin', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', out], JOIN_TIMEOUT_MS);
    }
    // Its length, read from the file itself.
    const { stderr } = await runFfmpeg(['-hide_banner', '-nostdin', '-i', out, '-c', 'copy', '-f', 'null', '-'], JOIN_TIMEOUT_MS);
    const durationMs = durationFromLog(stderr) ?? 0;
    if (durationMs < TOO_SHORT_MS) return null;
    const body = await fs.readFile(out);
    const { communityId } = await prisma.assemblyEvent.findUniqueOrThrow({ where: { id: rec.gatheringId }, select: { communityId: true } });
    const storageKey = generateStorageKey(communityId);
    await putObject({ storageKey, body, mimeType: 'audio/mp4' });
    return { storageKey, mime: 'audio/mp4', bytes: body.length, durationMs };
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** A day after joining, the pieces are no longer needed. */
async function forgetPieces(now: number): Promise<void> {
  const old = await prisma.liveRecordingPiece.findMany({ where: { recording: { status: { in: ['READY', 'EMPTY'] }, readyAt: { lte: new Date(now - KEEP_PIECES_MS) } } }, take: 300, select: { id: true, storageKey: true } });
  for (const p of old) await deleteObject({ storageKey: p.storageKey }).catch(() => {});
  if (old.length) await prisma.liveRecordingPiece.deleteMany({ where: { id: { in: old.map((p) => p.id) } } });
}

// ---- What the room shows ----

/** The live teachings of a room, first to last ("Part 1", "Part 2" ...), without the one that is on now. */
export async function recordingsOf(gatheringId: string, on: { app: { id: string } | null; youtube: string | null }) {
  const rows = await prisma.liveRecording.findMany({ where: { gatheringId, status: { in: ['RECORDING', 'JOINING', 'READY'] } }, orderBy: { createdAt: 'asc' } });
  return rows
    .map((r, i) => ({ id: r.id, part: i + 1, videoId: r.videoId, liveEventId: r.liveEventId, ready: Boolean(r.videoId || r.storageKey), durationMs: r.durationMs, createdAt: r.createdAt.toISOString() }))
    .filter((r) => (r.videoId ? r.videoId !== on.youtube : r.liveEventId !== on.app?.id))
    .map(({ liveEventId: _live, ...r }) => r);
}

export async function recordingKey(gatheringId: string, id: string): Promise<string> {
  const r = await prisma.liveRecording.findUnique({ where: { id }, select: { gatheringId: true, storageKey: true } });
  if (!r || r.gatheringId !== gatheringId || !r.storageKey) throw new GatheringError('Recording not found.', 404);
  return r.storageKey;
}

/** The National Coordinator takes a live teaching out of the room for good (a YouTube video stays on YouTube). */
export async function removeRecording(personId: string, gatheringId: string, id: string): Promise<void> {
  if (!(await isCentralAdminPerson(personId))) throw new GatheringError('Only the National Coordinator can remove it.', 403, 'NOT_ALLOWED');
  const r = await prisma.liveRecording.findUnique({ where: { id }, include: { pieces: { select: { storageKey: true } } } });
  if (!r || r.gatheringId !== gatheringId) throw new GatheringError('Recording not found.', 404);
  await prisma.liveRecording.delete({ where: { id } });
  if (!isStorageConfigured()) return;
  for (const key of [r.storageKey, ...r.pieces.map((p) => p.storageKey)]) if (key) await deleteObject({ storageKey: key }).catch(() => {});
}
