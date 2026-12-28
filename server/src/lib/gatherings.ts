import { readOnce, sharedReads, type ReadOnce } from './roomShare';
import { translateGatheringVoice } from './gatheringTranslation';
import { Prisma, type AssemblyEvent } from '@prisma/client';
import { prisma } from './prisma';
import { getOrCreateConversation } from './communityConversation';
import { centralAdminPerson } from './trainingWelcome';
import { isCentralAdminPerson } from './centralAdmin';
import { profilePhotoPath } from './profilePhoto';
import { tokensStartAt } from './tokens';
import { createShares } from './tokenShares';
import { blockAt, capToBlock, fixedRewardAt, GATHERING_REWARD, round6 } from './tokenProtocol';
import { isAllowedAttachmentMime, isStorageKeyForCommunity, maxBytesForMime } from './attachmentPolicy';
import { headObject, isStorageConfigured } from './storage';
import { pushToPersonsLocalized } from './pushLocalized';
import { canLeadPrayer, prayerInfo, prayerRows } from './prayerRounds';
import { roomInfo } from './gatheringRoom';
import { placeFor, PARTS_MAX } from './gatheringQueue';
import { suspendedIds, suspensionOf } from './gatheringSuspension';
import { getHeadquartersCommunityId } from './tree';

// A gathering: a group Bible meditation or a group prayer, held in the assembly's chat (decided by the founder on 6 December
// 2026). A card is posted in the chat a few minutes before it starts. On it:
//   - the day's scripture, in the reader's language (written by a leader on the event, in English and French);
//   - the stages: meditate (30 minutes), sharing, closing;
//   - "I was here at the start" (from 5 minutes before the start to 30 minutes after) and "I stayed to the end" (from 10 minutes
//     before the end to 15 minutes after). Both: the member's King's Tokens, once (the same as a teacher's reward: 25);
//   - each member's voice sharing (2 to 3 minutes), recorded in their own language, the other language optional. Nothing is
//     translated. The founder's sharing is shown first, as "The founder's word", and may carry written words.

const MIN = 60 * 1000;
export const CARD_POST_BEFORE_MS = 5 * MIN;
export const START_OPENS_BEFORE_MS = 5 * MIN;
export const START_CLOSES_AFTER_MS = 30 * MIN;
export const END_OPENS_BEFORE_MS = 10 * MIN;
export const END_CLOSES_AFTER_MS = 15 * MIN;
/** The first part of the time line (meditate quietly / scripture and prayer topics) and the closing, unless the leader set others. */
export const OPENING_MINUTES = { MEDITATION: 30, PRAYER: 15 } as const;
export const CLOSING_MINUTES = 10;
/** Sharings can still be sent this long after the end (someone who finishes recording late). */
export const SHARING_CLOSES_AFTER_MS = 2 * 60 * MIN;
/** A member's sharing: 3 to 5 minutes (the central admin, 10 December 2026); a little room for the recorder's count. */
export const MEMBER_MAX_MS = 5 * MIN + 10_000;
export const FOUNDER_MAX_MS = 20 * MIN;
export const NOTE_MAX = 4000;

export type GatheringStage = 'BEFORE' | 'MEDITATE' | 'SHARING' | 'CLOSING' | 'ENDED';

export class GatheringError extends Error {
  constructor(message: string, public status = 400, public code?: string) {
    super(message);
  }
}

interface Times {
  startsAt: Date;
  endsAt: Date;
  gatheringKind?: 'MEDITATION' | 'PRAYER' | null;
  openingMinutes?: number | null;
  closingMinutes?: number | null;
}

/** The time line's two moments: when the first part ends and when the closing starts. */
export function timelineOf(e: Times) {
  const s = e.startsAt.getTime();
  const end = e.endsAt.getTime();
  // A meditation has no time of its own set aside (the founder, 27 December 2026: it is done during the day): sharing starts it. An older
  // "group prayer" keeps its first part for the prayer topics.
  const opening = (e.gatheringKind === 'PRAYER' ? (e.openingMinutes ?? OPENING_MINUTES.PRAYER) : 0) * MIN;
  const closing = (e.closingMinutes ?? CLOSING_MINUTES) * MIN;
  const openingEnd = Math.min(s + opening, end);
  const closingFrom = Math.max(end - closing, openingEnd);
  return { openingEnd, closingFrom };
}

