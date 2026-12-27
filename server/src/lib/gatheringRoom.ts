import { readOnce, type ReadOnce } from './roomShare';
import { translateGatheringVoice, translationView } from './gatheringTranslation';
import { Prisma, type RoomStep } from '@prisma/client';
import { prisma } from './prisma';
import { profilePhotoPath } from './profilePhoto';
import { pushToPersonsLocalized } from './pushLocalized';
import { centralAdminPerson } from './trainingWelcome';
import {
  FOUNDER_MAX_MS,
  CLOCK_TAKES_OVER_AFTER_MS,
  GatheringError,
  NOTE_MAX,
  OPENING_MINUTES,
  assertNotPaused,
  contributionsOpen,
  topicsOpen,
  START_OPENS_BEFORE_MS,
  awardPresence,
  awardPresenceFor,
  loadGathering,
  presenceEligible,
  presenceOf,
  requiredMinutes,
  stageOf,
  tookPart,
  verifyClip,
  type ClipIn,
} from './gatherings';
import { canLeadPrayer } from './prayerRounds';
import { playNext, playNow, queueView, syncQueue } from './gatheringQueue';
import { suspendedIds, suspensionOf } from './gatheringSuspension';
import { reactionTallies, reactionsOf } from './reactionTally';
import { getHeadquartersCommunityId } from './tree';
import { recordingsOf } from './liveRecording';
import { endRoomLive, roomLiveNow, roomLiveView } from './roomLive';

// The Meditation and Prayer Room (decided by the central admin on 10 December 2026). Meditation always comes first; after it the
// day's leaders steer the room live: their word, the sharings, the prayer, then a closing word that everyone goes to at once.
// Presence is measured by itself (the room open on the member's screen, a "still here" every minute); with half of the live time
// and one thing done (a reaction, the closing "Amen, I was here", a sharing, a prayer topic, a prayer joined) the member is present.

const MIN = 60 * 1000;
export const REACTION_KINDS = ['AMEN', 'POWER', 'GLORY', 'LOVE'] as const;
export type ReactionKind = (typeof REACTION_KINDS)[number];
/** A "still here" counts one minute, and no more often than this (so a second phone never counts twice). */
export const PING_EVERY_MS = 55 * 1000;
/** Someone is "listening" when their phone said "still here" this recently. */
export const LISTENING_WITHIN_MS = 150 * 1000;
/** The live part stays open this long after the planned end; then it closes by itself (no closing word). */
export const AUTO_CLOSE_AFTER_MS = 30 * MIN;
export const COMMENT_MAX = 300;
const COMMENTS_SHOWN = 40;
const REACTIONS_RECENT_MS = 20 * 1000;
/** The Headquarters room shows "X joined" for this long after someone comes in. */
const RECENT_JOIN_MS = 90 * 1000;
const ORDERED_KINDS: readonly string[] = ['DIRECTION', 'TEACHING', 'PRAYER_CALL'];
const STEPS_BY_HAND = ['WELCOME', 'MEDITATE', 'WORD', 'SHARING', 'TOPICS', 'PRAYER'] as const;

type Event = Awaited<ReturnType<typeof loadGathering>>;

/** Where the room is now: the leaders' last choice, else the clock (meditate, then sharings until the leaders close). */
export function stepNow(event: Pick<Event, 'startsAt' | 'endsAt' | 'closedAt' | 'roomStep' | 'openingMinutes' | 'closingMinutes' | 'gatheringKind'>, now: number): 'BEFORE' | RoomStep {
  if (event.closedAt) return 'CLOSED';
  if (now < event.startsAt.getTime()) return 'BEFORE';
  if (event.roomStep) return event.roomStep;
  // The leader has not moved anything yet: a quiet welcome (the clock only takes over if nobody leads, see gatherings.ts).
  if (now < event.startsAt.getTime() + CLOCK_TAKES_OVER_AFTER_MS) return 'WELCOME';
  return stageOf(event, now) === 'MEDITATE' ? 'MEDITATE' : 'SHARING';
}

async function lead(personId: string, eventId: string) {
  if (!(await canLeadPrayer(personId, eventId))) throw new GatheringError('Only the leaders of this gathering can do this.', 403, 'NOT_ALLOWED');
}

