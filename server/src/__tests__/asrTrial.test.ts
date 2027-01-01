import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Voice messages and teachings in groups are heard by TinyASR on the server (live is not).
const asr = vi.hoisted(() => ({ transcribeOnServer: vi.fn() }));
vi.mock('../lib/asrServer', () => asr);
vi.mock('../lib/storage', async () => ({
  ...(await vi.importActual<typeof import('../lib/storage')>('../lib/storage')),
  getObjectStream: vi.fn(async () => ({ body: (await import('stream')).Readable.from([Buffer.from('sound')]), contentLength: 5 })),
}));
const claude = vi.hoisted(() => ({
  isClaudeConfigured: vi.fn(() => true),
  textOnlyPrompt: vi.fn(() => 'prompt'),
  callClaudeJson: vi.fn(async () => ({ transcript: 'Good morning.', translated: 'Bonjour.' })),
}));
vi.mock('../lib/claude', async () => ({ ...(await vi.importActual<typeof import('../lib/claude')>('../lib/claude')), ...claude }));

import { prisma } from '../lib/prisma';
import { attemptMessageAudioTranscription, transcribeAudioOnly } from '../lib/translation';

let n = 0;
async function voice(groupName: string, liveTeaching = false) {
  n += 1;
  const person = await prisma.person.create({ data: { name: 'Speaker', whatsappNumber: `+2376991${Date.now() % 100000}${n}` } });
  const community = await prisma.community.create({ data: { name: `${groupName} ${Date.now()}-${n}` } });
  const conversation = await prisma.conversation.create({ data: { communityId: community.id } });
  return (await prisma.message.create({ data: { conversationId: conversation.id, senderPersonId: person.id, liveTeaching } })).id;
}
const read = (id: string) => prisma.message.findUniqueOrThrow({ where: { id }, select: { transcribedBody: true, translatedTranscript: true } });

beforeEach(() => {
  asr.transcribeOnServer.mockReset().mockResolvedValue({ lang: 'en', text: 'good morning' });
});

const run = (id: string) => attemptMessageAudioTranscription(id, 'k', 'audio/mp4', { attempts: 1, timeoutMs: 500 });

beforeEach(() => {
  vi.stubEnv('ASR_GROUPS', 'all');
});
afterEach(() => vi.unstubAllEnvs());

describe('voice messages and teachings in groups', () => {
  it('TinyASR hears, Claude corrects and translates, in every group; the mark only in a test group', async () => {
    for (const id of [await voice('Headquarters Assembly'), await voice('Headquarters Assembly', true)]) {
      expect(await run(id)).toBe('done');
      expect(await read(id)).toEqual({ transcribedBody: 'Good morning.', translatedTranscript: 'Bonjour.' });
    }
    const test = await voice('The Test Group');
    await run(test);
    expect(await read(test)).toEqual({ transcribedBody: '🧪 Good morning.', translatedTranscript: '🧪 Bonjour.' });
  });

  it('writes the words of a teaching too, without the mark', async () => {
    expect(await transcribeAudioOnly(Buffer.from('sound').toString('base64'), 'audio/mp4')).toEqual({ detectedLanguage: 'en', transcript: 'Good morning.' });
    expect(asr.transcribeOnServer).toHaveBeenCalledTimes(1);
  });

  it('can be kept to test groups, or stopped, from the server settings', async () => {
    vi.stubEnv('ASR_GROUPS', 'test');
    await run(await voice('Headquarters Assembly'));
    vi.stubEnv('ASR_GROUPS', 'off');
    await run(await voice('The Test Group'));
    expect(asr.transcribeOnServer).not.toHaveBeenCalled();
  });
});
