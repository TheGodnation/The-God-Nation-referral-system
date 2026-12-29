import crypto from 'crypto';
import type { LiveEvent, LiveHand, Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { isCentralAdminPerson } from './centralAdmin';
import { hasConversationAccess } from './communityConversation';
import { driverFor, isLiveProvider, providerChoices, type LiveProvider } from './liveKit';
import { pokeLiveEvent } from './liveLine';
import { profilePhotoPath } from './profilePhoto';
import { pushToPersons } from './push';
import { pushToPersonsLocalized } from './pushLocalized';
import { forgetEvent, hereNow, markHere } from './livePresence';

// The live event: the host speaks; with the door open members raise a hand and speak one at a time, in the order of the line, each for a
// limited time. This file is the one place that knows the line, whose turn it is and when it ends. It keeps that in the database (one
// event at a time is changed under a lock) and tells LiveKit only who may speak: the host, and the one person whose turn it is.

export class LiveError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

/** How long a person called to speak has to tap "Start speaking" before the line moves on. */
/** The warning that is shown when this many seconds of a turn are left. */
export const WARNING_SECONDS = 30;
export const MIN_TURN_SECONDS = 30;
export const MAX_TURN_SECONDS = 900;
export const DEFAULT_TURN_SECONDS = 180;

type Tx = Prisma.TransactionClient;
/** Ids in the log are cut short: enough to follow one phone through an evening. */
export const short = (id: string) => id.slice(0, 8);
const OPEN = ['WAITING', 'CALLED', 'SPEAKING'] as const;

interface Effects {
  provider: string;
  /** Changes to make in LiveKit after the database change is saved. */
  speak: { room: string; identity: string; canSpeak: boolean }[];
  /** Every listener at once ("Mute everyone", or all microphones opened again). */
  everyone?: { room: string; hostPersonId: string; canSpeak: boolean };
  closeRoom?: string;
  poke?: string;
}

let clock = () => new Date();
/** Tests only. */
export function setLiveClockForTests(fn: (() => Date) | null): void {
  clock = fn ?? (() => new Date());
}

async function applyEffects(e: Effects): Promise<void> {
  const d = driverFor(e.provider);
  for (const s of e.speak) await d.setCanSpeak(s.room, s.identity, s.canSpeak).catch((err) => console.warn('[live] could not change who may speak', { room: s.room, err: String(err?.message ?? err).slice(0, 120) }));
  if (e.everyone) {
    const { room, hostPersonId, canSpeak } = e.everyone;
    const there = (await d.listParticipants(room).catch(() => [])).filter((p) => p.identity !== hostPersonId);
    const done = await Promise.allSettled(there.map((p) => d.setCanSpeak(room, p.identity, canSpeak)));
    const failed = done.filter((r) => r.status === 'rejected').length;
    if (failed) console.warn('[live] could not change who may speak', { room, failed, of: there.length });
  }
  if (e.closeRoom) await d.closeRoom(e.closeRoom).catch(() => {});
  if (e.poke) pokeLiveEvent(e.poke);
}

/** Ends a turn whose set time is over (turns have none since 28 December 2026: one that was started before then still ends). */
async function settle(tx: Tx, ev: LiveEvent, now: Date, fx: Effects): Promise<void> {
  const speaking = await tx.liveHand.findMany({ where: { eventId: ev.id, status: 'SPEAKING', turnEndsAt: { lte: now } } });
  for (const h of speaking) {
    await tx.liveHand.update({ where: { id: h.id }, data: { status: 'DONE', endedAt: now } });
    fx.speak.push({ room: ev.roomName, identity: h.personId, canSpeak: false });
    fx.poke = ev.communityId;
  }
}

/** Runs one change of one event alone (a lock per event), settles the clock first, then tells LiveKit and the listeners. */
async function act<T>(eventId: string, run: (tx: Tx, ev: LiveEvent, now: Date, fx: Effects) => Promise<T>): Promise<T> {
  const fx: Effects = { provider: 'livekit', speak: [] };
  const result = await prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${eventId}))`;
      const ev = await tx.liveEvent.findUnique({ where: { id: eventId } });
      if (!ev) throw new LiveError(404, 'This live event does not exist.');
      fx.provider = ev.provider;
      const now = clock();
      if (ev.status === 'LIVE') await settle(tx, ev, now, fx);
      const fresh = (await tx.liveEvent.findUnique({ where: { id: eventId } }))!;
      return run(tx, fresh, now, fx);
    },
    { timeout: 15000 },
  );
  await applyEffects(fx);
  return result;
}

function requireLive(ev: LiveEvent): void {
  if (ev.status !== 'LIVE') throw new LiveError(409, 'This live event has ended.', 'ENDED');
}
function requireHost(ev: LiveEvent, personId: string): void {
  if (ev.hostPersonId !== personId) throw new LiveError(403, 'Only the host can do this.', 'NOT_HOST');
}
async function requireAccess(ev: LiveEvent, personId: string): Promise<void> {
  if (ev.hostPersonId === personId) return;
  if (!(await hasConversationAccess(personId, ev.communityId))) throw new LiveError(403, 'This live event is for the members of this group.', 'NO_ACCESS');
}

/** Ends whoever is speaking or has been called (used before the next person is called). */
async function endCurrent(tx: Tx, ev: LiveEvent, now: Date, fx: Effects): Promise<void> {
  const speaking = await tx.liveHand.findMany({ where: { eventId: ev.id, status: 'SPEAKING' } });
  for (const h of speaking) {
    await tx.liveHand.update({ where: { id: h.id }, data: { status: 'DONE', endedAt: now } });
    fx.speak.push({ room: ev.roomName, identity: h.personId, canSpeak: false });
  }
  await tx.liveHand.updateMany({ where: { eventId: ev.id, status: 'CALLED' }, data: { status: 'SKIPPED', endedAt: now } });
}

// ---------- the alerts on members' phones ----------

/** "Live now" and, later, "You missed our live" carry the same marks, so the second takes the place of the first: on the screen (tag) and,
 * for a phone that was off, while it is still waiting to be delivered (topic). */
const alertMarks = (communityId: string) => ({ tag: `live-${communityId}`, topic: crypto.createHash('sha256').update(`live:${communityId}`).digest('base64url').slice(0, 32) });

const DAYS = [['Sunday', 'dimanche'], ['Monday', 'lundi'], ['Tuesday', 'mardi'], ['Wednesday', 'mercredi'], ['Thursday', 'jeudi'], ['Friday', 'vendredi'], ['Saturday', 'samedi']] as const;

/** The words of "You missed our live", in Cameroon time (UTC+1 all year). A live that was given no name of its own is not named. */
export function missedLiveText(french: boolean, groupName: string, liveTitle: string, startedAt: Date): { title: string; body: string } {
  const local = new Date(startedAt.getTime() + 60 * 60 * 1000);
  const day = DAYS[local.getUTCDay()][french ? 1 : 0];
  const h = local.getUTCHours();
  const min = String(local.getUTCMinutes()).padStart(2, '0');
  const when = french ? `${day} à ${h} h ${min}` : `${day} at ${((h + 11) % 12) + 1}:${min} ${h < 12 ? 'am' : 'pm'}`;
  const named = !['live event', 'direct'].includes(liveTitle.trim().toLowerCase());
  const what = named ? `${liveTitle.trim()}, ${when}` : when.charAt(0).toUpperCase() + when.slice(1);
  return french
    ? { title: `🙏 Vous avez manqué notre direct · ${groupName}`, body: `${what}. Rejoignez-nous la prochaine fois.` }
    : { title: `🙏 You missed our live · ${groupName}`, body: `${what}. Please join us next time.` };
}

async function tellWhoMissed(eventId: string): Promise<void> {
  const ev = await prisma.liveEvent.findUnique({ where: { id: eventId }, include: { community: { select: { name: true } } } });
  if (!ev) return;
  const members = await prisma.communityMembership.findMany({ where: { communityId: ev.communityId, status: 'ACTIVE', personId: { notIn: [ev.hostPersonId, ...ev.joinedIds] } }, select: { personId: true } });
  await pushToPersonsLocalized(members.map((m) => m.personId), (french) => ({
    ...missedLiveText(french, ev.community.name, ev.title, ev.startedAt),
    ...alertMarks(ev.communityId),
    url: `/member/chats/group/${ev.communityId}`,
  }));
}

// ---------- starting and ending ----------

/**
 * Where a live event may be started. While live events are being tried out (the founder, 26 December 2026) only in a test group: a group
 * with the word "test" in its name. Set LIVE_GROUPS=all on the server to open them in every group, Headquarters included.
 */
export function liveAllowedIn(groupName: string, setting = process.env.LIVE_GROUPS): boolean {
  return String(setting ?? '').trim().toLowerCase() === 'all' || /\btest\b/i.test(groupName);
}

/** Whether this person sees the "Start a live event" button in this group. */
export async function canStartIn(communityId: string, personId: string): Promise<boolean> {
  if (!(await isCentralAdminPerson(personId))) return false;
  const community = await prisma.community.findUnique({ where: { id: communityId }, select: { name: true } });
  return Boolean(community && liveAllowedIn(community.name));
}

export async function startEvent(input: { hostPersonId: string; communityId: string; title: string; provider?: string; notify?: boolean; /** The Meditation and Prayer Room it is turned on in (roomLive.ts has checked that it may be). */ gatheringId?: string }): Promise<LiveEvent> {
  if (!(await isCentralAdminPerson(input.hostPersonId))) throw new LiveError(403, 'Only the National Coordinator can start a live event.', 'NOT_HOST');
  const community = await prisma.community.findUnique({ where: { id: input.communityId }, select: { id: true, name: true } });
  if (!community) throw new LiveError(404, 'This group does not exist.');
  if (!input.gatheringId && !liveAllowedIn(community.name)) throw new LiveError(403, 'Live events are being tried out in the test group only for now.', 'TEST_GROUP_ONLY');
  const title = input.title.trim().slice(0, 120) || 'Live event';
  const choices = providerChoices();
  const provider: LiveProvider = isLiveProvider(input.provider) ? input.provider : choices.find((c) => c.isDefault)!.id;
  if (!choices.find((c) => c.id === provider)?.configured) throw new LiveError(400, 'This sound service is not set up yet.', 'PROVIDER_NOT_READY');
  const existing = await prisma.liveEvent.findFirst({ where: { communityId: input.communityId, status: 'LIVE' } });
  // The Coordinator's own earlier live in this group never stands in the way of a new one: it is ended. (One left behind by a
  // deleted card could not be reached to be ended, and "a live is already going on" stopped the evening.)
  if (existing && existing.hostPersonId !== input.hostPersonId) throw new LiveError(409, 'A live event is already going on in this group.', 'ALREADY_LIVE');
  const announced = input.notify !== false;
  // Started again (the network failed, say): the new "Live now" speaks for both, and whoever had joined is still counted as joined.
  const restarted = Boolean(existing && announced);
  if (existing) await endEvent(existing.id, null, { restarted });
  const ev = await prisma.liveEvent.create({
    data: { communityId: input.communityId, hostPersonId: input.hostPersonId, title, provider, roomName: `ge-${crypto.randomBytes(9).toString('hex')}`, turnSeconds: DEFAULT_TURN_SECONDS, gatheringId: input.gatheringId ?? null, openMics: true, announced, joinedIds: restarted ? existing!.joinedIds : [] },
  });
  console.log(`[live] start ev=${short(ev.id)} where=${ev.gatheringId ? 'room' : 'group'} by=${short(ev.hostPersonId)} service=${ev.provider}`);
  pokeLiveEvent(ev.communityId);
  if (announced) {
    void (async () => {
      const members = await prisma.communityMembership.findMany({ where: { communityId: ev.communityId, status: 'ACTIVE', personId: { not: ev.hostPersonId } }, select: { personId: true } });
      await pushToPersons(members.map((m) => m.personId), {
        title: `🔴 Live now · ${community.name}`,
        body: `${title}. Tap to join and listen.`,
        url: `/member/chats/group/${ev.communityId}`,
        ...alertMarks(ev.communityId),
      });
    })().catch(() => {});
  }
  return ev;
}

/** `hostPersonId` null: the room it was held in was closed (it ends by itself). */
export async function endEvent(eventId: string, hostPersonId: string | null, opts: { restarted?: boolean } = {}): Promise<void> {
  const toTell: string[] = [];
  await act(eventId, async (tx, ev, now, fx) => {
    if (hostPersonId !== null) requireHost(ev, hostPersonId);
    if (ev.status === 'ENDED') return;
    await tx.liveHand.updateMany({ where: { eventId, status: 'SPEAKING' }, data: { status: 'DONE', endedAt: now } });
    await tx.liveHand.updateMany({ where: { eventId, status: { in: ['WAITING', 'CALLED'] } }, data: { status: 'REMOVED', endedAt: now } });
    await tx.liveEvent.update({ where: { id: eventId }, data: { status: 'ENDED', endedAt: now, doorOpen: false } });
    console.log(`[live] end ev=${short(eventId)}`);
    fx.closeRoom = ev.roomName;
    fx.poke = ev.communityId;
    forgetEvent(eventId);
    if (ev.announced && !opts.restarted) toTell.push(ev.id);
  });
  for (const id of toTell) void tellWhoMissed(id).catch(() => {});
}

// ---------- the host's controls ----------

/**
 * A live starts with every microphone open: whoever joins is heard, so people can be greeted and answer. "Mute everyone" leaves only the
 * host's (raising a hand and speaking in turn works as before); opened again, each person switches their own microphone on.
 */
export async function setOpenMics(eventId: string, hostPersonId: string, open: boolean): Promise<void> {
  await act(eventId, async (tx, ev, now, fx) => {
    requireHost(ev, hostPersonId);
    requireLive(ev);
    // A turn under way is over. Those waiting keep their place when everybody is muted; with every microphone open there is no line.
    await endCurrent(tx, ev, now, fx);
    if (open) await tx.liveHand.updateMany({ where: { eventId, status: 'WAITING' }, data: { status: 'REMOVED', endedAt: now } });
    await tx.liveEvent.update({ where: { id: eventId }, data: { openMics: open, doorOpen: false, mutedIds: [] } });
    fx.everyone = { room: ev.roomName, hostPersonId: ev.hostPersonId, canSpeak: open };
    fx.poke = ev.communityId;
  });
}

/**
 * The host picks one person and lets them speak: their microphone comes on by itself. While everybody is muted only one such person
 * speaks at a time (whoever spoke before is done); with every microphone open it simply un-mutes that person.
 */
export async function letSpeak(eventId: string, hostPersonId: string, personId: string): Promise<void> {
  await act(eventId, async (tx, ev, now, fx) => {
    requireHost(ev, hostPersonId);
    requireLive(ev);
    if (personId === ev.hostPersonId) throw new LiveError(400, 'The host does not need a turn.');
    if (!(await hasConversationAccess(personId, ev.communityId))) throw new LiveError(403, 'This person is not a member of this group.', 'NO_ACCESS');
    const mine = await tx.liveHand.findFirst({ where: { eventId, personId, status: { in: [...OPEN] } } });
    if (ev.openMics) {
      await tx.liveEvent.update({ where: { id: eventId }, data: { mutedIds: ev.mutedIds.filter((id) => id !== personId) } });
      if (mine) await tx.liveHand.update({ where: { id: mine.id }, data: { status: 'DONE', endedAt: now } });
    } else {
      const others = await tx.liveHand.findMany({ where: { eventId, personId: { not: personId }, status: { in: ['SPEAKING', 'CALLED'] } } });
      for (const h of others) {
        await tx.liveHand.update({ where: { id: h.id }, data: { status: h.status === 'SPEAKING' ? 'DONE' : 'SKIPPED', endedAt: now } });
        if (h.status === 'SPEAKING') fx.speak.push({ room: ev.roomName, identity: h.personId, canSpeak: false });
      }
      const speaking = { status: 'SPEAKING', calledAt: now, speakingStartedAt: now, turnEndsAt: null };
      if (mine) await tx.liveHand.update({ where: { id: mine.id }, data: speaking });
      else await tx.liveHand.create({ data: { eventId, personId, invited: true, ...speaking } });
    }
    fx.speak.push({ room: ev.roomName, identity: personId, canSpeak: true });
    fx.poke = ev.communityId;
  });
}

/** The host mutes one person. They stay in the live and keep listening. */
export async function mutePerson(eventId: string, hostPersonId: string, personId: string): Promise<void> {
  await act(eventId, async (tx, ev, now, fx) => {
    requireHost(ev, hostPersonId);
    requireLive(ev);
    if (personId === ev.hostPersonId) throw new LiveError(400, 'Use your own microphone button.');
    if (ev.openMics) {
      await tx.liveEvent.update({ where: { id: eventId }, data: { mutedIds: [...new Set([...ev.mutedIds, personId])] } });
    } else {
      const turns = await tx.liveHand.findMany({ where: { eventId, personId, status: { in: ['SPEAKING', 'CALLED'] } } });
      for (const h of turns) await tx.liveHand.update({ where: { id: h.id }, data: { status: h.status === 'SPEAKING' ? 'DONE' : 'SKIPPED', endedAt: now } });
    }
    fx.speak.push({ room: ev.roomName, identity: personId, canSpeak: false });
    fx.poke = ev.communityId;
  });
}

export async function setDoor(eventId: string, hostPersonId: string, open: boolean): Promise<void> {
  await act(eventId, async (tx, ev, _now, fx) => {
    requireHost(ev, hostPersonId);
    requireLive(ev);
    await tx.liveEvent.update({ where: { id: eventId }, data: { doorOpen: open } });
    fx.poke = ev.communityId;
  });
}

export async function setTurnSeconds(eventId: string, hostPersonId: string, seconds: number): Promise<void> {
  if (!Number.isInteger(seconds) || seconds < MIN_TURN_SECONDS || seconds > MAX_TURN_SECONDS) throw new LiveError(400, `A turn can be between ${MIN_TURN_SECONDS} seconds and ${MAX_TURN_SECONDS / 60} minutes.`);
  await act(eventId, async (tx, ev, _now, fx) => {
    requireHost(ev, hostPersonId);
    requireLive(ev);
    await tx.liveEvent.update({ where: { id: eventId }, data: { turnSeconds: seconds } });
    fx.poke = ev.communityId;
  });
}

/** Calls the first person in the line (whoever speaks now is thanked and their microphone is switched off). */
export async function callNext(eventId: string, hostPersonId: string): Promise<LiveHand> {
  return act(eventId, async (tx, ev, now, fx) => {
    requireHost(ev, hostPersonId);
    requireLive(ev);
    const next = await tx.liveHand.findFirst({ where: { eventId, status: 'WAITING' }, orderBy: [{ raisedAt: 'asc' }, { id: 'asc' }] });
    if (!next) throw new LiveError(409, 'The line is empty.', 'EMPTY_LINE');
    await endCurrent(tx, ev, now, fx);
    const called = await tx.liveHand.update({ where: { id: next.id }, data: { status: 'CALLED', calledAt: now } });
    fx.poke = ev.communityId;
    return called;
  });
}

/** Calls one chosen person, even if they did not raise a hand (they are then invited). */
export async function callPerson(eventId: string, hostPersonId: string, personId: string): Promise<LiveHand> {
  return act(eventId, async (tx, ev, now, fx) => {
    requireHost(ev, hostPersonId);
    requireLive(ev);
    if (personId === ev.hostPersonId) throw new LiveError(400, 'The host does not need a turn.');
    if (!(await hasConversationAccess(personId, ev.communityId))) throw new LiveError(403, 'This person is not a member of this group.', 'NO_ACCESS');
    const mine = await tx.liveHand.findFirst({ where: { eventId, personId, status: { in: [...OPEN] } } });
    await endCurrent(tx, ev, now, fx);
    const called = mine
      ? await tx.liveHand.update({ where: { id: mine.id }, data: { status: 'CALLED', calledAt: now } })
      : await tx.liveHand.create({ data: { eventId, personId, status: 'CALLED', invited: true, calledAt: now } });
    fx.poke = ev.communityId;
    return called;
  });
}

/** Ends the turn of the person who speaks now. */
export async function stopTurn(eventId: string, hostPersonId: string): Promise<void> {
  await act(eventId, async (tx, ev, now, fx) => {
    requireHost(ev, hostPersonId);
    requireLive(ev);
    await endCurrent(tx, ev, now, fx);
    fx.poke = ev.communityId;
  });
}

export async function extendTurn(eventId: string, hostPersonId: string, seconds: number): Promise<void> {
  if (!Number.isInteger(seconds) || seconds < 10 || seconds > 600) throw new LiveError(400, 'Add between 10 seconds and 10 minutes.');
  await act(eventId, async (tx, ev, _now, fx) => {
    requireHost(ev, hostPersonId);
    requireLive(ev);
    const h = await tx.liveHand.findFirst({ where: { eventId, status: 'SPEAKING' } });
    if (!h || !h.turnEndsAt) throw new LiveError(409, 'Nobody is speaking now.', 'NO_SPEAKER');
    await tx.liveHand.update({ where: { id: h.id }, data: { turnEndsAt: new Date(h.turnEndsAt.getTime() + seconds * 1000) } });
    fx.poke = ev.communityId;
  });
}

export async function removeHand(eventId: string, hostPersonId: string, handId: string): Promise<void> {
  await act(eventId, async (tx, ev, now, fx) => {
    requireHost(ev, hostPersonId);
    requireLive(ev);
    const h = await tx.liveHand.findUnique({ where: { id: handId } });
    if (!h || h.eventId !== eventId || !OPEN.includes(h.status as never)) throw new LiveError(404, 'This person is no longer in the line.');
    await tx.liveHand.update({ where: { id: h.id }, data: { status: h.status === 'SPEAKING' ? 'DONE' : 'REMOVED', endedAt: now } });
    if (h.status === 'SPEAKING') fx.speak.push({ room: ev.roomName, identity: h.personId, canSpeak: false });
    fx.poke = ev.communityId;
  });
}

// ---------- a member's own actions ----------

export async function raiseHand(eventId: string, personId: string): Promise<LiveHand> {
  return act(eventId, async (tx, ev, _now, fx) => {
    requireLive(ev);
    await requireAccess(ev, personId);
    if (personId === ev.hostPersonId) throw new LiveError(400, 'The host does not need to raise a hand.');
    const mine = await tx.liveHand.findFirst({ where: { eventId, personId, status: { in: [...OPEN] } } });
    if (mine) return mine;
    // While every microphone is open there is nothing to ask for: a turn is asked for while people are muted.
    if (ev.openMics && !ev.mutedIds.includes(personId)) throw new LiveError(409, 'Everybody can speak now: turn your microphone on.', 'ALL_OPEN');
    const hand = await tx.liveHand.create({ data: { eventId, personId } });
    fx.poke = ev.communityId;
    return hand;
  });
}

/** Lowers the hand: leaves the line, declines a call, or finishes the turn that is going on. */
export async function lowerHand(eventId: string, personId: string): Promise<void> {
  await act(eventId, async (tx, ev, now, fx) => {
    const mine = await tx.liveHand.findFirst({ where: { eventId, personId, status: { in: [...OPEN] } } });
    if (!mine) return;
    const status = mine.status === 'WAITING' ? 'REMOVED' : mine.status === 'CALLED' ? 'SKIPPED' : 'DONE';
    await tx.liveHand.update({ where: { id: mine.id }, data: { status, endedAt: now } });
    if (mine.status === 'SPEAKING') fx.speak.push({ room: ev.roomName, identity: personId, canSpeak: false });
    fx.poke = ev.communityId;
  });
}

/** The person who was called taps "Start speaking": their turn begins now and their microphone may be used. */
export async function startTurn(eventId: string, personId: string): Promise<LiveHand> {
  return act(eventId, async (tx, ev, now, fx) => {
    requireLive(ev);
    const mine = await tx.liveHand.findFirst({ where: { eventId, personId, status: 'CALLED' } });
    if (!mine) throw new LiveError(409, 'It is not your turn (the time to start may have passed).', 'NOT_CALLED');
    const speaking = await tx.liveHand.findFirst({ where: { eventId, status: 'SPEAKING' } });
    if (speaking) await endCurrent(tx, ev, now, fx);
    const hand = await tx.liveHand.update({
      where: { id: mine.id },
      // No clock: the turn ends when the host lets the next one speak, or the person says they have finished (the founder, 28 December 2026).
      data: { status: 'SPEAKING', speakingStartedAt: now, turnEndsAt: null },
    });
    fx.speak.push({ room: ev.roomName, identity: personId, canSpeak: true });
    fx.poke = ev.communityId;
    return hand;
  });
}

// ---------- joining and the state everyone sees ----------

export async function joinPass(eventId: string, personId: string): Promise<{ url: string; token: string; role: 'host' | 'speaker' | 'listener'; openMics: boolean; provider: string; room: string; identity: string }> {
  const ev = await prisma.liveEvent.findUnique({ where: { id: eventId } });
  if (!ev) throw new LiveError(404, 'This live event does not exist.');
  requireLive(ev);
  await requireAccess(ev, personId);
  const person = await prisma.person.findUnique({ where: { id: personId }, select: { name: true } });
  const speaking = ev.hostPersonId === personId ? null : await prisma.liveHand.findFirst({ where: { eventId, personId, status: 'SPEAKING' } });
  const role = ev.hostPersonId === personId ? 'host' : speaking ? 'speaker' : 'listener';
  // Open to this person: every microphone is on and the host has not muted theirs.
  const open = ev.openMics && !ev.mutedIds.includes(personId);
  const pass = await driverFor(ev.provider).pass(ev.roomName, personId, person?.name ?? 'Member', role !== 'listener' || open, speaking?.turnEndsAt ?? undefined);
  if (!pass) throw new LiveError(503, 'Live audio is not set up on the server yet.', 'NOT_CONFIGURED');
  if (role !== 'host') {
    await prisma.liveEvent.updateMany({ where: { id: eventId, NOT: { joinedIds: { has: personId } } }, data: { joinedIds: { push: personId } } }).catch(() => {});
  }
  console.log(`[live] join ev=${short(ev.id)} who=${short(personId)} role=${role} may=${role !== 'listener' || open ? 'speak' : 'listen'}`);
  return { ...pass, role, openMics: open, provider: ev.provider, room: ev.roomName, identity: personId };
}

const participantCache = new Map<string, { at: number; people: Listener[] }>();

type Listener = { identity: string; name: string; micOn?: boolean };

async function listeners(eventId: string, room: string, provider: string): Promise<Listener[]> {
  // Services that cannot tell us who is in the room (Agora, Daily): the pages' own heartbeat.
  if (provider !== 'livekit') return hereNow(eventId).map((identity) => ({ identity, name: '' }));
  const kept = participantCache.get(room);
  const t = Date.now();
  if (kept && t - kept.at < 3000) return kept.people;
  const people = await driverFor(provider).listParticipants(room);
  participantCache.set(room, { at: t, people });
  if (participantCache.size > 200) participantCache.delete(participantCache.keys().next().value as string);
  return people;
}

async function personCards(ids: string[]) {
  const rows = await prisma.person.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, photoStorageKey: true, photoUpdatedAt: true } });
  return new Map(rows.map((p) => [p.id, { personId: p.id, name: p.name, photoUrl: profilePhotoPath(p) }]));
}

/** What a screen shows: the event, who speaks (and for how long), who is called, the line, the viewer's own place, and (for the host) who listens. */
export async function eventState(eventId: string, viewerPersonId: string) {
  // The clock is settled first (a finished turn is closed and the microphone switched off), but only when something is due.
  const probe = await prisma.liveEvent.findUnique({ where: { id: eventId } });
  if (!probe) throw new LiveError(404, 'This live event does not exist.');
  await requireAccess(probe, viewerPersonId);
  const now = clock();
  if (probe.status === 'LIVE') {
    const due = await prisma.liveHand.count({
      where: { eventId, status: 'SPEAKING', turnEndsAt: { lte: now } },
    });
    if (due > 0) await act(eventId, async () => undefined);
  }
  const ev = (await prisma.liveEvent.findUnique({ where: { id: eventId } }))!;
  const hands = await prisma.liveHand.findMany({ where: { eventId, status: { in: [...OPEN] } }, orderBy: [{ raisedAt: 'asc' }, { id: 'asc' }] });
  const here = ev.status === 'LIVE' ? await listeners(ev.id, ev.roomName, ev.provider) : [];
  const ids = [...new Set([ev.hostPersonId, ...hands.map((h) => h.personId), ...(ev.hostPersonId === viewerPersonId ? here.map((p) => p.identity) : [])])];
  const cards = await personCards(ids);
  const card = (id: string) => cards.get(id) ?? { personId: id, name: 'Member', photoUrl: null };
  const speakingHand = hands.find((h) => h.status === 'SPEAKING');
  const calledHand = hands.find((h) => h.status === 'CALLED');
  const waiting = hands.filter((h) => h.status === 'WAITING');
  const turn = (h: LiveHand) => ({
    handId: h.id,
    ...card(h.personId),
    invited: h.invited,
    endsAt: h.turnEndsAt ? h.turnEndsAt.toISOString() : null,
    secondsLeft: h.turnEndsAt ? Math.max(0, Math.ceil((h.turnEndsAt.getTime() - now.getTime()) / 1000)) : null,
    startsBefore: null,
  });
  const myHand = hands.find((h) => h.personId === viewerPersonId) ?? null;
  const isHost = ev.hostPersonId === viewerPersonId;
  return {
    serverNow: now.toISOString(),
    event: { id: ev.id, communityId: ev.communityId, provider: ev.provider, title: ev.title, status: ev.status, doorOpen: ev.doorOpen, openMics: ev.openMics, turnSeconds: ev.turnSeconds, startedAt: ev.startedAt.toISOString(), endedAt: ev.endedAt?.toISOString() ?? null, warningSeconds: WARNING_SECONDS, callWindowSeconds: 0 },
    host: card(ev.hostPersonId),
    speaking: speakingHand ? turn(speakingHand) : null,
    called: calledHand ? turn(calledHand) : null,
    line: waiting.map((h, i) => ({ handId: h.id, position: i + 1, invited: h.invited, ...card(h.personId) })),
    me: { isHost, personId: viewerPersonId, handId: myHand?.id ?? null, status: myHand?.status ?? null, position: myHand?.status === 'WAITING' ? waiting.findIndex((h) => h.id === myHand.id) + 1 : null, muted: ev.openMics && ev.mutedIds.includes(viewerPersonId) },
    listening: here.filter((p) => p.identity !== ev.hostPersonId).length,
    listeners: isHost
      ? here
          .filter((p) => p.identity !== ev.hostPersonId)
          .map((p) => ({ ...card(p.identity), canSpeak: ev.openMics ? !ev.mutedIds.includes(p.identity) : speakingHand?.personId === p.identity, micOn: p.micOn }))
      : undefined,
  };
}

/** The live event of a group, if one is going on now (for the card in the chat). A live inside the prayer room is joined from the room's own card. */
export async function currentEventOf(communityId: string, viewerPersonId: string): Promise<{ id: string; title: string; hostName: string; doorOpen: boolean; startedAt: string } | null> {
  if (!(await hasConversationAccess(viewerPersonId, communityId))) throw new LiveError(403, 'This is for the members of this group.', 'NO_ACCESS');
  const ev = await prisma.liveEvent.findFirst({ where: { communityId, status: 'LIVE', gatheringId: null }, include: { hostPerson: { select: { name: true } } } });
  return ev ? { id: ev.id, title: ev.title, hostName: ev.hostPerson.name, doorOpen: ev.doorOpen, startedAt: ev.startedAt.toISOString() } : null;
}

/** Closes the turns whose set time is over, for every live event. */
export async function enforceLiveEvents(): Promise<void> {
  const now = clock();
  const due = await prisma.liveHand.findMany({
    where: { status: 'SPEAKING', turnEndsAt: { lte: now }, event: { status: 'LIVE' } },
    select: { eventId: true },
    distinct: ['eventId'],
  });
  for (const d of due) await act(d.eventId, async () => undefined).catch(() => {});
}

/** A page says "I am still here, listening" (every 10 seconds or so). Returns who hosts it, or null when it is over. */
export async function heartbeat(eventId: string, personId: string): Promise<{ hostPersonId: string } | null> {
  const ev = await prisma.liveEvent.findUnique({ where: { id: eventId }, select: { id: true, status: true, communityId: true, hostPersonId: true } });
  if (!ev || ev.status !== 'LIVE') return null;
  await requireAccess(ev as LiveEvent, personId);
  markHere(eventId, personId);
  return { hostPersonId: ev.hostPersonId };
}
