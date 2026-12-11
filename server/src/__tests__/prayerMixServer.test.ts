import { describe, it, expect, vi, beforeAll } from 'vitest';
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const stored = new Map<string, { body: Buffer; mime: string }>();
const sources = new Map<string, string>();
vi.mock('../lib/storage', async () => {
  const actual = await vi.importActual<typeof import('../lib/storage')>('../lib/storage');
  return {
    ...actual,
    isStorageConfigured: () => true,
    getObjectStream: vi.fn(async ({ storageKey }: { storageKey: string }) => {
      const f = sources.get(storageKey);
      return f ? { body: fs.createReadStream(f), contentLength: fs.statSync(f).size } : null;
    }),
    putObject: vi.fn(async ({ storageKey, body, mimeType }: { storageKey: string; body: Buffer; mimeType: string }) => {
      stored.set(storageKey, { body, mime: mimeType });
    }),
  };
});

import { prisma } from '../lib/prisma';
import { durationFromLog, ffmpegAvailable, mixArguments, mixRoundOnServer, processPrayerMixes } from '../lib/prayerMixServer';

// Praying together: the server joins the voices into one small sound file, so no leader's phone is needed and every phone plays it
// at once. These tests use the real audio tool (voices are made here as short tones).
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'prayer-test-'));
const ffmpeg = () => process.env.FFMPEG_PATH || (require('ffmpeg-static') as string);