export function stageOf(e: Times, now: number): GatheringStage {
  const s = e.startsAt.getTime();
  const end = e.endsAt.getTime();
  if (now < s) return 'BEFORE';
  if (now >= end) return 'ENDED';
  const { openingEnd: meditateEnd, closingFrom } = timelineOf(e);
  if (now < meditateEnd) return 'MEDITATE';
  if (now < closingFrom) return 'SHARING';
  return 'CLOSING';
}

export function windowsOf(e: Times) {
  const s = e.startsAt.getTime();
  const end = e.endsAt.getTime();
  return {
    startOpensAt: new Date(s - START_OPENS_BEFORE_MS),
    startClosesAt: new Date(Math.min(s + START_CLOSES_AFTER_MS, end)),
    endOpensAt: new Date(Math.max(end - END_OPENS_BEFORE_MS, s)),
    endClosesAt: new Date(end + END_CLOSES_AFTER_MS),
  };
}

/**
 * The leader runs the evening (decided by the central admin on 11 December 2026): the room opens at the start in a quiet "Welcome"
 * and nothing moves by itself. Members may contribute only once a leader has opened contributions, and give prayer requests only
 * once a leader has opened them. If no leader has steered anything within 20 minutes of the start (a day without a leader), the
 * clock takes over, as it always did.
 */
export const CLOCK_TAKES_OVER_AFTER_MS = 20 * MIN;
type Running = Pick<AssemblyEvent, 'startsAt' | 'endsAt' | 'closedAt' | 'roomStep' | 'contributionsOpenedAt' | 'topicsOpenedAt' | 'topicsOn' | 'openingMinutes' | 'closingMinutes' | 'gatheringKind'>;
const clockMode = (e: Pick<Running, 'startsAt' | 'roomStep'>, now: number) => !e.roomStep && now >= e.startsAt.getTime() + CLOCK_TAKES_OVER_AFTER_MS;
/** Whether members may send their contributions now. */
export function contributionsOpen(e: Running, now: Date | number): boolean {
  const t = typeof now === 'number' ? now : now.getTime();
  if (e.closedAt) return false;
  if (e.contributionsOpenedAt) return true;
  return clockMode(e, t) && (stageOf(e, t) === 'SHARING' || stageOf(e, t) === 'CLOSING');
}
/** Whether members may give prayer requests now. */
export function topicsOpen(e: Running, now: Date | number): boolean {
  const t = typeof now === 'number' ? now : now.getTime();
  if (e.closedAt) return false;
  if (e.topicsOpenedAt) return true;
  return e.topicsOn && clockMode(e, t);
}

const sharingOpen = (e: Times, now: number) => now >= e.startsAt.getTime() - START_OPENS_BEFORE_MS && now < e.endsAt.getTime() + SHARING_CLOSES_AFTER_MS;

/** Posts the card of every gathering about to start (once each). Returns how many were posted. */
/** The days (Cameroon time, YYYY-MM-DD, comma separated in NO_GATHERING_CARD_DATES) on which no gathering card is posted: the event stays
 * on the calendar and is not cancelled, the group simply does not get a card (the founder chooses this for an evening held another way). */
export function cardSkippedOn(startsAt: Date, setting = process.env.NO_GATHERING_CARD_DATES): boolean {
  const days = String(setting ?? '').split(',').map((d) => d.trim()).filter(Boolean);
  if (days.length === 0) return false;
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Douala', year: 'numeric', month: '2-digit', day: '2-digit' }).format(startsAt);
  return days.includes(day);
}