function liveEvent(event: Event, now: Date) {
  if (event.cancelledAt) throw new GatheringError('This gathering was cancelled.', 409, 'CANCELLED');
  if (now.getTime() > event.endsAt.getTime() + AUTO_CLOSE_AFTER_MS + 2 * 60 * MIN) throw new GatheringError('The room is closed.', 409, 'CLOSED');
}

// ---- Steering ----

/** A leader takes the room to the next step (meditate, my word, sharings, prayer). Everyone's screen follows within seconds. */
export async function setStep(personId: string, eventId: string, step: string, now = new Date()) {
  const event = await loadGathering(eventId);
  await lead(personId, eventId);
  if (event.closedAt) throw new GatheringError('The room is closed.', 409, 'CLOSED');
  if (!(STEPS_BY_HAND as readonly string[]).includes(step)) throw new GatheringError('Unknown step.');
  if (step === 'TOPICS' && (await getHeadquartersCommunityId()) !== event.communityId) throw new GatheringError('This is for the Headquarters room.', 403, 'NOT_HQ');
  // Meditation always has a countdown: the usual number of minutes unless the leader chose another (see startMeditation).
  if (step === 'MEDITATE') return startMeditation(personId, eventId, event.openingMinutes ?? OPENING_MINUTES[event.gatheringKind === 'PRAYER' ? 'PRAYER' : 'MEDITATION'], now);
  await prisma.assemblyEvent.update({
    where: { id: eventId },
    // "Open sharings" is what opens contributions for the members (and they stay open from then on).
    data: { roomStep: step as RoomStep, roomStepAt: now, ...(step === 'SHARING' && !event.contributionsOpenedAt ? { contributionsOpenedAt: now } : {}), ...(step === 'TOPICS' && !event.topicsOpenedAt ? { topicsOpenedAt: now } : {}) },
  });
  // Leaving the sharings stops the voices playing live; coming back to them starts the line again.
  if (step !== 'SHARING') await prisma.gatheringPlayhead.deleteMany({ where: { eventId } });
  // The first time the leader opens the contributions, those in the room are told by phone: "Sharing is open".
  if (step === 'SHARING' && !event.contributionsOpenedAt) await tellRoom(event, personId, 'sharing', now);
}

/** A short phone alert to those who are in the room now (never to the whole community), except the leader who did it. */
async function tellRoom(event: Event, exceptId: string, what: 'sharing' | 'topics', now: Date) {
  // The Headquarters room tells people on the screen (pop-ups and the steps), never by phone: its phone alerts are the leader's own, to those outside the room.
  if ((await getHeadquartersCommunityId()) === event.communityId) return;
  const here = await prisma.gatheringPresence.findMany({ where: { eventId: event.id, lastPingAt: { gt: new Date(now.getTime() - 10 * MIN) } }, select: { personId: true } });
  const ids = here.map((p) => p.personId).filter((id) => id !== exceptId);
  if (!ids.length) return;
  const url = `/member/chats/group/${event.communityId}`;
  void pushToPersonsLocalized(ids, (french) =>
    what === 'sharing'
      ? french
        ? { title: '🎧 À vous de partager !', body: 'Le partage est ouvert : appuyez et parlez.', url, tag: `sharing-${event.id}` }
        : { title: '🎧 Your turn to share!', body: 'Sharing is open: tap and speak.', url, tag: `sharing-${event.id}` }
      : french
        ? { title: '🙏 Besoin de prière ?', body: 'Les sujets de prière sont ouverts : dites-nous.', url, tag: `topics-${event.id}` }
        : { title: '🙏 Need prayer?', body: 'Prayer requests are open: tell us.', url, tag: `topics-${event.id}` },
  );
}

