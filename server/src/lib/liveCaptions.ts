import { prisma } from './prisma';
import { LiveError } from './liveEvents';
import { hasConversationAccess } from './communityConversation';
import { pokeLiveEvent } from './liveLine';
import { transcribeAndTranslateClip } from './translation';

// Live captions: the voice of whoever speaks is cut by their own page into short clips at natural pauses (a few seconds each) and sent here;
// each clip is written down and translated in one quick call, kept, and shown to everyone in the language they choose (a few seconds behind).
// Best effort: when the translation service is busy a clip is simply skipped; the live event itself is never affected.

const MIN_GAP_MS = 1200;
const MAX_BYTES = 1_500_000;
const AUDIO_TYPES = /^audio\/(webm|ogg|mp4|mpeg|wav|x-m4a|aac)(;|$)/i;
const lastAt = new Map<string, number>();

// Said by a voice that heard nothing: the usual inventions of speech recognition on silence.
const JUNK = /^(thank you\.?|thanks for watching\.?|merci\.?|merci d'avoir regardé\.?|\.+|you)$/i;

export type CaptionResult = { added: true; id: number } | { added: false; reason: 'silent' | 'unavailable' | 'too-fast' };

export async function addCaption(eventId: string, personId: string, audio: Buffer, mime: string): Promise<CaptionResult> {
  if (!AUDIO_TYPES.test(mime)) throw new LiveError(415, 'This kind of sound cannot be captioned.', 'BAD_AUDIO');
  if (audio.length === 0 || audio.length > MAX_BYTES) throw new LiveError(413, 'The clip is too long.', 'BAD_AUDIO');
  const ev = await prisma.liveEvent.findUnique({ where: { id: eventId } });
  if (!ev) throw new LiveError(404, 'This live event does not exist.');
  if (ev.status !== 'LIVE') throw new LiveError(409, 'This live event has ended.', 'ENDED');
  // Only the host and the person whose turn it is can caption (their voice is the one in the room).
  if (ev.hostPersonId !== personId) {
    const speaking = await prisma.liveHand.findFirst({ where: { eventId, personId, status: 'SPEAKING' }, select: { id: true } });
    if (!speaking) throw new LiveError(403, 'Only the person speaking can send captions.', 'NOT_SPEAKING');
  }
  const now = Date.now();
  if (now - (lastAt.get(eventId) ?? 0) < MIN_GAP_MS) return { added: false, reason: 'too-fast' };
  lastAt.set(eventId, now);
  if (lastAt.size > 300) lastAt.delete(lastAt.keys().next().value as string);

  const result = await transcribeAndTranslateClip(audio.toString('base64'), mime.split(';')[0]);
  if (!result) return { added: false, reason: 'unavailable' };
  const text = result.transcript.trim();
  if (text.length < 2 || !result.translatedTranscript.trim() || JUNK.test(text)) return { added: false, reason: 'silent' };
  const row = await prisma.liveCaption.create({
    data: {
      eventId,
      speakerPersonId: personId,
      lang: result.detectedLanguage,
      original: text,
      en: result.detectedLanguage === 'en' ? text : result.translatedTranscript,
      fr: result.detectedLanguage === 'fr' ? text : result.translatedTranscript,
    },
  });
  pokeLiveEvent(ev.communityId);
  return { added: true, id: row.id };
}

/** The captions after one the viewer already has (the latest 30 when none), oldest first. */
export async function captionsAfter(eventId: string, viewerPersonId: string, afterId: number) {
  const ev = await prisma.liveEvent.findUnique({ where: { id: eventId }, select: { communityId: true, hostPersonId: true } });
  if (!ev) throw new LiveError(404, 'This live event does not exist.');
  if (ev.hostPersonId !== viewerPersonId && !(await hasConversationAccess(viewerPersonId, ev.communityId))) throw new LiveError(403, 'This live event is for the members of this group.', 'NO_ACCESS');
  const rows =
    afterId > 0
      ? await prisma.liveCaption.findMany({ where: { eventId, id: { gt: afterId } }, orderBy: { id: 'asc' }, take: 100 })
      : (await prisma.liveCaption.findMany({ where: { eventId }, orderBy: { id: 'desc' }, take: 30 })).reverse();
  const people = await prisma.person.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.speakerPersonId))] } }, select: { id: true, name: true } });
  const names = new Map(people.map((p) => [p.id, p.name]));
  return rows.map((r) => ({ id: r.id, speakerPersonId: r.speakerPersonId, speakerName: names.get(r.speakerPersonId) ?? '', lang: r.lang as 'en' | 'fr', original: r.original, en: r.en, fr: r.fr, createdAt: r.createdAt.toISOString() }));
}
