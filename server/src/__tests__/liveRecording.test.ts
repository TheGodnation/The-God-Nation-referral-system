import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Readable } from 'stream';

const stored = new Map<string, Buffer>();
vi.mock('../lib/storage', async () => ({
  ...(await vi.importActual<typeof import('../lib/storage')>('../lib/storage')),
  isStorageConfigured: () => true,
  getObjectStream: vi.fn(async ({ storageKey }: { storageKey: string }) => (stored.has(storageKey) ? { body: Readable.from([stored.get(storageKey)!]), contentLength: 1 } : null)),
  putObject: vi.fn(async ({ storageKey, body }: { storageKey: string; body: Buffer }) => void stored.set(storageKey, body)),
  deleteObject: vi.fn(async ({ storageKey }: { storageKey: string }) => void stored.delete(storageKey)),
}));

import { prisma } from '../lib/prisma';
import { setLiveDriverForTests, type LiveDriver } from '../lib/liveKit';
import { turnRoomLiveOff, turnRoomLiveOn } from '../lib/roomLive';
import { KEEP_PIECES_MS, WAIT_FOR_PIECES_MS, addPiece, finishRecording, processLiveRecordings, recordingKey, removeRecording } from '../lib/liveRecording';
import { gatheringInfo } from '../lib/gatherings';

// The live teachings of the prayer room are kept for whoever comes later: small pieces while it goes on, one sound when it is off. These
// tests use the real audio tool (the voices are short tones made here).
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'live-rec-'));
const ffmpeg = () => process.env.FFMPEG_PATH || (require('ffmpeg-static') as string);
let n = 0;
function voice(seconds: number): Buffer {
  const out = path.join(TMP, `v${n++}.webm`);
  expect(spawnSync(ffmpeg(), ['-y', '-f', 'lavfi', '-i', `sine=frequency=400:duration=${seconds}`, '-c:a', 'libopus', '-b:a', '32k', out]).status).toBe(0);
  return fs.readFileSync(out);
}
/** As the page sends it: one recording cut anywhere into pieces. */
const cut = (b: Buffer, parts: number) => Array.from({ length: parts }, (_, i) => b.subarray(Math.floor((b.length * i) / parts), Math.floor((b.length * (i + 1)) / parts)));

const driver: LiveDriver = { configured: () => true, async setCanSpeak() {}, async listParticipants() { return []; }, async closeRoom() {}, async pass(_r, id) { return { url: 'u', token: id }; } };
let host: { id: string };
let member: { id: string };
let eventId: string;
async function person(name: string) {
  n += 1;
  return prisma.person.create({ data: { name: `${name} ${n}`, whatsappNumber: `+2377422${String(n).padStart(5, '0')}`, profileCompletedAt: new Date() } });
}
beforeEach(async () => {
  stored.clear();
  setLiveDriverForTests(driver);
  const group = await prisma.community.create({ data: { name: `Rec Test Group ${Date.now()}${n++}`, autoPlacementEligible: false } });
  host = await person('Host');
  await prisma.user.create({ data: { name: 'Central Admin', email: `lr-admin-${n}-${Date.now()}@test.local`, passwordHash: 'x', role: 'ADMIN', personId: host.id } });
  member = await person('Member');
  await prisma.communityMembership.create({ data: { personId: member.id, communityId: group.id } });
  eventId = (await prisma.assemblyEvent.create({ data: { communityId: group.id, title: 'Meditation', startsAt: new Date(Date.now() - 600_000), endsAt: new Date(Date.now() + 3_000_000), gatheringKind: 'MEDITATION', roomStep: 'SHARING' } })).id;
});
afterEach(() => setLiveDriverForTests(null));

const roomOf = async (who = member) => (await gatheringInfo(eventId, who.id, 'en')).room;
async function liveOn() {
  await turnRoomLiveOn(host.id, eventId, { by: 'app' });
  return (await roomOf()).live.app!;
}
const piece = (liveId: string, take: string, seq: number, body: Buffer, who = host) => addPiece(liveId, who.id, { take, seq, body, mime: 'audio/webm;codecs=opus' });
const T1 = '1798400000000';
const T2 = '1798400900000';