/** The leader starts the meditation with a countdown (minutes he chooses). Everyone sees it; when it ends nothing moves by itself. */
export async function startMeditation(personId: string, eventId: string, minutes: number, now = new Date()) {
  const event = await loadGathering(eventId);
  await lead(personId, eventId);
  if (event.closedAt) throw new GatheringError('The room is closed.', 409, 'CLOSED');
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 180) throw new GatheringError('Choose between 1 and 180 minutes.', 400, 'BAD_MINUTES');
  await prisma.assemblyEvent.update({ where: { id: eventId }, data: { roomStep: 'MEDITATE', roomStepAt: now, meditationEndsAt: new Date(now.getTime() + minutes * MIN), meditationAlertedAt: null } });
  await prisma.gatheringPlayhead.deleteMany({ where: { eventId } });
}

/** More time, or less (a few minutes at a time), when the situation changes. */
export async function adjustMeditation(personId: string, eventId: string, deltaMinutes: number, now = new Date()) {
  const event = await loadGathering(eventId);
  await lead(personId, eventId);
  if (event.closedAt) throw new GatheringError('The room is closed.', 409, 'CLOSED');
  if (!event.meditationEndsAt || event.roomStep !== 'MEDITATE') throw new GatheringError('The meditation has not started.', 409, 'NOT_MEDITATING');
  if (!Number.isInteger(deltaMinutes) || deltaMinutes === 0 || Math.abs(deltaMinutes) > 60) throw new GatheringError('Change the time by up to 60 minutes.', 400, 'BAD_MINUTES');
  const end = new Date(Math.max(now.getTime(), event.meditationEndsAt.getTime() + deltaMinutes * MIN));
  await prisma.assemblyEvent.update({ where: { id: eventId }, data: { meditationEndsAt: end, meditationAlertedAt: end.getTime() > now.getTime() ? null : now } });
}

/** The meditation time is over now (the leader's own choice: no alert is needed). */
export async function finishMeditation(personId: string, eventId: string, now = new Date()) {
  const event = await loadGathering(eventId);
  await lead(personId, eventId);
  if (event.closedAt) throw new GatheringError('The room is closed.', 409, 'CLOSED');
  if (!event.meditationEndsAt) throw new GatheringError('The meditation has not started.', 409, 'NOT_MEDITATING');
  await prisma.assemblyEvent.update({ where: { id: eventId }, data: { meditationEndsAt: now, meditationAlertedAt: now } });
}

/** The leader opens (or closes again) the prayer requests. */
export async function setTopicsOpen(personId: string, eventId: string, open: boolean, now = new Date()) {
  const event = await loadGathering(eventId);
  await lead(personId, eventId);
  if (event.closedAt) throw new GatheringError('The room is closed.', 409, 'CLOSED');
  await prisma.assemblyEvent.update({ where: { id: eventId }, data: { topicsOpenedAt: open ? event.topicsOpenedAt ?? now : null } });
  if (open && !event.topicsOpenedAt) await tellRoom(event, personId, 'topics', now);
}

/**
 * Every minute: a meditation whose time is up tells the leaders by phone (once each time it ends): "Time is up: open contributions?".
 * Nothing moves by itself.
 */
export async function processMeditationAlerts(now = Date.now()): Promise<number> {
  const due = await prisma.assemblyEvent.findMany({
    where: { gatheringKind: { not: null }, closedAt: null, roomStep: 'MEDITATE', meditationEndsAt: { lte: new Date(now) }, meditationAlertedAt: null },
    select: { id: true, communityId: true, title: true, titleFr: true },
  });
  let sent = 0;
  for (const e of due) {
    const claimed = await prisma.assemblyEvent.updateMany({ where: { id: e.id, meditationAlertedAt: null }, data: { meditationAlertedAt: new Date(now) } });
    if (claimed.count === 0) continue;
    const leaders = await prisma.gatheringLeader.findMany({ where: { eventId: e.id }, select: { personId: true } });
    const admin = await centralAdminPerson();
    const ids = [...new Set([...leaders.map((l) => l.personId), ...(admin ? [admin.id] : [])])];
    void pushToPersonsLocalized(ids, (french) =>
      french
        ? { title: '⏰ La méditation est terminée', body: `${e.titleFr || e.title} : ouvrir les contributions ?`, url: `/member/chats/group/${e.communityId}`, tag: `meditation-up-${e.id}` }
        : { title: '⏰ Meditation time is up', body: `${e.title}: open contributions now?`, url: `/member/chats/group/${e.communityId}`, tag: `meditation-up-${e.id}` },
    );
    sent += 1;
  }
  return sent;
}

