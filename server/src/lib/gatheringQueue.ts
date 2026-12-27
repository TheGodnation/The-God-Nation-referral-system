import { readOnce, type ReadOnce } from './roomShare';
import { translationView } from './gatheringTranslation';
import { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { profilePhotoPath } from './profilePhoto';
import { pushToPersonsLocalized } from './pushLocalized';
import { isCentralAdminPerson } from './centralAdmin';
import { centralAdminPerson } from './trainingWelcome';
import { GatheringError, loadGathering } from './gatherings';
import { canLeadPrayer } from './prayerRounds';
import { suspendedIds } from './gatheringSuspension';
import { reactionTallies } from './reactionTally';

// The live queue of voices in the Meditation and Prayer Room (decided by the central admin on 10 December 2026).
//   - There is one queue, and one list per language (English and French). Everyone in a list hears the same voice at the same
//     moment: the server keeps what each list is playing and when it started; the phone plays from "now - started".
//   - The line is the order the voices were sent. A member's parts stay together (one place); a leader's items each have their own.
//     A "light" or a "correction" plays right after the sharing it answers. A leader can move a sharing up or down, play an item
//     "now" or "next", skip, pause, mute a voice (nothing is deleted) and pause a person.
//   - A voice that did not get its turn in the live room stays in the list as "not played live yet", to listen to later.

export type Lang = 'en' | 'fr';
export const LANGS: Lang[] = ['en', 'fr'];
/** A silence between two voices. */
export const GAP_MS = 1500;
/** A voice played "now" starts after this, so every phone has time to get it ready. */
export const LEAD_IN_MS = 2000;
/** A member may send this many parts (one sharing, kept together). */
export const PARTS_MAX = 3;

type Kind = 'SHARING' | 'WORD' | 'LIGHT' | 'CORRECTION';
type ItemType = 'SHARING' | 'WORD';

export interface QItem {
  type: ItemType;
  id: string;
  kind: Kind;
  targetId: string | null;
  personId: string;
  person: { id: string; name: string; photoStorageKey: string | null; photoUpdatedAt: Date | null };
  createdAt: Date;
  bumpedAt: Date | null;
  mutedAt: Date | null;
  note: string | null;
  en: { durationMs: number } | null;
  fr: { durationMs: number } | null;
  playedEn: boolean;
  playedFr: boolean;
  position: number;
  /** The room translation (see gatheringTranslation.ts). */
  tr: { enKey: string | null; frKey: string | null; spokenLang: string | null; transcript: string | null; translated: string | null; transcribedAt: Date | null; createdAt: Date };
}

const personSelect = { id: true, name: true, photoStorageKey: true, photoUpdatedAt: true } as const;

/** Every voice of the room (the closing word is not in the queue), in the order they are shown: the order they were sent. */
export async function loadQueue(eventId: string, shared: ReadOnce = readOnce()): Promise<QItem[]> {
  const [sharings, words] = await Promise.all([
    shared('queue-sharings', () => prisma.gatheringSharing.findMany({ where: { eventId }, include: { person: { select: personSelect } } })),
    shared('queue-words', () => prisma.gatheringWord.findMany({ where: { eventId, kind: { notIn: ['CLOSING', 'WELCOME', 'GUIDE', 'DIRECTION', 'TEACHING', 'PRAYER_CALL'] } }, include: { person: { select: personSelect } } })),
  ]);
  const posOf = new Map(sharings.map((s) => [s.id, s.position]));
  const clip = (key: string | null, ms: number | null) => (key ? { durationMs: ms ?? 0 } : null);
  const items: (QItem & { sub: number; sortPos: number })[] = [
    ...sharings.map((s) => ({
      type: 'SHARING' as const, id: s.id, kind: 'SHARING' as const, targetId: null, personId: s.personId, person: s.person, createdAt: s.createdAt, bumpedAt: s.bumpedAt, mutedAt: s.mutedAt, note: s.note,
      en: clip(s.enKey, s.enDurationMs), fr: clip(s.frKey, s.frDurationMs), playedEn: Boolean(s.enPlayedAt), playedFr: Boolean(s.frPlayedAt), position: s.position, sub: 0, sortPos: s.position, tr: s,
    })),
    ...words.map((w) => {
      const target = w.targetSharingId ? posOf.get(w.targetSharingId) : undefined;
      const isAnswer = w.kind === 'LIGHT' || w.kind === 'CORRECTION';
      return {
        type: 'WORD' as const, id: w.id, kind: w.kind as Kind, targetId: w.targetSharingId, personId: w.personId, person: w.person, createdAt: w.createdAt, bumpedAt: w.bumpedAt, mutedAt: w.mutedAt, note: w.note,
        en: clip(w.enKey, w.enDurationMs), fr: clip(w.frKey, w.frDurationMs), playedEn: Boolean(w.enPlayedAt), playedFr: Boolean(w.frPlayedAt), tr: w,
        position: target ?? 0, sub: isAnswer ? 1 : 0, sortPos: isAnswer ? (target ?? Number.MAX_SAFE_INTEGER) : -1,
      };
    }),
  ];
  items.sort((a, b) => a.sortPos - b.sortPos || a.sub - b.sub || a.createdAt.getTime() - b.createdAt.getTime());
  return items;
}

const playedOf = (i: QItem, lang: Lang) => (lang === 'en' ? i.playedEn : i.playedFr);

/** What plays next in a list: leaders' "next" first, then the line; only what has a recording in that language and is not muted or paused. */
export function pickNext(items: QItem[], lang: Lang, hidden: Set<string>, exceptId?: string): QItem | null {
  const ready = items.filter((i) => i[lang] && !playedOf(i, lang) && !i.mutedAt && !hidden.has(i.personId) && i.id !== exceptId);
  const bumped = ready.filter((i) => i.bumpedAt).sort((a, b) => (a.bumpedAt as Date).getTime() - (b.bumpedAt as Date).getTime());
  return bumped[0] ?? ready[0] ?? null;
}

async function markPlayed(type: ItemType, id: string, lang: Lang, at: Date) {
  const field = lang === 'en' ? 'enPlayedAt' : 'frPlayedAt';
  if (type === 'SHARING') await prisma.gatheringSharing.updateMany({ where: { id, [field]: null }, data: { [field]: at, bumpedAt: null } });
  else await prisma.gatheringWord.updateMany({ where: { id, [field]: null }, data: { [field]: at, bumpedAt: null } });
}

/** Whether an item still exists and may be heard (a muted or removed voice stops playing for everyone). */
async function playable(type: ItemType, id: string, hidden: Set<string>): Promise<boolean> {
  const row = type === 'SHARING' ? await prisma.gatheringSharing.findUnique({ where: { id }, select: { mutedAt: true, personId: true } }) : await prisma.gatheringWord.findUnique({ where: { id }, select: { mutedAt: true, personId: true } });
  return Boolean(row && !row.mutedAt && !hidden.has(row.personId));
}

async function startHead(eventId: string, lang: Lang, item: QItem, startedAt: Date) {
  const durationMs = item[lang]?.durationMs ?? 0;
  try {
    await prisma.gatheringPlayhead.create({ data: { eventId, lang, itemType: item.type, itemId: item.id, startedAt, endsAt: new Date(startedAt.getTime() + durationMs) } });
  } catch (err) {
    // Another phone's request moved it first: nothing to do.
    if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
  }
}

/**
 * Moves each list on when its voice has ended: marks it played, then starts the next (only while the room is on the sharings and
 * not paused). Called whenever a phone asks for the room, so the queue keeps going without a timer.
 */
export async function syncQueue(eventId: string, step: string, paused: boolean, now: Date) {
  if (step === 'CLOSED') {
    await prisma.gatheringPlayhead.deleteMany({ where: { eventId } });
    return;
  }
  const heads = await prisma.gatheringPlayhead.findMany({ where: { eventId } });
  const hidden = await suspendedIds(eventId, now);
  for (const lang of LANGS) {
    const head = heads.find((h) => h.lang === lang);
    let prevEnd: Date | null = null;
    if (head) {
      const ok = await playable(head.itemType as ItemType, head.itemId, hidden);
      if (ok && now < head.endsAt) continue;
      const claimed = await prisma.gatheringPlayhead.deleteMany({ where: { eventId, lang, itemId: head.itemId, startedAt: head.startedAt } });
      if (claimed.count === 0) continue;
      if (ok) {
        await markPlayed(head.itemType as ItemType, head.itemId, lang, head.endsAt);
        prevEnd = head.endsAt;
      }
    }
    if (step !== 'SHARING' || paused) continue;
    const next = pickNext(await loadQueue(eventId), lang, hidden);
    if (!next) continue;
    const startedAt = new Date(Math.max(now.getTime(), prevEnd ? prevEnd.getTime() + GAP_MS : 0));
    await startHead(eventId, lang, next, startedAt);
  }
}

// ---- Leaders' controls ----

async function lead(personId: string, eventId: string) {
  if (!(await canLeadPrayer(personId, eventId))) throw new GatheringError('Only the leaders of this gathering can do this.', 403, 'NOT_ALLOWED');
}

async function openRoom(eventId: string) {
  const event = await loadGathering(eventId);
  if (event.closedAt) throw new GatheringError('The room is closed.', 409, 'CLOSED');
  return event;
}

async function findItem(eventId: string, type: ItemType, id: string, withClosing = false) {
  const row = type === 'SHARING' ? await prisma.gatheringSharing.findUnique({ where: { id } }) : await prisma.gatheringWord.findUnique({ where: { id } });
  if (!row || row.eventId !== eventId || (!withClosing && type === 'WORD' && (row as { kind: string }).kind === 'CLOSING')) throw new GatheringError('Recording not found.', 404);
  return row;
}

/** "Play now": the voice goes live in both lists in two seconds (what was playing is left to play later). */
export async function playNow(eventId: string, type: ItemType, id: string, now = new Date()) {
  const event = await openRoom(eventId);
  const row = await findItem(eventId, type, id);
  if (row.mutedAt) throw new GatheringError('This voice is muted.', 409, 'MUTED');
  const startedAt = new Date(now.getTime() + LEAD_IN_MS);
  const dur = { en: row.enKey ? row.enDurationMs ?? 0 : null, fr: row.frKey ? row.frDurationMs ?? 0 : null };
  await prisma.gatheringPlayhead.deleteMany({ where: { eventId } });
  for (const lang of LANGS) {
    const ms = dur[lang];
    if (ms === null) continue;
    await prisma.gatheringPlayhead.create({ data: { eventId, lang, itemType: type, itemId: id, startedAt, endsAt: new Date(startedAt.getTime() + ms) } });
  }
  // Heard in the live room now, so it is not played a second time by the queue; a word takes the room to "my word".
  if (type === 'WORD' && (row as { kind: string }).kind === 'WORD' && event.roomStep !== 'SHARING') await prisma.assemblyEvent.update({ where: { id: eventId }, data: { roomStep: 'WORD', roomStepAt: now } });
}

export async function playNext(eventId: string, type: ItemType, id: string, now = new Date()) {
  await openRoom(eventId);
  await findItem(eventId, type, id);
  if (type === 'SHARING') await prisma.gatheringSharing.update({ where: { id }, data: { bumpedAt: now } });
  else await prisma.gatheringWord.update({ where: { id }, data: { bumpedAt: now } });
}

export async function playControl(personId: string, eventId: string, input: { type: ItemType; id: string; mode: 'now' | 'next' }, now = new Date()) {
  await lead(personId, eventId);
  if (input.mode === 'now') await playNow(eventId, input.type, input.id, now);
  else await playNext(eventId, input.type, input.id, now);
}

/** Skip what is playing: both lists go to the next voice. */
export async function skip(personId: string, eventId: string, now = new Date()) {
  await lead(personId, eventId);
  const event = await openRoom(eventId);
  const heads = await prisma.gatheringPlayhead.findMany({ where: { eventId } });
  for (const h of heads) {
    await markPlayed(h.itemType as ItemType, h.itemId, h.lang as Lang, now);
    await prisma.gatheringPlayhead.deleteMany({ where: { eventId, lang: h.lang, itemId: h.itemId } });
  }
  await syncQueue(eventId, event.roomStep ?? 'SHARING', event.queuePaused, now);
}

/** Pause after the voice that is playing (or go on again). */
export async function setPaused(personId: string, eventId: string, paused: boolean) {
  await lead(personId, eventId);
  await openRoom(eventId);
  await prisma.assemblyEvent.update({ where: { id: eventId }, data: { queuePaused: paused } });
}

/** Moves a sharing (with the other parts of the same person) one place up or down the line. */
export async function moveSharing(personId: string, eventId: string, sharingId: string, dir: 'up' | 'down') {
  await lead(personId, eventId);
  await openRoom(eventId);
  const all = await prisma.gatheringSharing.findMany({ where: { eventId }, select: { id: true, personId: true, position: true, createdAt: true }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] });
  const me = all.find((s) => s.id === sharingId);
  if (!me) throw new GatheringError('Sharing not found.', 404);
  // The places in order, one per group (a member's parts share one place).
  const places = [...new Set(all.map((s) => s.position))];
  const at = places.indexOf(me.position);
  const other = places[dir === 'up' ? at - 1 : at + 1];
  if (other === undefined) return;
  await prisma.$transaction([
    prisma.gatheringSharing.updateMany({ where: { eventId, position: me.position }, data: { position: -1 } }),
    prisma.gatheringSharing.updateMany({ where: { eventId, position: other }, data: { position: me.position } }),
    prisma.gatheringSharing.updateMany({ where: { eventId, position: -1 }, data: { position: other } }),
  ]);
}

