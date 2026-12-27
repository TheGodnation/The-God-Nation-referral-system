import { spawn } from 'child_process';
import fs from 'fs/promises';
import { createWriteStream } from 'fs';
import os from 'os';
import path from 'path';
import { pipeline } from 'stream/promises';
import { prisma } from './prisma';
import { generateStorageKey } from './attachmentPolicy';
import { getObjectStream, isStorageConfigured, putObject } from './storage';

// Praying together: the server joins the voices into one small sound file (decided by the central admin on 11 December 2026).
// Right after the prayer, every voice is placed at the moment its person joined, they are added together gently (many voices never
// become too loud) and the whole is made into a compact AAC file (about 32 kbit/s: a 2-minute prayer is about 500 KB instead of
// 4 MB), with its index at the front so a phone starts playing at once, whatever its line. It no longer depends on the leader's
// phone; the leader's phone only steps in if the server could not (see PrayerSection).

const MIN = 60 * 1000;
const MAX_VOICES = 80;
const RENDER_TIMEOUT_MS = 2 * MIN;
/** The voices are joined once they have all arrived, or this long after the end at the latest. */
export const SERVER_MIX_WAIT_MS = 45 * 1000;
const RETRY_AFTER_MS = 10 * MIN;
const MAX_TRIES = 3;
/** Plain-sound joins made by a leader's phone before this change are redone, for this many days back. */
const REDO_DAYS = 14;
const PER_TICK = 2;
/** 2: the silence before the first voice is taken off (the voices are placed from the first one, not from the moment the prayer was started). */
export const MIX_VERSION = 2;

let ffmpegStatic: string | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require('ffmpeg-static') as string | { default?: string } | null;
  ffmpegStatic = typeof mod === 'string' ? mod : mod?.default ?? null;
} catch {
  ffmpegStatic = null;
}
const ffmpegBin = () => process.env.FFMPEG_PATH || ffmpegStatic || 'ffmpeg';

let available: Promise<boolean> | null = null;
/** Whether the audio tool can be run on this server (checked once). */
export function ffmpegAvailable(): Promise<boolean> {
  available ??= new Promise<boolean>((resolve) => {
    try {
      const p = spawn(ffmpegBin(), ['-hide_banner', '-version'], { stdio: 'ignore' });
      p.on('error', () => resolve(false));
      p.on('exit', (code) => resolve(code === 0));
    } catch {
      resolve(false);
    }
  }).then((ok) => {
    // One line in the server log, so it can be seen whether the audio tool runs on this server.
    console.log(ok ? `[prayer-mix] audio tool ready (${ffmpegBin()})` : `[prayer-mix] audio tool NOT available (${ffmpegBin()}): the leader's phone will join the voices instead`);
    return ok;
  });
  return available;
}