async function closeRoom(eventId: string, now: Date, by: { personId: string } | null) {
  const claimed = await prisma.assemblyEvent.updateMany({ where: { id: eventId, closedAt: null }, data: { closedAt: now, roomStep: 'CLOSED', roomStepAt: now } });
  if (claimed.count === 0) return false;
  // Whatever was playing live stops for everyone.
  await prisma.gatheringPlayhead.deleteMany({ where: { eventId } });
  await endRoomLive(eventId).catch((err) => console.warn('[room] the live could not be ended', String(err?.message ?? err).slice(0, 120)));
  const event = await prisma.assemblyEvent.findUniqueOrThrow({ where: { id: eventId }, select: { communityId: true, title: true, titleFr: true } });
  // Presence is final now: whoever was there long enough (and did one thing) is rewarded.
  const presences = await prisma.gatheringPresence.findMany({ where: { eventId, minutes: { gt: 0 } }, select: { id: true, personId: true } });
  for (const p of presences) await awardPresence(p.id, now).catch(() => 0);
  // Who entered the room is told that the closing word is out (not the leader who closed).
  if (by) {
    void pushToPersonsLocalized(presences.map((p) => p.personId).filter((id) => id !== by.personId), (french) =>
      french
        ? { title: '🙏 La parole de clôture est là', body: `${event.titleFr || event.title} : écoutez-la quand vous voulez.`, url: `/member/chats/group/${event.communityId}`, tag: `closing-${eventId}` }
        : { title: '🙏 The closing word is out', body: `${event.title}: listen to it whenever you like.`, url: `/member/chats/group/${event.communityId}`, tag: `closing-${eventId}` },
    );
  }
  return true;
}

interface WordIn {
  kind: 'WORD' | 'CLOSING' | 'LIGHT' | 'CORRECTION' | 'WELCOME' | 'GUIDE' | 'DIRECTION' | 'TEACHING' | 'PRAYER_CALL';
  en?: ClipIn | null;
  fr?: ClipIn | null;
  note?: string | null;
  /** For a light or a correction: the sharing it answers. */
  targetSharingId?: string | null;
  /** When it plays: "now" (everyone, in two seconds), "next" (after the voice playing) or "after" (in its place in the line). */
  play?: 'now' | 'next' | 'after';
}

/**
 * A leader's word. "My word" plays at once for everyone (the leader can choose "next" instead); a "light" (adding light to a
 * sharing) or a "correction" plays right after the sharing it answers. The closing word takes everyone to it at once and ends
 * the live part (presence stops counting, the room moves to listening at one's own pace). A leader's words are never joined.
 */