/** The place for a new sharing: a member's parts stay with their first; anything else goes to the end of the line. */
export async function placeFor(eventId: string, personId: string, joinParts: boolean): Promise<number> {
  if (joinParts) {
    const mine = await prisma.gatheringSharing.findFirst({ where: { eventId, personId }, orderBy: { createdAt: 'asc' }, select: { position: true } });
    if (mine) return mine.position;
  }
  const last = await prisma.gatheringSharing.aggregate({ where: { eventId }, _max: { position: true } });
  return (last._max.position ?? 0) + 1;
}

// ---- Muting a voice ----

const MUTE_TEXT = {
  en: { title: 'Your sharing was not included', body: 'Please keep to the topic of the meditation. Thank you.' },
  fr: { title: 'Votre partage n\'a pas été retenu', body: 'Merci de rester dans le sujet de la méditation.' },
};

/** A leader mutes a voice (nobody else hears it; nothing is deleted) or brings it back. They may tell the person, kindly. */
export async function muteItem(personId: string, eventId: string, input: { type: ItemType; id: string; muted: boolean; tell?: boolean }, now = new Date()) {
  await lead(personId, eventId);
  const row = await findItem(eventId, input.type, input.id);
  const data = input.muted ? { mutedAt: now, mutedById: personId, muteTold: Boolean(input.tell) } : { mutedAt: null, mutedById: null, muteTold: false };
  if (input.type === 'SHARING') await prisma.gatheringSharing.update({ where: { id: input.id }, data });
  else await prisma.gatheringWord.update({ where: { id: input.id }, data });
  if (input.muted) {
    await prisma.gatheringPlayhead.deleteMany({ where: { eventId, itemId: input.id } });
    if (input.tell && row.personId !== personId) {
      void pushToPersonsLocalized([row.personId], (french) => ({ ...(french ? MUTE_TEXT.fr : MUTE_TEXT.en), url: '/member', tag: `mute-${input.id}` }));
    }
  }
}

