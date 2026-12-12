import { describe, it, expect, vi, afterEach } from 'vitest';
import { Readable } from 'stream';

vi.mock('../lib/storage', async () => {
  const actual = await vi.importActual<typeof import('../lib/storage')>('../lib/storage');
  return { ...actual, getObjectStream: vi.fn(async () => ({ body: Readable.from([Buffer.from('voice')]), contentLength: 5 })) };
});
const transcribe = vi.fn();
vi.mock('../lib/translation', async () => {
  const actual = await vi.importActual<typeof import('../lib/translation')>('../lib/translation');
  return { ...actual, isTranslationConfigured: () => true, transcribeAndTranslateAudio: (...a: unknown[]) => transcribe(...a) };
});

import { prisma } from '../lib/prisma';
import { attemptGatheringTranslation, translationView } from '../lib/gatheringTranslation';

// Translation in the room: a voice in one language only is written down and translated once; a voice in both languages needs nothing.
let n = 0;
async function sharing(keys: { en?: boolean; fr?: boolean }) {
  n += 1;
  const c = await prisma.community.create({ data: { name: `TR ${n}-${Date.now()}` } });
  const p = await prisma.person.create({ data: { name: `Marie ${n}`, whatsappNumber: `+2378900${String(n).padStart(5, '0')}${Date.now() % 1000}` } });
  const e = await prisma.assemblyEvent.create({ data: { communityId: c.id, title: 'Meditation', startsAt: new Date(), endsAt: new Date(Date.now() + 3600_000), gatheringKind: 'MEDITATION' } });
  return prisma.gatheringSharing.create({
    data: { eventId: e.id, personId: p.id, ...(keys.en ? { enKey: `k-en-${n}-${Date.now()}`, enMime: 'audio/webm;codecs=opus', enDurationMs: 60_000 } : {}), ...(keys.fr ? { frKey: `k-fr-${n}-${Date.now()}`, frMime: 'audio/webm', frDurationMs: 60_000 } : {}) },
  });
}
afterEach(() => transcribe.mockReset());

describe('Room translation', () => {
  it('writes down and translates a voice in one language, once', async () => {
    transcribe.mockResolvedValue({ detectedLanguage: 'en', transcript: 'Joy comes when we keep the Word.', translatedTranscript: 'La joie vient quand on garde la Parole.' });
    const s = await sharing({ en: true });
    expect(await attemptGatheringTranslation('SHARING', s.id)).toBe('done');
    expect(transcribe.mock.calls[0][1]).toBe('audio/webm');
    const row = await prisma.gatheringSharing.findUniqueOrThrow({ where: { id: s.id } });
    expect(translationView(row)).toEqual({ spoken: 'en', original: 'Joy comes when we keep the Word.', translated: 'La joie vient quand on garde la Parole.', pending: false });
    // Not again.
    expect(await attemptGatheringTranslation('SHARING', s.id)).toBe('skip');
    expect(transcribe).toHaveBeenCalledTimes(1);
  });

  it('leaves a voice in both languages alone; says "translating" for a while; a failure is tried again', async () => {
    const both = await sharing({ en: true, fr: true });
    expect(await attemptGatheringTranslation('SHARING', both.id)).toBe('skip');
    expect(translationView(both)).toBeNull();
    const one = await sharing({ fr: true });
    expect(translationView(one)).toMatchObject({ spoken: 'fr', pending: true });
    expect(translationView(one, Date.now() + 31 * 60_000)).toBeNull();
    transcribe.mockResolvedValue(null);
    expect(await attemptGatheringTranslation('SHARING', one.id)).toBe('retry');
  });
});