export async function addWord(personId: string, eventId: string, input: WordIn, now = new Date()) {
  const event = await loadGathering(eventId);
  await lead(personId, eventId);
  liveEvent(event, now);
  if (event.closedAt) throw new GatheringError('The room is closed.', 409, 'CLOSED');
  // The ordered words are the Headquarters room's own (the other groups keep the room as it is).
  if (ORDERED_KINDS.includes(input.kind) && (await getHeadquartersCommunityId()) !== event.communityId) throw new GatheringError('This is for the Headquarters room.', 403, 'NOT_HQ');
  if (!input.en && !input.fr && !(ORDERED_KINDS.includes(input.kind) && (input.note ?? '').trim())) throw new GatheringError('Please record your word first.', 400, 'EMPTY');
  if (input.en && input.fr && input.en.storageKey === input.fr.storageKey) throw new GatheringError('Duplicate recording reference.');
  const answer = input.kind === 'LIGHT' || input.kind === 'CORRECTION';
  if (answer) {
    const target = input.targetSharingId ? await prisma.gatheringSharing.findUnique({ where: { id: input.targetSharingId }, select: { eventId: true } }) : null;
    if (!target || target.eventId !== eventId) throw new GatheringError('Please choose the sharing this answers.', 400, 'NO_TARGET');
  }
  for (const clip of [input.en, input.fr]) if (clip) await verifyClip(clip, event.communityId, FOUNDER_MAX_MS);
  const clipData = (clip: ClipIn | null | undefined, lang: 'en' | 'fr') =>
    clip ? { [`${lang}Key`]: clip.storageKey, [`${lang}Mime`]: clip.mimeType, [`${lang}Bytes`]: clip.byteSize, [`${lang}DurationMs`]: Math.round(clip.durationMs) } : {};
  const word = await prisma.gatheringWord.create({
    data: {
      eventId, personId, kind: input.kind, note: (input.note ?? '').trim().slice(0, NOTE_MAX) || null, createdAt: now,
      targetSharingId: answer ? input.targetSharingId : null,
      ...clipData(input.en, 'en'), ...clipData(input.fr, 'fr'),
    } as Prisma.GatheringWordUncheckedCreateInput,
  });
  // The leader's words too are read in the other language (in the background).
  if (input.en || input.fr) translateGatheringVoice('WORD', word.id);
  if (input.kind === 'CLOSING') await closeRoom(eventId, now, { personId });
  // The welcome and the meditation instruction are heard in their own small player, never in the line of voices.
  else if (input.kind === 'WELCOME' || input.kind === 'GUIDE' || input.kind === 'DIRECTION' || input.kind === 'TEACHING') return word.id;
  // The call for prayer topics opens the topics and takes the room to the Prayer topics step (members get it as a pop-up, no phone alert).
  else if (input.kind === 'PRAYER_CALL') {
    await prisma.assemblyEvent.update({ where: { id: eventId }, data: { roomStep: 'TOPICS', roomStepAt: now, topicsOpenedAt: event.topicsOpenedAt ?? now } });
    await prisma.gatheringPlayhead.deleteMany({ where: { eventId } });
    return word.id;
  }
  else {
    const play = input.play ?? (answer ? 'after' : 'now');
    if (play === 'now') await playNow(eventId, 'WORD', word.id, now);
    else if (play === 'next') await playNext(eventId, 'WORD', word.id, now);
  }
  return word.id;
}

/** A leader closes the live part without a word (or the clock does, 30 minutes after the planned end). */
export async function closeWithoutWord(personId: string | null, eventId: string, now = new Date()) {
  if (personId) await lead(personId, eventId);
  return closeRoom(eventId, now, personId ? { personId } : null);
}

/** Every minute: rooms still open 30 minutes after their planned end are closed by themselves. */
export async function closeStaleRooms(now = Date.now()): Promise<number> {
  const stale = await prisma.assemblyEvent.findMany({
    where: { gatheringKind: { not: null }, closedAt: null, gatheringMessageId: { not: null }, endsAt: { lt: new Date(now - AUTO_CLOSE_AFTER_MS) } },
    select: { id: true },
  });
  let n = 0;
  for (const e of stale) if (await closeRoom(e.id, new Date(now), null)) n += 1;
  return n;
}

export async function wordKey(eventId: string, wordId: string, lang: 'en' | 'fr'): Promise<string> {
  const w = await prisma.gatheringWord.findUnique({ where: { id: wordId }, select: { eventId: true, enKey: true, frKey: true } });
  const key = w && w.eventId === eventId ? (lang === 'en' ? w.enKey : w.frKey) : null;
  if (!key) throw new GatheringError('Recording not found.', 404);
  return key;
}

// ---- Presence, measured by itself ----

/** "Still here": the room is open on the member's screen. One minute at most each 55 seconds, whatever the number of phones. */
export async function ping(personId: string, eventId: string, now = new Date()) {
  const event = await loadGathering(eventId);
  if (event.cancelledAt || event.closedAt) return { counted: false };
  const t = now.getTime();
  if (t < event.startsAt.getTime() - START_OPENS_BEFORE_MS || t > event.endsAt.getTime() + AUTO_CLOSE_AFTER_MS) return { counted: false };
  const presence = await prisma.gatheringPresence.upsert({
    where: { eventId_personId: { eventId, personId } },
    create: { eventId, personId, startAt: now },
    update: {},
  });
  const due = !presence.lastPingAt || t - presence.lastPingAt.getTime() >= PING_EVERY_MS;
  if (!due) return { counted: false };
  // Taken only if still free, so two phones at the same moment count once.
  const moved = await prisma.gatheringPresence.updateMany({
    where: { id: presence.id, OR: [{ lastPingAt: null }, { lastPingAt: { lte: new Date(t - PING_EVERY_MS) } }] },
    data: { minutes: { increment: 1 }, lastPingAt: now, ...(presence.startAt ? {} : { startAt: now }) },
  });
  if (moved.count === 0) return { counted: false };
  // The moment the half is reached, the reward is looked at (a reaction or Amen may already be there).
  if (presence.minutes + 1 === requiredMinutes(event)) await awardPresence(presence.id, now).catch(() => 0);
  return { counted: true };
}