// ---- Pausing a person ----

const SUSPEND_TEXT = {
  en: { title: 'You are paused in the room', body: 'You can keep listening. You cannot record, comment or react for now.' },
  fr: { title: 'Vous êtes en pause dans la salle', body: 'Vous pouvez continuer à écouter. Vous ne pouvez plus enregistrer, commenter ni réagir pour le moment.' },
};

/** The central admin or a leader of the day pauses a member: for this room, for 24 hours, or until it is lifted. */
export async function suspendPerson(byId: string, eventId: string, input: { personId: string; scope: 'ROOM' | 'DAY' | 'UNTIL_LIFTED'; tell?: boolean }, now = new Date()) {
  await lead(byId, eventId);
  await loadGathering(eventId);
  if (input.personId === byId) throw new GatheringError('You cannot pause yourself.', 400);
  if (await isCentralAdminPerson(input.personId)) throw new GatheringError('The central admin cannot be paused.', 400);
  // A leader of the day can pause members; only the central admin can pause another leader.
  if ((await canLeadPrayer(input.personId, eventId)) && !(await isCentralAdminPerson(byId))) throw new GatheringError('Only the central admin can pause a leader.', 403, 'NOT_ALLOWED');
  const person = await prisma.person.findUnique({ where: { id: input.personId }, select: { id: true } });
  if (!person) throw new GatheringError('Person not found.', 404);
  await prisma.gatheringSuspension.updateMany({ where: { personId: input.personId, liftedAt: null, OR: [{ scope: 'UNTIL_LIFTED' }, { scope: 'DAY' }, { scope: 'ROOM', eventId }] }, data: { liftedAt: now } });
  await prisma.gatheringSuspension.create({
    data: { eventId, personId: input.personId, scope: input.scope, until: input.scope === 'DAY' ? new Date(now.getTime() + 24 * 60 * 60 * 1000) : null, told: Boolean(input.tell), byId, createdAt: now },
  });
  // What they were saying in the live room stops.
  const mine = new Set([...(await prisma.gatheringSharing.findMany({ where: { eventId, personId: input.personId }, select: { id: true } })), ...(await prisma.gatheringWord.findMany({ where: { eventId, personId: input.personId }, select: { id: true } }))].map((r) => r.id));
  if (mine.size) await prisma.gatheringPlayhead.deleteMany({ where: { eventId, itemId: { in: [...mine] } } });
  if (input.tell) void pushToPersonsLocalized([input.personId], (french) => ({ ...(french ? SUSPEND_TEXT.fr : SUSPEND_TEXT.en), url: '/member', tag: `pause-${eventId}` }));
}