describe('keeping the live teachings', () => {
  it('everyone is told it is recorded; when it is off, the pieces become one sound: "Part 1", and the next live is "Part 2"', async () => {
    const live = await liveOn();
    expect(live.recorded).toBe(true);
    const parts = cut(voice(8), 3);
    await piece(live.id, T1, 0, parts[0]);
    await piece(live.id, T1, 1, parts[1]);
    // The answer was lost: the same piece comes again, and counts once.
    await piece(live.id, T1, 1, parts[1]);
    // Not listed while it is still on, and saying "done" too early changes nothing.
    await finishRecording(live.id, host.id);
    expect((await roomOf()).recordings).toEqual([]);
    await turnRoomLiveOff(host.id, eventId);
    expect((await roomOf()).recordings).toMatchObject([{ part: 1, ready: false, videoId: null }]);
    // The last piece comes after the live is off.
    await piece(live.id, T1, 2, parts[2]);
    await prisma.liveRecording.updateMany({ where: { liveEventId: live.id }, data: { doneAt: new Date() } });
    expect(await processLiveRecordings()).toBe(1);
    const [first] = (await roomOf()).recordings;
    expect(first.ready).toBe(true);
    expect(first.durationMs!).toBeGreaterThan(7500);
    expect(first.durationMs!).toBeLessThan(8700);
    const key = await recordingKey(eventId, first.id);
    expect(stored.get(key)!.subarray(4, 8).toString()).toBe('ftyp');

    const second = await liveOn();
    await piece(second.id, T2, 0, voice(6));
    await turnRoomLiveOff(host.id, eventId);
    expect((await roomOf()).recordings.map((r) => r.part)).toEqual([1, 2]);
  });

  it('a phone that switched off: what had come is kept, both before and after the page was opened again; it does not wait for a "done"', async () => {
    const live = await liveOn();
    const before = cut(voice(8), 4);
    await piece(live.id, T1, 0, before[0]);
    await piece(live.id, T1, 1, before[1]);
    // Reopened: a new take. A third one whose first piece never came cannot be read, and does not spoil the rest.
    await piece(live.id, T2, 0, voice(6));
    await piece(live.id, '1798409900000', 1, before[1]);
    await turnRoomLiveOff(host.id, eventId);
    expect(await processLiveRecordings(Date.now() + 1000)).toBe(0);
    expect(await processLiveRecordings(Date.now() + WAIT_FOR_PIECES_MS + 1000)).toBe(1);
    const [r] = (await roomOf()).recordings;
    // About half of the first (4 s) and the 6 of the second.
    expect(r.durationMs!).toBeGreaterThan(8500);
    expect(r.durationMs!).toBeLessThan(11_500);
  });

  it('a piece that comes after the joining is joined too; the pieces are let go a day later', async () => {
    const live = await liveOn();
    const parts = cut(voice(12), 2);
    await piece(live.id, T1, 0, parts[0]);
    await turnRoomLiveOff(host.id, eventId);
    const later = Date.now() + WAIT_FOR_PIECES_MS + 1000;
    await processLiveRecordings(later);
    const short = (await roomOf()).recordings[0].durationMs!;
    await piece(live.id, T1, 1, parts[1]);
    // What was made can still be heard meanwhile.
    expect((await roomOf()).recordings[0].ready).toBe(true);
    await processLiveRecordings(later);
    expect((await roomOf()).recordings[0].durationMs!).toBeGreaterThan(short + 3000);
    expect(await prisma.liveRecordingPiece.count({ where: { recording: { liveEventId: live.id } } })).toBe(2);
    await processLiveRecordings(Date.now() + KEEP_PIECES_MS + 60_000);
    expect(await prisma.liveRecordingPiece.count({ where: { recording: { liveEventId: live.id } } })).toBe(0);
    expect((await roomOf()).recordings[0].ready).toBe(true);
  });

  it('a live of a few seconds is not kept; a sound that cannot be read is given up after three tries, and never stops the others', async () => {
    const a = await liveOn();
    await piece(a.id, T1, 0, voice(2));
    await turnRoomLiveOff(host.id, eventId);
    const b = await liveOn();
    await piece(b.id, T1, 0, Buffer.from('this is not a sound'));
    await turnRoomLiveOff(host.id, eventId);
    const later = Date.now() + WAIT_FOR_PIECES_MS + 1000;
    for (let i = 0; i < 4; i += 1) await processLiveRecordings(later);
    expect((await prisma.liveRecording.findUniqueOrThrow({ where: { liveEventId: a.id } })).status).toBe('EMPTY');
    expect(await prisma.liveRecording.findUniqueOrThrow({ where: { liveEventId: b.id } })).toMatchObject({ status: 'FAILED', tries: 3 });
    expect((await roomOf()).recordings).toEqual([]);
  });

  it('a YouTube live keeps its video, once, and not while it is on', async () => {
    const on = () => turnRoomLiveOn(host.id, eventId, { by: 'youtube', link: 'https://youtu.be/dQw4w9WgXcQ' });
    await on();
    expect((await roomOf()).recordings).toEqual([]);
    await turnRoomLiveOff(host.id, eventId);
    await on();
    await turnRoomLiveOff(host.id, eventId);
    expect((await roomOf()).recordings).toMatchObject([{ part: 1, videoId: 'dQw4w9WgXcQ', ready: true }]);
  });

  it('only the host sends pieces, and only the National Coordinator removes a teaching', async () => {
    const live = await liveOn();
    await expect(piece(live.id, T1, 0, voice(1), member)).rejects.toMatchObject({ status: 403 });
    await expect(addPiece(live.id, host.id, { take: '../x', seq: 0, body: Buffer.from('x'), mime: 'audio/webm' })).rejects.toMatchObject({ status: 400 });
    await expect(addPiece(live.id, host.id, { take: T1, seq: 0, body: Buffer.from('x'), mime: 'text/html' })).rejects.toMatchObject({ status: 415 });
    await piece(live.id, T1, 0, voice(6));
    await turnRoomLiveOff(host.id, eventId);
    await processLiveRecordings(Date.now() + WAIT_FOR_PIECES_MS + 1000);
    const [r] = (await roomOf()).recordings;
    await expect(removeRecording(member.id, eventId, r.id)).rejects.toMatchObject({ status: 403 });
    await removeRecording(host.id, eventId, r.id);
    expect((await roomOf()).recordings).toEqual([]);
    expect(stored.size).toBe(0);
  });
});