/** The closing "Amen, I was here": the one thing everybody can do. */
export async function amen(personId: string, eventId: string, now = new Date()) {
  const event = await loadGathering(eventId);
  if (event.cancelledAt) throw new GatheringError('This gathering was cancelled.', 409, 'CANCELLED');
  if (now.getTime() < event.startsAt.getTime() - START_OPENS_BEFORE_MS) throw new GatheringError('Not open yet.', 409, 'NOT_YET');
  await prisma.gatheringPresence.upsert({ where: { eventId_personId: { eventId, personId } }, create: { eventId, personId, startAt: now, amenAt: now }, update: {} });
  await prisma.gatheringPresence.updateMany({ where: { eventId, personId, amenAt: null }, data: { amenAt: now } });
  return awardPresenceFor(eventId, personId, now);
}

// ---- Reactions and comments ----

/** A reaction, to the whole room or to one voice (a member's sharing or a leader's word, the closing word included). */
export async function react(personId: string, eventId: string, kind: string, target?: { type: 'SHARING' | 'WORD' | 'ROUND'; id: string } | null, now = new Date()) {
  const event = await loadGathering(eventId);
  if (!(REACTION_KINDS as readonly string[]).includes(kind)) throw new GatheringError('Unknown reaction.');
  await assertNotPaused(personId, eventId, now);
  if (event.cancelledAt) throw new GatheringError('This gathering was cancelled.', 409, 'CANCELLED');
  const recent = await prisma.gatheringReaction.count({ where: { eventId, personId, createdAt: { gt: new Date(now.getTime() - 1000) } } });
  if (recent > 0) throw new GatheringError('A little slower, please.', 429, 'TOO_FAST');
  const before = await prisma.gatheringReaction.count({ where: { eventId, personId } });
  if (target) {
    const row =
      target.type === 'SHARING'
        ? await prisma.gatheringSharing.findUnique({ where: { id: target.id }, select: { eventId: true } })
        : target.type === 'ROUND'
          ? await prisma.prayerRound.findUnique({ where: { id: target.id }, select: { eventId: true } })
          : await prisma.gatheringWord.findUnique({ where: { id: target.id }, select: { eventId: true } });
    if (!row || row.eventId !== eventId) throw new GatheringError('Choose a voice of this room.', 400, 'NO_TARGET');
  }
  await prisma.gatheringReaction.create({ data: { eventId, personId, kind, targetType: target?.type ?? null, targetId: target?.id ?? null, createdAt: now } });
  // The first reaction can be the one thing that completes the presence.
  if (before === 0) await awardPresenceFor(eventId, personId, now);
}

export async function addComment(personId: string, eventId: string, body: string, now = new Date()) {
  const event = await loadGathering(eventId);
  if (event.cancelledAt) throw new GatheringError('This gathering was cancelled.', 409, 'CANCELLED');
  await assertNotPaused(personId, eventId, now);
  const text = body.trim().slice(0, COMMENT_MAX);
  if (!text) throw new GatheringError('Please write something.', 400, 'EMPTY');
  const recent = await prisma.gatheringComment.count({ where: { eventId, personId, createdAt: { gt: new Date(now.getTime() - 2000) } } });
  if (recent > 0) throw new GatheringError('A little slower, please.', 429, 'TOO_FAST');
  const before = await prisma.gatheringComment.count({ where: { eventId, personId } });
  await prisma.gatheringComment.create({ data: { eventId, personId, body: text, createdAt: now } });
  if (before === 0) await awardPresenceFor(eventId, personId, now);
}