export async function liftSuspension(byId: string, eventId: string, personId: string, now = new Date()) {
  await lead(byId, eventId);
  await prisma.gatheringSuspension.updateMany({ where: { personId, liftedAt: null }, data: { liftedAt: now } });
}

/** For the leaders' screen: who is paused here (the central admin can lift it). */
export async function suspendedList(eventId: string, now = new Date()) {
  const rows = await prisma.gatheringSuspension.findMany({
    where: { liftedAt: null, OR: [{ scope: 'ROOM', eventId }, { scope: 'DAY', until: { gt: now } }, { scope: 'UNTIL_LIFTED' }] },
    include: { person: { select: personSelect } },
    orderBy: { createdAt: 'desc' },
  });
  return rows.map((r) => ({ personId: r.personId, name: r.person.name, photoUrl: profilePhotoPath(r.person), scope: r.scope, until: r.until?.toISOString() ?? null, told: r.told }));
}

// ---- What the room shows of the queue ----

export interface HeadView {
  type: ItemType;
  id: string;
  kind: Kind;
  name: string;
  photoUrl: string | null;
  isFounder: boolean;
  startedAt: string;
  endsAt: string;
  durationMs: number;
}

export async function queueView(eventId: string, viewerId: string, canLead: boolean, paused: boolean, now: Date, shared: ReadOnce = readOnce(), own: ReadOnce = readOnce()) {
  const [items, heads, hidden, founder] = await Promise.all([
    loadQueue(eventId, shared),
    shared('playheads', () => prisma.gatheringPlayhead.findMany({ where: { eventId } })),
    suspendedIds(eventId, now, shared),
    shared('founder', centralAdminPerson),
  ]);
  const tallies = await reactionTallies(eventId, viewerId, items.map((i) => i.id), shared, own);
  const seen = items.filter((i) => canLead || i.personId === viewerId || (!i.mutedAt && !hidden.has(i.personId)));
  const itemOf = (type: string, id: string) => items.find((i) => i.type === type && i.id === id);
  const headOf = (lang: Lang): HeadView | null => {
    const h = heads.find((x) => x.lang === lang);
    const i = h && itemOf(h.itemType, h.itemId);
    if (!h || !i) return null;
    return { type: i.type, id: i.id, kind: i.kind, name: i.person.name, photoUrl: profilePhotoPath(i.person), isFounder: founder?.id === i.personId, startedAt: h.startedAt.toISOString(), endsAt: h.endsAt.toISOString(), durationMs: h.endsAt.getTime() - h.startedAt.getTime() };
  };
  const playingOn = (i: QItem, lang: Lang) => heads.some((h) => h.lang === lang && h.itemId === i.id);
  return {
    paused,
    heads: { en: headOf('en'), fr: headOf('fr') } as Record<Lang, HeadView | null>,
    items: seen.map((i) => ({
      type: i.type,
      id: i.id,
      kind: i.kind,
      targetId: i.targetId,
      personId: i.personId,
      name: i.person.name,
      photoUrl: profilePhotoPath(i.person),
      isOwn: i.personId === viewerId,
      isFounder: founder?.id === i.personId,
      createdAt: i.createdAt.toISOString(),
      en: i.en,
      fr: i.fr,
      note: i.note,
      // Recorded in one language only: its words, and the same words in the other language.
      translation: translationView(i.tr, now.getTime()),
      // What was given to this voice.
      reactions: tallies.counts(i.id),
      myReactions: tallies.mine(i.id),
      playedEn: i.playedEn,
      playedFr: i.playedFr,
      playingEn: playingOn(i, 'en'),
      playingFr: playingOn(i, 'fr'),
      // Only the leaders see that a voice is muted (the author sees theirs as usual).
      muted: canLead ? Boolean(i.mutedAt) : false,
      paused: canLead ? hidden.has(i.personId) : false,
    })),
    suspended: canLead ? await suspendedList(eventId, now) : [],
  };
}

/** The storage key of one language of a voice, when this person may hear it (a muted or paused voice only by its author and the leaders). */
export async function voiceKey(personId: string, eventId: string, type: ItemType, id: string, lang: Lang, now = new Date()): Promise<string> {
  const row = await findItem(eventId, type, id, true).catch(() => null);
  const key = row ? (lang === 'en' ? row.enKey : row.frKey) : null;
  if (!row || !key) throw new GatheringError('Recording not found.', 404);
  if (row.personId !== personId && (row.mutedAt || (await suspendedIds(eventId, now)).has(row.personId)) && !(await canLeadPrayer(personId, eventId))) throw new GatheringError('Recording not found.', 404);
  return key;
}