export async function postDueGatheringCards(now = Date.now()): Promise<number> {
  const waiting = await prisma.assemblyEvent.findMany({
    where: { gatheringKind: { not: null }, cancelledAt: null, gatheringMessageId: null, startsAt: { lte: new Date(now + CARD_POST_BEFORE_MS) }, endsAt: { gt: new Date(now) } },
    select: { id: true, communityId: true, createdByPersonId: true, title: true, titleFr: true, startsAt: true },
  });
  const due = waiting.filter((e) => !cardSkippedOn(e.startsAt));
  if (due.length === 0) return 0;
  const founder = (await centralAdminPerson())?.id ?? null;
  let posted = 0;
  for (const e of due) {
    const sender = founder ?? e.createdByPersonId;
    if (!sender) continue;
    const conversation = await getOrCreateConversation(e.communityId);
    // The words are what the chat list shows as the last message (the card itself is drawn by the app).
    const body = `🎙 ${e.title}${e.titleFr && e.titleFr !== e.title ? ` / ${e.titleFr}` : ''}`;
    const message = await prisma.message.create({ data: { conversationId: conversation.id, senderPersonId: sender, kind: 'GATHERING', body, createdAt: new Date(now) } });
    // Claimed only if still free, so two servers never post the card twice.
    const claimed = await prisma.assemblyEvent.updateMany({ where: { id: e.id, gatheringMessageId: null }, data: { gatheringMessageId: message.id } });
    if (claimed.count === 0) {
      await prisma.message.delete({ where: { id: message.id } }).catch(() => {});
      continue;
    }
    posted += 1;
  }
  return posted;
}

/** Whether this gathering gives King's Tokens for presence: those of Headquarters only (decided by the founder on 6 December 2026). */
export async function givesTokens(eventId: string): Promise<boolean> {
  const [event, hq] = await Promise.all([prisma.assemblyEvent.findUnique({ where: { id: eventId }, select: { communityId: true } }), getHeadquartersCommunityId()]);
  return Boolean(event && hq && event.communityId === hq);
}

/** Whether the member did something on the gathering's card: recorded a sharing, gave a prayer topic, or joined a prayer. */
export async function tookPart(eventId: string, personId: string): Promise<boolean> {
  const [sharing, topic, voice] = await Promise.all([
    prisma.gatheringSharing.findFirst({ where: { eventId, personId }, select: { id: true } }),
    prisma.prayerTopic.findFirst({ where: { eventId, personId }, select: { id: true } }),
    prisma.prayerVoice.findFirst({ where: { personId, round: { eventId } }, select: { id: true } }),
  ]);
  return Boolean(sharing || topic || voice);
}

/** After an act on the card: the presence reward, when the member was there at the start and at the end. */
export async function awardPresenceFor(eventId: string, personId: string, now = new Date()): Promise<number> {
  const presence = await prisma.gatheringPresence.findUnique({ where: { eventId_personId: { eventId, personId } }, select: { id: true } });
  return presence ? awardPresence(presence.id, now).catch(() => 0) : 0;
}

/** The minutes of presence that count as "at least half the time": half of the live part (start to the closing, or to the planned end). */
export function requiredMinutes(event: { startsAt: Date; endsAt: Date; closedAt?: Date | null }): number {
  const end = event.closedAt ?? event.endsAt;
  return Math.max(1, Math.ceil((end.getTime() - event.startsAt.getTime()) / MIN / 2));
}

/**
 * Whether a member earned the presence reward. Since 10 December 2026 presence is measured by itself: the room was open on their
 * screen for at least half the live time, and they did one thing: a reaction, the closing "Amen, I was here", a sharing, a prayer
 * topic, or a prayer joined. (The older way, the two taps at the start and the end, still counts for cards already posted.)
 */
