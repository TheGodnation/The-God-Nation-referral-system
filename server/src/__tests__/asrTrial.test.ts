import { describe, it, expect, vi, beforeEach } from 'vitest';

// The trial in test groups: an ordinary voice message is heard by TinyASR on the server; other groups and teachings are untouched.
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
import { attemptMessageAudioTranscription } from '../lib/translation';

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

describe('the TinyASR trial', () => {
  it('in a test group, TinyASR hears, Claude corrects and translates, and the text is marked', async () => {
    const id = await voice('The Test Group');
    expect(await attemptMessageAudioTranscription(id, 'k', 'audio/mp4')).toBe('done');
    expect(await read(id)).toEqual({ transcribedBody: '🧪 Good morning.', translatedTranscript: '🧪 Bonjour.' });
  });

  it('is not used in other groups, nor for a teaching', async () => {
    for (const id of [await voice('Headquarters Assembly'), await voice('The Test Group', true)]) await attemptMessageAudioTranscription(id, 'k', 'audio/mp4', { attempts: 1, timeoutMs: 500 });
    expect(asr.transcribeOnServer).not.toHaveBeenCalled();
  });
});
