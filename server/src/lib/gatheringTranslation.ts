import { prisma } from './prisma';
import { getObjectStream } from './storage';
import { isTranslationConfigured, scheduleTranslationRetry, transcribeAndTranslateAudio, type TranslationOutcome } from './translation';

// Translation in the Meditation and Prayer Room (the founder, 12 December 2026): a voice recorded in one language only (a member's
// sharing, a leader's word) is written down and translated into the other language, once, on the server, a few seconds after it
// arrives. Everyone then reads it in their language under the voice: one line, subtitles while it plays, the whole text on a tap.
// A voice recorded in both languages needs nothing. Best effort: a failure is tried again later (lib/translationRetry.ts), and the
// room works exactly the same without it.

type Kind = 'SHARING' | 'WORD';
const MAX_BYTES = 15 * 1024 * 1024;

async function toBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

/** The one recording to translate (null when there are two languages, none, or it was already done). */
function single(row: { enKey: string | null; enMime: string | null; frKey: string | null; frMime: string | null; transcribedAt: Date | null } | null) {
  if (!row || row.transcribedAt) return null;
  if (row.enKey && row.frKey) return null;
  if (row.enKey) return { key: row.enKey, mime: row.enMime ?? 'audio/webm' };
  if (row.frKey) return { key: row.frKey, mime: row.frMime ?? 'audio/webm' };
  return null;
}

/** One try at writing down and translating one voice of the room. */
export async function attemptGatheringTranslation(kind: Kind, id: string, opts: { attempts?: number } = {}): Promise<TranslationOutcome> {
  if (!isTranslationConfigured()) return 'skip';
  const select = { enKey: true, enMime: true, frKey: true, frMime: true, transcribedAt: true } as const;
  const row = kind === 'SHARING' ? await prisma.gatheringSharing.findUnique({ where: { id }, select }) : await prisma.gatheringWord.findUnique({ where: { id }, select });
  const clip = single(row);
  if (!clip) return 'skip';
  const object = await getObjectStream({ storageKey: clip.key }).catch(() => null);
  if (!object) return 'retry';
  if (object.contentLength && object.contentLength > MAX_BYTES) return 'skip';
  const buffer = await toBuffer(object.body as NodeJS.ReadableStream).catch(() => null);
  if (!buffer) return 'retry';
  const result = await transcribeAndTranslateAudio(buffer.toString('base64'), clip.mime.split(';')[0], opts);
  if (!result) return 'retry';
  const data = { spokenLang: result.detectedLanguage, transcript: result.transcript, translated: result.translatedTranscript, transcribedAt: new Date() };
  try {
    if (kind === 'SHARING') await prisma.gatheringSharing.update({ where: { id }, data });
    else await prisma.gatheringWord.update({ where: { id }, data });
    return 'done';
  } catch {
    return 'skip'; // removed meanwhile
  }
}

/** Fire-and-forget after a voice arrives; a retryable failure is queued for later. Never throws. */
export function translateGatheringVoice(kind: Kind, id: string): void {
  void attemptGatheringTranslation(kind, id)
    .then((r) => (r === 'retry' ? scheduleTranslationRetry(kind === 'SHARING' ? 'GATHERING_SHARING' : 'GATHERING_WORD', id) : undefined))
    .catch(() => {});
}

/** What the room shows under a voice: the words in the language spoken, and in the other one. */
export function translationView(row: { enKey?: string | null; frKey?: string | null; spokenLang: string | null; transcript: string | null; translated: string | null; transcribedAt: Date | null; createdAt: Date }, now = Date.now()) {
  const oneLanguage = Boolean(row.enKey) !== Boolean(row.frKey);
  if (!oneLanguage) return null;
  if (row.transcribedAt && row.transcript && row.translated && (row.spokenLang === 'en' || row.spokenLang === 'fr')) {
    return { spoken: row.spokenLang as 'en' | 'fr', original: row.transcript, translated: row.translated, pending: false };
  }
  // Still being worked on (shown as "Translating…" for a while, then nothing if it could not be done).
  if (!row.transcribedAt && isTranslationConfigured() && now - row.createdAt.getTime() < 30 * 60 * 1000) return { spoken: (row.enKey ? 'en' : 'fr') as 'en' | 'fr', original: '', translated: '', pending: true };
  return null;
}