export async function presenceEligible(
  presence: { eventId: string; personId: string; startAt: Date | null; endAt: Date | null; minutes: number; amenAt: Date | null },
  /** What the room has already read about this person (nothing is asked again then). */
  known?: { event: { startsAt: Date; endsAt: Date; closedAt: Date | null }; suspended: boolean; acted: boolean; reacted: boolean },
): Promise<boolean> {
  if (known) return !known.suspended && earned(presence, known.event, known.acted, known.reacted);
  const event = await prisma.assemblyEvent.findUnique({ where: { id: presence.eventId }, select: { startsAt: true, endsAt: true, closedAt: true } });
  if (!event) return false;
  // A person paused in the room earns nothing for it.
  if (await suspensionOf(presence.personId, presence.eventId)) return false;
  const [acted, reacted] = await Promise.all([tookPart(presence.eventId, presence.personId), prisma.gatheringReaction.count({ where: { eventId: presence.eventId, personId: presence.personId } })]);
  return earned(presence, event, acted, reacted > 0);
}
function earned(presence: { startAt: Date | null; endAt: Date | null; minutes: number; amenAt: Date | null }, event: { startsAt: Date; endsAt: Date; closedAt: Date | null }, acted: boolean, reacted: boolean): boolean {
  if (presence.startAt && presence.endAt && acted) return true;
  return presence.minutes >= requiredMinutes(event) && Boolean(presence.amenAt || reacted || acted);
}

/** This person's presence in the gathering. */
export function presenceOf(eventId: string, personId: string, own: ReadOnce) {
  return own('presence', () =>
    prisma.gatheringPresence.findUnique({ where: { eventId_personId: { eventId, personId } }, select: { id: true, eventId: true, personId: true, startAt: true, endAt: true, minutes: true, amenAt: true } }),
  );
}

/** The King's Tokens for presence (once per gathering). Returns what was given. */
export async function awardPresence(presenceId: string, now = new Date()): Promise<number> {
  const presence = await prisma.gatheringPresence.findUnique({ where: { id: presenceId }, select: { id: true, personId: true, eventId: true, startAt: true, endAt: true, minutes: true, amenAt: true } });
  if (!presence) return 0;
  // Only the gatherings of Headquarters give King's Tokens: a gathering in another group (a test group) gives none.
  if (!(await givesTokens(presence.eventId))) return 0;
  if (!(await presenceEligible(presence))) return 0;
  const started = await tokensStartAt();
  if (!started || started.getTime() > now.getTime()) return 0;
  const block = blockAt(now);
  const full = fixedRewardAt(GATHERING_REWARD, block);
  try {
    const given = await prisma.$transaction(async (tx) => {
      const existing = await tx.tokenEntry.findUnique({ where: { gatheringPresenceId: presenceId }, select: { id: true } });
      if (existing) return 0;
      const tokens = await capToBlock(tx, block, round6(full));
      if (tokens <= 0) return 0;
      const entry = await tx.tokenEntry.create({
        data: { personId: presence.personId, kind: 'EARNED', reason: 'GATHERING_PRESENCE', amount: new Prisma.Decimal(tokens), gatheringPresenceId: presenceId, blockNumber: block, createdAt: now },
      });
      await createShares(tx, { id: entry.id, amount: tokens, createdAt: now, blockNumber: block });
      return tokens;
    });
    if (given > 0) {
      void pushToPersonsLocalized([presence.personId], (french) =>
        french
          ? { title: '👑 Merci d\'avoir été présent', body: `${given} points King's Token pour votre présence.`, url: '/member/tokens', tag: `gathering-${presence.eventId}` }
          : { title: '👑 Thank you for being present', body: `${given} King's Token points for your presence.`, url: '/member/tokens', tag: `gathering-${presence.eventId}` },
      );
    }
    return given;
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return 0;
    throw err;
  }
}

/** A person who was told they are paused cannot record, comment or react (one who was not told is let through, but is not seen). */
export async function assertNotPaused(personId: string, eventId: string, now = new Date()) {
  const s = await suspensionOf(personId, eventId, now);
  if (s?.told) throw new GatheringError('You are paused in this room: you can listen, but not take part for now.', 403, 'SUSPENDED');
}

export async function loadGathering(eventId: string) {
  const event = await prisma.assemblyEvent.findUnique({ where: { id: eventId } });
  if (!event || !event.gatheringKind) throw new GatheringError('Gathering not found.', 404, 'NOT_FOUND');
  return event as typeof event & { gatheringKind: 'MEDITATION' | 'PRAYER' };
}