function tone(name: string, hz: number, seconds: number, ext: 'webm' | 'm4a', waitSeconds = 0): string {
  const out = path.join(TMP, `${name}.${ext}`);
  const codec = ext === 'webm' ? ['-c:a', 'libopus'] : ['-c:a', 'aac'];
  // waitSeconds: nothing is said for that long first (a person who joined and then took a moment).
  const filter = waitSeconds > 0 ? ['-af', `adelay=${waitSeconds * 1000}:all=1`] : [];
  const r = spawnSync(ffmpeg(), ['-y', '-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=${seconds}`, ...filter, ...codec, '-b:a', '24k', out]);
  expect(r.status).toBe(0);
  return out;
}

let n = 0;
async function prayer(voiceCount: number, opts: { firstJoinAfterMs?: number; wait?: number } = {}) {
  n += 1;
  const community = await prisma.community.create({ data: { name: `Prayer HQ ${n}` } });
  const event = await prisma.assemblyEvent.create({ data: { communityId: community.id, title: 'Group prayer', startsAt: new Date(Date.now() - 3600_000), endsAt: new Date(Date.now() - 600_000), gatheringKind: 'PRAYER' } });
  const startedAt = new Date(Date.now() - 20 * 60_000);
  const round = await prisma.prayerRound.create({ data: { eventId: event.id, plannedMs: 60_000, startedAt, endedAt: new Date(startedAt.getTime() + 60_000) } });
  for (let i = 0; i < voiceCount; i++) {
    const person = await prisma.person.create({ data: { name: `Voice ${n}-${i}`, whatsappNumber: `+2376610${String(n * 10 + i).padStart(5, '0')}` } });
    const key = `communities/${community.id}/attachments/${crypto.randomUUID()}`;
    sources.set(key, tone(`v${n}-${i}`, 300 + i * 150, 8, i % 2 ? 'm4a' : 'webm', opts.wait ?? 0));
    await prisma.prayerVoice.create({ data: { roundId: round.id, personId: person.id, joinedAt: new Date(startedAt.getTime() + (opts.firstJoinAfterMs ?? 0) + i * 2000), storageKey: key, mime: 'audio/webm', bytes: 1000, durationMs: 8000, sentAt: new Date() } });
  }
  return { round, community };
}

describe('the filter and the log', () => {
  it('places each voice at its moment, softens many voices together, and makes a compact file with its index first', () => {
    const args = mixArguments([{ path: 'a', offsetMs: 0 }, { path: 'b', offsetMs: 2500 }, { path: 'c', offsetMs: 4000 }], 'out.m4a', 90_000);
    const graph = args[args.indexOf('-filter_complex') + 1];
    expect(graph).toContain('adelay=2500:all=1');
    expect(graph).toContain('amix=inputs=3');
    expect(graph).toContain('volume=0.924');
    expect(args).toEqual(expect.arrayContaining(['-c:a', 'aac', '-b:a', '32k', '-movflags', '+faststart']));
    expect(args[args.indexOf('-t') + 1]).toBe('90.00');
    expect(durationFromLog('size=  5kB time=00:00:03.20 bitrate=..\nsize= 123kB time=00:01:59.98 bitrate=8.4kbits/s')).toBe(119_980);
    expect(durationFromLog('nothing here')).toBeNull();
  });
});

describe('joining on the server', () => {
  beforeAll(async () => {
    expect(await ffmpegAvailable()).toBe(true);
  });

  it('joins the voices of a prayer into one small sound file that a phone can play, and saves it as the prayer\'s joined recording', async () => {
    const { round } = await prayer(3);
    expect(await mixRoundOnServer(round.id)).toBe(true);
    const saved = await prisma.prayerRound.findUniqueOrThrow({ where: { id: round.id } });
    expect(saved).toMatchObject({ mixMime: 'audio/mp4', mixVoices: 3, mixVersion: 2 });
    const file = stored.get(saved.mixKey!)!;
    expect(file.mime).toBe('audio/mp4');
    expect(saved.mixBytes).toBe(file.body.length);
    // A real sound of about 12 seconds (the last voice joined 4 seconds in, and lasts 8), far smaller than a plain sound file.
    expect(saved.mixMs!).toBeGreaterThan(10_000);
    expect(saved.mixMs!).toBeLessThan(15_000);
    expect(file.body.length).toBeLessThan(120_000);
    const probe = path.join(TMP, 'probe.m4a');
    fs.writeFileSync(probe, file.body);
    const info = spawnSync(ffmpeg(), ['-i', probe, '-f', 'null', '-'], { encoding: 'utf8' });
    expect(info.stderr).toMatch(/Audio: aac/);
    expect(info.stderr).toMatch(/mono/);
    // Joined once: asking again changes nothing.
    expect(await mixRoundOnServer(round.id)).toBe(true);
    expect((await prisma.prayerRound.findUniqueOrThrow({ where: { id: round.id } })).mixKey).toBe(saved.mixKey);
  });

  it('the silence before the first voice is taken off: nobody waits for the people who were only joining and getting ready', async () => {
    // The first person joined 9 seconds after the prayer was started and then waited 3 seconds before speaking for 8 seconds.
    const { round } = await prayer(1, { firstJoinAfterMs: 9000, wait: 3 });
    expect(await mixRoundOnServer(round.id)).toBe(true);
    const saved = await prisma.prayerRound.findUniqueOrThrow({ where: { id: round.id } });
    // Without the trim it would be about 9 + 3 + 8 = 20 seconds, and the voice would be heard only at 12.
    expect(saved.mixMs!).toBeLessThan(9500);
    expect(saved.mixMs!).toBeGreaterThan(7500);
    const probe = path.join(TMP, 'lead.m4a');
    fs.writeFileSync(probe, stored.get(saved.mixKey!)!.body);
    const out = spawnSync(ffmpeg(), ['-i', probe, '-af', 'silencedetect=noise=-40dB:d=0.5', '-f', 'null', '-'], { encoding: 'utf8' });
    // No silence of half a second or more at the start.
    expect(out.stderr).not.toMatch(/silence_start: 0(\.\d+)?\b/);
  });

  it('prayers joined by an earlier version (the silence still in front) are joined again', async () => {
    const { round } = await prayer(1);
    await prisma.prayerRound.update({ where: { id: round.id }, data: { mixKey: `communities/x/attachments/${crypto.randomUUID()}`, mixMime: 'audio/mp4', mixVersion: 0, mixBytes: 1, mixMs: 1, mixVoices: 1 } });
    expect(await processPrayerMixes()).toBeGreaterThanOrEqual(1);
    expect((await prisma.prayerRound.findUniqueOrThrow({ where: { id: round.id } })).mixVersion).toBe(2);
  });

  it('every minute: prayers that ended and were not joined are joined; a leader phone\'s large plain sound is replaced; a prayer still going on waits', async () => {
    const waiting = await prayer(2);
    const redo = await prayer(2);
    await prisma.prayerRound.update({ where: { id: redo.round.id }, data: { mixKey: `communities/${redo.community.id}/attachments/${crypto.randomUUID()}`, mixMime: 'audio/wav', mixBytes: 4_000_000, mixMs: 60_000, mixVoices: 2 } });
    const going = await prayer(1);
    await prisma.prayerRound.update({ where: { id: going.round.id }, data: { startedAt: new Date(), endedAt: null, plannedMs: 5 * 60_000 } });
    expect(await processPrayerMixes()).toBeGreaterThanOrEqual(2);
    expect((await prisma.prayerRound.findUniqueOrThrow({ where: { id: waiting.round.id } })).mixMime).toBe('audio/mp4');
    const redone = await prisma.prayerRound.findUniqueOrThrow({ where: { id: redo.round.id } });
    expect(redone.mixMime).toBe('audio/mp4');
    expect(redone.mixBytes!).toBeLessThan(100_000);
    expect((await prisma.prayerRound.findUniqueOrThrow({ where: { id: going.round.id } })).mixKey).toBeNull();
  });

  it('a voice that cannot be read is left out; with none readable nothing is made', async () => {
    const { round } = await prayer(2);
    const voices = await prisma.prayerVoice.findMany({ where: { roundId: round.id } });
    sources.delete(voices[0].storageKey!);
    expect(await mixRoundOnServer(round.id)).toBe(true);
    expect((await prisma.prayerRound.findUniqueOrThrow({ where: { id: round.id } })).mixVoices).toBe(1);
    const lonely = await prayer(1);
    sources.delete((await prisma.prayerVoice.findFirstOrThrow({ where: { roundId: lonely.round.id } })).storageKey!);
    expect(await mixRoundOnServer(lonely.round.id)).toBe(false);
    expect((await prisma.prayerRound.findUniqueOrThrow({ where: { id: lonely.round.id } })).mixKey).toBeNull();
  });
});