/** The author, a leader of the day or the central admin removes a comment. */
export async function removeComment(personId: string, eventId: string, commentId: string, now = new Date()) {
  const c = await prisma.gatheringComment.findUnique({ where: { id: commentId }, select: { eventId: true, personId: true, deletedAt: true } });
  if (!c || c.eventId !== eventId) throw new GatheringError('Comment not found.', 404);
  if (c.personId !== personId && !(await canLeadPrayer(personId, eventId))) throw new GatheringError('Only the author or a leader can remove it.', 403);
  if (!c.deletedAt) await prisma.gatheringComment.update({ where: { id: commentId }, data: { deletedAt: now, deletedByPersonId: personId } });
}

// ---- What the room shows ----

const personSelect = { id: true, name: true, photoStorageKey: true, photoUpdatedAt: true } as const;

export async function roomInfo(event: Event, viewerId: string, canLead: boolean, now = new Date(), shared: ReadOnce = readOnce(), own: ReadOnce = readOnce(), acted?: boolean) {
  const t = now.getTime();
  const step = stepNow(event, t);
  // The queue moves on by itself (the next voice starts when the one playing has ended).
  // While the live is on, the recorded voices wait: nobody hears two things at once.
  const live = await shared('live', () => roomLiveNow(event));
  await shared('sync', () => syncQueue(event.id, step, event.queuePaused || Boolean(live.app || live.youtube), now));
  const [founder, hidden, mySuspension, queue] = await Promise.all([
    shared('founder', centralAdminPerson),
    suspendedIds(event.id, now, shared),
    suspensionOf(viewerId, event.id, now, shared),
    queueView(event.id, viewerId, canLead, event.queuePaused, now, shared, own),
  ]);
  const [counts, recent, comments, words, listening, mine, reacted] = await Promise.all([
    shared('reaction-counts', () => prisma.gatheringReaction.groupBy({ by: ['kind'], where: { eventId: event.id }, _count: { _all: true } })),
    shared('recent-reactions', () => prisma.gatheringReaction.findMany({ where: { eventId: event.id, createdAt: { gt: new Date(t - REACTIONS_RECENT_MS) } }, orderBy: { createdAt: 'asc' }, take: 30, select: { id: true, kind: true } })),
    shared('comments', () => prisma.gatheringComment.findMany({ where: { eventId: event.id, deletedAt: null }, orderBy: { createdAt: 'desc' }, take: COMMENTS_SHOWN, include: { person: { select: personSelect } } })),
    shared('words', () =>
      prisma.gatheringWord.findMany({ where: { eventId: event.id, kind: { in: ['WORD', 'CLOSING', 'WELCOME', 'GUIDE', 'DIRECTION', 'TEACHING', 'PRAYER_CALL'] } }, orderBy: { createdAt: 'asc' }, include: { person: { select: personSelect } } }),
    ),
    shared('listening', () => prisma.gatheringPresence.count({ where: { eventId: event.id, lastPingAt: { gt: new Date(t - LISTENING_WITHIN_MS) } } })),
    presenceOf(event.id, viewerId, own),
    reactionsOf(event.id, viewerId, own).then((given) => given.length),
  ]);
  const clip = (key: string | null, ms: number | null) => (key ? { durationMs: ms ?? 0 } : null);
  // What was given to each leader's word (the closing word among them), and what this viewer gave.
  const tallies = await reactionTallies(event.id, viewerId, words.map((w) => w.id), shared, own);
  const wordItem = (w: (typeof words)[number]) => ({
    reactions: tallies.counts(w.id),
    myReactions: tallies.mine(w.id),
    id: w.id,
    kind: w.kind,
    personId: w.personId,
    name: w.person.name,
    photoUrl: profilePhotoPath(w.person),
    isFounder: founder?.id === w.personId,
    createdAt: w.createdAt.toISOString(),
    en: clip(w.enKey, w.enDurationMs),
    fr: clip(w.frKey, w.frDurationMs),
    note: w.note,
    translation: translationView(w, t),
  });
  const ordered = (await shared('headquarters', getHeadquartersCommunityId)) === event.communityId;
  // Headquarters room: who came in a moment ago (shown for a short while as "Joseph, Marie and 3 more joined") and the viewer's own name for the
  // private welcome on their screen.
  let recentJoins: { names: string[]; more: number } | null = null;
  let meName: string | null = null;
  if (ordered) {
    const [joined, me] = await Promise.all([
      // One more than shown, so that leaving out the viewer still leaves thirty.
      shared('joined', () =>
        prisma.gatheringPresence.findMany({
          where: { eventId: event.id, createdAt: { gt: new Date(t - RECENT_JOIN_MS) } },
          orderBy: { createdAt: 'desc' },
          select: { personId: true, person: { select: { name: true } } },
          take: 31,
        }),
      ).then((rows) => rows.filter((r) => r.personId !== viewerId).slice(0, 30)),
      prisma.person.findUnique({ where: { id: viewerId }, select: { name: true } }),
    ]);
    meName = me?.name ?? null;
    const first = (n: string) => n.trim().split(/\s+/)[0] || n;
    if (joined.length) recentJoins = { names: joined.slice(0, 2).map((j) => first(j.person.name)), more: Math.max(0, joined.length - 2) };
  }
  const required = requiredMinutes(event);
  const myMinutes = mine?.minutes ?? 0;
  const counted = mine ? await presenceEligible(mine, { event, suspended: Boolean(mySuspension), acted: acted ?? (await tookPart(event.id, viewerId)), reacted: reacted > 0 }) : false;
  const all = words.map(wordItem);
  // The Headquarters room lists the leader's directions and teachings first to last, each with its place (1st, 2nd ...) and how many
  // there are of its kind, so the screen can say "first direction" / "my teaching for tonight" / "Part 2".
  const leaderWords = ordered
    ? all
        .filter((w) => w.kind === 'DIRECTION' || w.kind === 'TEACHING' || w.kind === 'PRAYER_CALL')
        .map((w, _i, list) => {
          const same = list.filter((x) => x.kind === w.kind);
          return { ...w, seq: same.indexOf(w) + 1, of: same.length };
        })
    : [];
  return {
    step,
    stepAt: event.roomStepAt?.toISOString() ?? null,
    closedAt: event.closedAt?.toISOString() ?? null,
    serverNow: now.toISOString(),
    sharingsOn: event.sharingsOn,
    topicsOn: event.topicsOn,
    // The leader opens these (see gatherings.ts); the members' buttons follow them.
    contributionsOpen: contributionsOpen(event, now),
    topicsOpen: topicsOpen(event, now),
    meditationEndsAt: event.meditationEndsAt?.toISOString() ?? null,
    listening,
    reactions: Object.fromEntries(REACTION_KINDS.map((k) => [k, counts.find((c) => c.kind === k)?._count._all ?? 0])) as Record<ReactionKind, number>,
    recentReactions: recent.map((r) => ({ id: r.id, kind: r.kind })),
    queue,
    comments: comments
      .filter((c) => c.personId === viewerId || !hidden.has(c.personId) || canLead)
      .map((c) => ({ id: c.id, personId: c.personId, name: c.person.name, photoUrl: profilePhotoPath(c.person), isOwn: c.personId === viewerId, isFounder: founder?.id === c.personId, body: c.body, createdAt: c.createdAt.toISOString() }))
      .reverse(),
    myWord: all.filter((w) => w.kind === 'WORD').slice(-1)[0] ?? null,
    closingWord: all.filter((w) => w.kind === 'CLOSING').slice(-1)[0] ?? null,
    welcome: all.filter((w) => w.kind === 'WELCOME').slice(-1)[0] ?? null,
    guide: all.filter((w) => w.kind === 'GUIDE').slice(-1)[0] ?? null,
    ordered,
    leaderWords,
    recentJoins,
    meName,
    me: { minutes: myMinutes, required, counted, amen: Boolean(mine?.amenAt), reacted: reacted > 0, suspended: Boolean(mySuspension?.told) },
    canLead,
    live: await roomLiveView(event, live, viewerId, canLead, shared),
    recordings: await shared('live-recordings', () => recordingsOf(event.id, live)),
  };
}