/** "I was here at the start" / "I stayed to the end". */
export async function markPresence(personId: string, eventId: string, phase: 'START' | 'END', now = new Date()) {
  const event = await loadGathering(eventId);
  if (event.cancelledAt) throw new GatheringError('This gathering was cancelled.', 409, 'CANCELLED');
  const w = windowsOf(event);
  const t = now.getTime();
  const [opens, closes] = phase === 'START' ? [w.startOpensAt, w.startClosesAt] : [w.endOpensAt, w.endClosesAt];
  if (t < opens.getTime()) throw new GatheringError('Not open yet.', 409, 'NOT_YET');
  if (t > closes.getTime()) throw new GatheringError('Closed.', 409, 'CLOSED');
  const field = phase === 'START' ? 'startAt' : 'endAt';
  const presence = await prisma.gatheringPresence.upsert({
    where: { eventId_personId: { eventId, personId } },
    create: { eventId, personId, [field]: now },
    update: {},
  });
  if (!presence[field]) await prisma.gatheringPresence.updateMany({ where: { id: presence.id, [field]: null }, data: { [field]: now } });
  const tokens = await awardPresence(presence.id, now);
  return { tokens };
}

export interface ClipIn {
  storageKey: string;
  mimeType: string;
  byteSize: number;
  durationMs: number;
}

/** A recording uploaded to the assembly's storage: its place, type, size and length are checked, and that it really arrived. */
export async function verifyClip(clip: ClipIn, communityId: string, maxMs: number): Promise<void> {
  if (!isStorageKeyForCommunity(clip.storageKey, communityId)) throw new GatheringError('Invalid recording reference.');
  if (!clip.mimeType.startsWith('audio/') || !isAllowedAttachmentMime(clip.mimeType)) throw new GatheringError('Unsupported recording type.');
  if (clip.byteSize > (maxBytesForMime(clip.mimeType) ?? 0)) throw new GatheringError('The recording is too large.');
  if (clip.durationMs > maxMs) throw new GatheringError('The recording is too long.', 400, 'TOO_LONG');
  if (!isStorageConfigured()) throw new GatheringError('Recordings are not available right now.', 503);
  const head = await headObject({ storageKey: clip.storageKey });
  if (!head || head.contentLength !== clip.byteSize || (head.contentType && head.contentType !== clip.mimeType)) throw new GatheringError('The recording could not be verified.');
}

/**
 * Saves a voice sharing. A member's parts stay together as one sharing (up to three); the central admin's and the leaders' items
 * are never joined: each one has its own place in the line.
 */
export async function saveSharing(personId: string, eventId: string, input: { en?: ClipIn | null; fr?: ClipIn | null; note?: string | null }, now = new Date()) {
  const event = await loadGathering(eventId);
  if (event.cancelledAt) throw new GatheringError('This gathering was cancelled.', 409, 'CANCELLED');
  if (!sharingOpen(event, now.getTime())) throw new GatheringError('Sharing is closed.', 409, 'CLOSED');
  if (event.closedAt) throw new GatheringError('The room is closed.', 409, 'CLOSED');
  await assertNotPaused(personId, eventId, now);
  if (!input.en && !input.fr) throw new GatheringError('Please record your sharing first.', 400, 'EMPTY');
  const founder = await isCentralAdminPerson(personId);
  const leader = founder || (await canLeadPrayer(personId, eventId));
  // While the live is on, somebody whose network is weak may record instead of speaking in it, also before the sharing is opened.
  if (!leader && !contributionsOpen(event, now) && !(await prisma.liveEvent.count({ where: { gatheringId: eventId, status: 'LIVE' } }))) throw new GatheringError('The leader has not opened contributions yet.', 409, 'NOT_OPEN');
  const maxMs = founder ? FOUNDER_MAX_MS : MEMBER_MAX_MS;
  for (const clip of [input.en, input.fr]) if (clip) await verifyClip(clip, event.communityId, maxMs);
  if (input.en && input.fr && input.en.storageKey === input.fr.storageKey) throw new GatheringError('Duplicate recording reference.');
  if (!leader && (await prisma.gatheringSharing.count({ where: { eventId, personId } })) >= PARTS_MAX) throw new GatheringError('You can send up to three parts. Remove one to record again.', 409, 'TOO_MANY');
  const clipData = (clip: ClipIn | null | undefined, lang: 'en' | 'fr') =>
    clip
      ? { [`${lang}Key`]: clip.storageKey, [`${lang}Mime`]: clip.mimeType, [`${lang}Bytes`]: clip.byteSize, [`${lang}DurationMs`]: Math.round(clip.durationMs) }
      : { [`${lang}Key`]: null, [`${lang}Mime`]: null, [`${lang}Bytes`]: null, [`${lang}DurationMs`]: null };
  const note = founder ? (input.note ?? '').trim().slice(0, NOTE_MAX) || null : null;
  const position = await placeFor(eventId, personId, !leader);
  const saved = await prisma.gatheringSharing.create({
    data: { eventId, personId, position, createdAt: now, note, ...clipData(input.en, 'en'), ...clipData(input.fr, 'fr') } as Prisma.GatheringSharingUncheckedCreateInput,
  });
  await awardPresenceFor(eventId, personId, now);
  // Recorded in one language only: written down and translated for those who follow in the other (in the background).
  translateGatheringVoice('SHARING', saved.id);
  return saved.id;
}