function run(args: string[], timeoutMs = RENDER_TIMEOUT_MS): Promise<{ stderr: string }> {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegBin(), args, { stdio: ['ignore', 'ignore', 'pipe'] });
    // Joining sound must never slow the app down for the people using it: it only takes what is left of the server.
    try {
      if (p.pid) os.setPriority(p.pid, 15);
    } catch {
      /* not allowed here: it runs as usual */
    }
    let stderr = '';
    p.stderr.on('data', (d) => {
      stderr = (stderr + String(d)).slice(-4000);
    });
    const timer = setTimeout(() => {
      p.kill('SIGKILL');
      reject(new Error('ffmpeg timed out'));
    }, timeoutMs);
    p.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    p.on('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ stderr });
      else reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-400)}`));
    });
  });
}

export { run as runFfmpeg };

/** The ffmpeg arguments that place each voice at its moment, add them gently and make the compact file. */
export function mixArguments(files: { path: string; offsetMs: number }[], outPath: string, limitMs: number): string[] {
  const n = files.length;
  // The same gentle level as before: many voices together, each a little softer.
  const level = Math.min(1, 1.6 / Math.sqrt(n)).toFixed(3);
  const parts = files.map((f, i) => `[${i}:a]aresample=22050,aformat=channel_layouts=mono,adelay=${Math.max(0, Math.round(f.offsetMs))}:all=1,volume=${level}[a${i}]`);
  const labels = files.map((_, i) => `[a${i}]`).join('');
  const graph = `${parts.join(';')};${labels}amix=inputs=${n}:duration=longest:dropout_transition=0:normalize=0,silenceremove=start_periods=1:start_duration=0.12:start_threshold=-40dB:start_silence=0.25,acompressor=threshold=-18dB:ratio=6:attack=20:release=250,alimiter=limit=0.95[out]`;
  return ['-hide_banner', '-nostdin', '-y', ...files.flatMap((f) => ['-i', f.path]), '-filter_complex', graph, '-map', '[out]', '-t', (limitMs / 1000).toFixed(2), '-ac', '1', '-ar', '22050', '-c:a', 'aac', '-b:a', '32k', '-movflags', '+faststart', outPath];
}

/** The length of the made file, read from what the tool reported last ("time=00:01:59.98"). */
export function durationFromLog(stderr: string): number | null {
  const all = [...stderr.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
  const last = all[all.length - 1];
  return last ? Math.round((Number(last[1]) * 3600 + Number(last[2]) * 60 + Number(last[3])) * 1000) : null;
}

let queue: Promise<unknown> = Promise.resolve();
const tries = new Map<string, { n: number; at: number }>();

/** Joins one round's voices on the server and saves the result as the round's joined prayer. One at a time (a small server). */
export function mixRoundOnServer(roundId: string): Promise<boolean> {
  const job = queue
    .then(async () => {
      const started = Date.now();
      const ok = await doMix(roundId);
      console.log(`[prayer-mix] round ${roundId}: ${ok ? 'joined' : 'nothing made'} in ${Date.now() - started} ms`);
      return ok;
    })
    .catch((err) => {
      console.error(`[prayer-mix] round ${roundId} failed`, { error: err instanceof Error ? err.message : String(err) });
      return false;
    });
  queue = job;
  return job;
}

async function doMix(roundId: string): Promise<boolean> {
  if (!isStorageConfigured() || !(await ffmpegAvailable())) return false;
  const round = await prisma.prayerRound.findUnique({
    where: { id: roundId },
    select: { id: true, startedAt: true, plannedMs: true, mixKey: true, mixMime: true, mixVersion: true, mixVoices: true, event: { select: { communityId: true } }, voices: { where: { storageKey: { not: null } }, orderBy: { joinedAt: 'asc' }, select: { storageKey: true, joinedAt: true } } },
  });
  if (!round || round.voices.length === 0) return false;
  // Already joined by the server, with every voice that has come (a plain sound from a leader's phone is replaced by this smaller one;
  // a voice that came late makes it again).
  if (round.mixKey && round.mixMime !== 'audio/wav' && round.mixVersion >= MIX_VERSION && (round.mixVoices ?? 0) >= Math.min(round.voices.length, MAX_VOICES)) return true;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'prayer-'));
  try {
    const files: { path: string; offsetMs: number }[] = [];
    for (const [i, v] of round.voices.slice(0, MAX_VOICES).entries()) {
      try {
        const got = await getObjectStream({ storageKey: v.storageKey as string });
        if (!got) continue;
        const file = path.join(dir, `v${i}`);
        await pipeline(got.body as NodeJS.ReadableStream, createWriteStream(file));
        files.push({ path: file, offsetMs: Math.max(0, v.joinedAt.getTime() - round.startedAt.getTime()) });
      } catch {
        /* a voice that cannot be read is left out, the others still go */
      }
    }
    if (files.length === 0) return false;
    // Placed from the first voice, not from the moment the prayer was started (those first seconds are only waiting).
    const first = Math.min(...files.map((f) => f.offsetMs));
    for (const f of files) f.offsetMs -= first;
    const out = path.join(dir, 'joined.m4a');
    const limitMs = round.plannedMs + 30_000;
    const { stderr } = await run(mixArguments(files, out, limitMs));
    const body = await fs.readFile(out);
    if (body.length === 0) return false;
    const key = generateStorageKey(round.event.communityId);
    await putObject({ storageKey: key, body, mimeType: 'audio/mp4' });
    const durationMs = durationFromLog(stderr) ?? limitMs;
    const saved = await prisma.prayerRound.updateMany({
      where: { id: roundId, OR: [{ mixKey: null }, { mixMime: 'audio/wav' }, { mixVersion: { lt: MIX_VERSION } }, { mixVoices: { lt: files.length } }] },
      data: { mixKey: key, mixMime: 'audio/mp4', mixVersion: MIX_VERSION, mixBytes: body.length, mixMs: durationMs, mixVoices: files.length, mixSmallKey: null, mixSmallMime: null, mixSmallBytes: null },
    });
    return saved.count > 0;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** After a voice arrives: if the prayer has ended and every voice is in, it is joined at once. */
export async function mixIfComplete(roundId: string, now = new Date()): Promise<void> {
  const r = await prisma.prayerRound.findUnique({ where: { id: roundId }, select: { startedAt: true, plannedMs: true, endedAt: true, mixKey: true, voices: { select: { storageKey: true } } } });
  if (!r || r.mixKey) return;
  const end = r.endedAt ? r.endedAt.getTime() : r.startedAt.getTime() + r.plannedMs;
  if (now.getTime() < end) return;
  if (r.voices.length > 0 && r.voices.every((v) => v.storageKey)) void mixRoundOnServer(roundId);
}

/**
 * Every minute: prayers that ended and have not been joined (the voices that will come have come, or the waiting time is over)
 * are joined by the server; so are earlier ones that only have the plain, large sound of a leader's phone.
 */
export async function processPrayerMixes(now = Date.now()): Promise<number> {
  if (!isStorageConfigured() || !(await ffmpegAvailable())) return 0;
  const since = new Date(now - REDO_DAYS * 24 * 60 * MIN);
  const rounds = await prisma.prayerRound.findMany({
    where: { startedAt: { gt: since }, OR: [{ mixKey: null }, { mixMime: 'audio/wav' }, { mixVersion: { lt: MIX_VERSION } }], voices: { some: { storageKey: { not: null } } } },
    orderBy: { startedAt: 'desc' },
    take: 12,
    select: { id: true, startedAt: true, plannedMs: true, endedAt: true, mixKey: true, voices: { select: { storageKey: true } } },
  });
  let made = 0;
  for (const r of rounds) {
    if (made >= PER_TICK) break;
    const end = r.endedAt ? r.endedAt.getTime() : r.startedAt.getTime() + r.plannedMs;
    if (now < end) continue;
    const allIn = r.voices.every((v) => v.storageKey);
    if (!r.mixKey && !allIn && now < end + SERVER_MIX_WAIT_MS) continue;
    const t = tries.get(r.id);
    if (t && (t.n >= MAX_TRIES || now - t.at < RETRY_AFTER_MS)) continue;
    const ok = await mixRoundOnServer(r.id);
    if (ok) {
      tries.delete(r.id);
      made += 1;
    } else tries.set(r.id, { n: (t?.n ?? 0) + 1, at: now });
  }
  return made;
}
