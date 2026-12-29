import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Readable } from 'stream';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import ffmpegPath from 'ffmpeg-static';

const files = new Map<string, Buffer>();
vi.mock('../lib/storage', async (original) => ({
  ...(await original<typeof import('../lib/storage')>()),
  isStorageConfigured: () => true,
  getObjectStream: async ({ storageKey }: { storageKey: string }) => {
    const body = files.get(storageKey);
    return body ? { body: Readable.from([body]), contentLength: body.length } : null;
  },
  putObject: async ({ storageKey, body }: { storageKey: string; body: Buffer }) => void files.set(storageKey, body),
}));

import { prisma } from '../lib/prisma';
import { convertNextAudio, currentAttachmentId, mp4Parts, openingFirst, originalsOf } from '../lib/audioConvert';

// A real half-second recording, made the way a phone's browser makes it.
function recording(codec: 'libopus' | 'aac', ext: 'mp4' | 'webm'): Buffer {
  const out = path.join(os.tmpdir(), `rec-${codec}-${process.pid}.${ext}`);
  execFileSync(ffmpegPath as unknown as string, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.5', '-c:a', codec, '-strict', '-2', out]);
  const bytes = fs.readFileSync(out);
  fs.rmSync(out);
  return bytes;
}
const later = () => new Date(Date.now() + 10 * 60 * 1000);

async function voiceMessage(key: string, bytes: Buffer, mimeType: string) {
  files.set(key, bytes);
  const community = await prisma.community.create({ data: { name: `Group ${key}` } });
  const person = await prisma.person.create({ data: { name: 'Voice Sender', whatsappNumber: `+1555${Math.floor(Math.random() * 1e7)}` } });
  const conversation = await prisma.conversation.create({ data: { communityId: community.id } });
  const message = await prisma.message.create({ data: { conversationId: conversation.id, senderPersonId: person.id } });
  return prisma.messageAttachment.create({ data: { messageId: message.id, uploadedByPersonId: person.id, storageKey: key, originalFilename: 'voice.mp4', mimeType, byteSize: bytes.length, durationMs: 500 } });
}

describe('voice messages made playable on every phone', () => {
  let opus: Buffer;
  let aac: Buffer;
  beforeAll(() => {
    opus = recording('libopus', 'mp4');
    aac = recording('aac', 'mp4');
  });
  beforeEach(() => files.clear());

  it('converts Opus to AAC under a new file and id, keeps the original, and answers to the old id', async () => {
    const before = await voiceMessage('chat/a/attachments/one', opus, 'audio/mp4');
    expect(await convertNextAudio(later())).toBe(true);
    const after = await prisma.messageAttachment.findFirstOrThrow({ where: { messageId: before.messageId } });
    expect(after.id).not.toBe(before.id);
    expect(after.storageKey).not.toBe(before.storageKey);
    expect(after.storageKey.startsWith('chat/a/attachments/')).toBe(true);
    expect(after.mimeType).toBe('audio/mp4');
    expect(after.durationMs).toBe(500);
    expect(after.originalFilename).toBe('voice.m4a');
    expect(after.byteSize).toBe(files.get(after.storageKey)!.length);
    expect(files.get(before.storageKey)).toEqual(opus);
    expect(await currentAttachmentId(before.id)).toBe(after.id);
    expect(await originalsOf([after.storageKey])).toEqual([before.storageKey]);
    // Nothing more to do: the new file is not looked at again.
    expect(await convertNextAudio(later())).toBe(false);
  });

  it('leaves a recording that already plays everywhere as it is', async () => {
    const before = await voiceMessage('chat/a/attachments/two', aac, 'audio/mp4');
    expect(await convertNextAudio(later())).toBe(true);
    expect(await prisma.messageAttachment.findUnique({ where: { id: before.id } })).toMatchObject({ storageKey: before.storageKey });
    expect(await convertNextAudio(later())).toBe(false);
  });

  it('can say what a recording is made of, for one that cannot be opened', () => {
    const parts = mp4Parts(aac).join(' ');
    expect(parts).toContain('ftyp');
    expect(parts).toContain('tkhd:1');
    expect(mp4Parts(Buffer.from('not sound at all'))[0]).toContain('(cut)');
  });

  // The way some phones saved it: a piece of sound (moof + mdat) in front of the opening part.
  function pieceFirst(): Buffer {
    const out = path.join(os.tmpdir(), `frag-${process.pid}.mp4`);
    execFileSync(ffmpegPath as unknown as string, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:a', 'aac', '-movflags', '+empty_moov+default_base_moof', '-frag_duration', '300000', out]);
    const b = fs.readFileSync(out);
    fs.rmSync(out);
    const at = (type: string) => b.indexOf(type, 0, 'latin1') - 4;
    const first = at('moof');
    const end = first + b.readUInt32BE(first);
    const whole = end + b.readUInt32BE(end); // the moof and its mdat
    return Buffer.concat([b.subarray(first, whole), b.subarray(0, first), b.subarray(whole)]);
  }

  it('repairs a recording whose opening part was saved after a piece of sound', async () => {
    const broken = pieceFirst();
    expect(mp4Parts(broken)[0]).toBe('moof');
    expect(openingFirst(aac)).toBeNull();
    const before = await voiceMessage('chat/a/attachments/broken', broken, 'audio/mp4');
    expect(await convertNextAudio(later())).toBe(true);
    const after = await prisma.messageAttachment.findFirstOrThrow({ where: { messageId: before.messageId } });
    expect(after.storageKey).not.toBe(before.storageKey);
    expect(mp4Parts(files.get(after.storageKey)!)[0]).toBe('ftyp');
    expect(await prisma.audioConversion.findFirst()).toMatchObject({ status: 'DONE' });
  });

  it('leaves a recording that has only just arrived', async () => {
    await voiceMessage('chat/a/attachments/three', opus, 'audio/webm');
    expect(await convertNextAudio()).toBe(false);
  });

  it('keeps a file it cannot read, and tries it again only later', async () => {
    const before = await voiceMessage('chat/a/attachments/four', Buffer.from('not sound'), 'audio/webm');
    expect(await convertNextAudio(later())).toBe(true);
    expect(await convertNextAudio(later())).toBe(false);
    expect(await prisma.messageAttachment.findUnique({ where: { id: before.id } })).toMatchObject({ storageKey: before.storageKey });
    expect(await prisma.audioConversion.findFirst()).toMatchObject({ status: 'FAILED', tries: 1 });
  });

  it('converts a recording made in the prayer room, in each language it has', async () => {
    const community = await prisma.community.create({ data: { name: 'Room group' } });
    const person = await prisma.person.create({ data: { name: 'Sharer', whatsappNumber: '+15550001111' } });
    const event = await prisma.assemblyEvent.create({ data: { communityId: community.id, title: 'Meditation', startsAt: new Date(), endsAt: new Date(Date.now() + 3600_000), gatheringKind: 'MEDITATION' } });
    files.set('room/en', opus);
    files.set('room/fr', opus);
    const sharing = await prisma.gatheringSharing.create({ data: { eventId: event.id, personId: person.id, enKey: 'room/en', enMime: 'audio/webm', frKey: 'room/fr', frMime: 'audio/mp4' } });
    expect(await convertNextAudio(later())).toBe(true);
    expect(await convertNextAudio(later())).toBe(true);
    expect(await convertNextAudio(later())).toBe(false);
    const after = await prisma.gatheringSharing.findUniqueOrThrow({ where: { id: sharing.id } });
    expect([after.enMime, after.frMime]).toEqual(['audio/mp4', 'audio/mp4']);
    expect(after.enKey).not.toBe('room/en');
    expect(after.frKey).not.toBe('room/fr');
    expect(files.has('room/en') && files.has('room/fr')).toBe(true);
  });
});