/** Removes a sharing: the member's own, or any (the central admin). */
export async function removeSharing(personId: string, eventId: string, sharingId: string) {
  const s = await prisma.gatheringSharing.findUnique({ where: { id: sharingId }, select: { id: true, eventId: true, personId: true } });
  if (!s || s.eventId !== eventId) throw new GatheringError('Sharing not found.', 404);
  if (s.personId !== personId && !(await isCentralAdminPerson(personId))) throw new GatheringError('Only the person who shared can remove it.', 403);
  await prisma.gatheringSharing.delete({ where: { id: sharingId } });
}

/** The storage key of one language of a sharing (for a download link), after checking it belongs to this gathering. */
export async function sharingKey(eventId: string, sharingId: string, lang: 'en' | 'fr'): Promise<string> {
  const s = await prisma.gatheringSharing.findUnique({ where: { id: sharingId }, select: { eventId: true, enKey: true, frKey: true } });
  const key = s && s.eventId === eventId ? (lang === 'en' ? s.enKey : s.frKey) : null;
  if (!key) throw new GatheringError('Recording not found.', 404);
  return key;
}

const personSelect = { id: true, name: true, photoStorageKey: true, photoUpdatedAt: true } as const;
const FACES = 8;

/**
 * Everything the card shows, for one member, in their language. `shared`: a phone looking again (what is the same for everybody is
 * read once a second for the whole room); left out after a change, so that the person who made it sees it at once.
 */
export async function gatheringInfo(eventId: string, viewerId: string, lang: 'en' | 'fr', now = new Date(), opts: { shared?: boolean } = {}) {
  const shared = opts.shared ? sharedReads(eventId) : readOnce();
  const own = readOnce();
  const [event, founder] = await Promise.all([shared('event', () => loadGathering(eventId)), shared('founder', centralAdminPerson)]);
  const [presentCount, faces, mine, sharings, reward] = await Promise.all([
    shared('present-count', () => prisma.gatheringPresence.count({ where: { eventId, startAt: { not: null } } })),
    shared('present-faces', () => prisma.gatheringPresence.findMany({ where: { eventId, startAt: { not: null } }, orderBy: { startAt: 'asc' }, take: FACES, select: { person: { select: personSelect } } })),
    presenceOf(eventId, viewerId, own),
    shared('sharings', () => prisma.gatheringSharing.findMany({ where: { eventId }, orderBy: { createdAt: 'desc' }, include: { person: { select: personSelect } } })),
    shared('gives-tokens', () => givesTokens(eventId)).then((yes) => (yes ? fixedRewardAt(GATHERING_REWARD, blockAt(now)) : 0)),
  ]);
  const myTokens = mine ? await prisma.tokenEntry.findUnique({ where: { gatheringPresenceId: mine.id }, select: { amount: true } }) : null;
  const french = lang === 'fr';
  const clip = (key: string | null, ms: number | null, bytes: number | null) => (key ? { durationMs: ms ?? 0, byteSize: bytes ?? 0 } : null);
  const item = (s: (typeof sharings)[number]) => ({
    id: s.id,
    personId: s.personId,
    name: s.person.name,
    photoUrl: profilePhotoPath(s.person),
    isOwn: s.personId === viewerId,
    createdAt: s.createdAt.toISOString(),
    en: clip(s.enKey, s.enDurationMs, s.enBytes),
    fr: clip(s.frKey, s.frDurationMs, s.frBytes),
    note: s.note,
  });
  const t = now.getTime();
  const w = windowsOf(event);
  const line = timelineOf(event);
  const prayer = await prayerInfo(event, viewerId, founder?.id === viewerId, now, shared, own);
  // Whether they did something in the gathering (the same question as tookPart), from what is already read.
  const { topics, rounds } = await prayerRows(eventId, shared);
  const acted = sharings.some((s) => s.personId === viewerId) || topics.some((x) => x.personId === viewerId) || rounds.some((r) => r.voices.some((v) => v.personId === viewerId));
  const room = await roomInfo(event, viewerId, prayer.canLead, now, shared, own, acted);
  // A muted voice, or one from a paused person, is seen by the leaders and by the person who sent it only.
  const hidden = await suspendedIds(eventId, now, shared);
  const visible = sharings.filter((s) => prayer.canLead || s.personId === viewerId || (!s.mutedAt && !hidden.has(s.personId)));
  const founderSharing = founder ? visible.find((s) => s.personId === founder.id) : undefined;
  return {
    eventId: event.id,
    communityId: event.communityId,
    kind: event.gatheringKind,
    title: french && event.titleFr ? event.titleFr : event.title,
    startsAt: event.startsAt.toISOString(),
    endsAt: event.endsAt.toISOString(),
    cancelled: Boolean(event.cancelledAt),
    stage: stageOf(event, t),
    scriptureRef: event.scriptureRef,
    // The reader's language first; the other one when only it was written.
    scripture: (french ? event.scriptureFr || event.scriptureEn : event.scriptureEn || event.scriptureFr) ?? null,
    direction: (french ? event.directionFr || event.directionEn : event.directionEn || event.directionFr) ?? null,
    questions: ((french ? event.questionsFr || event.questionsEn : event.questionsEn || event.questionsFr) ?? '')
      .split('\n')
      .map((q) => q.trim())
      .filter(Boolean),
    // The time line: the first part ends at openingEndsAt, the closing starts at closingAt.
    openingEndsAt: new Date(line.openingEnd).toISOString(),
    closingAt: new Date(line.closingFrom).toISOString(),
    present: { count: presentCount, faces: faces.map((f) => ({ personId: f.person.id, name: f.person.name, photoUrl: profilePhotoPath(f.person) })) },
    mine: { startAt: mine?.startAt?.toISOString() ?? null, endAt: mine?.endAt?.toISOString() ?? null, tokens: myTokens ? round6(myTokens.amount.toNumber()) : null, tookPart: acted },
    windows: { startOpensAt: w.startOpensAt.toISOString(), startClosesAt: w.startClosesAt.toISOString(), endOpensAt: w.endOpensAt.toISOString(), endClosesAt: w.endClosesAt.toISOString() },
    reward,
    sharingOpen: !event.cancelledAt && sharingOpen(event, t) && (contributionsOpen(event, now) || prayer.canLead),
    isFounder: founder?.id === viewerId,
    maxMs: founder?.id === viewerId ? FOUNDER_MAX_MS : MEMBER_MAX_MS,
    founderWord: founderSharing ? item(founderSharing) : null,
    sharings: visible.filter((s) => s !== founderSharing).map(item),
    ...prayer,
    room,
  };
}

export type GatheringInfo = Awaited<ReturnType<typeof gatheringInfo>>;

/** The cards in a page of chat messages: message id -> event id. */
export async function gatheringCardEvents(messageIds: string[]): Promise<Map<string, string>> {
  if (messageIds.length === 0) return new Map();
  const rows = await prisma.assemblyEvent.findMany({ where: { gatheringMessageId: { in: messageIds } }, select: { id: true, gatheringMessageId: true } });
  return new Map(rows.map((r) => [r.gatheringMessageId as string, r.id]));
}
