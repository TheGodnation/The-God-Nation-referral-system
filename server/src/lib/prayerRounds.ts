import { readOnce, type ReadOnce } from './roomShare';
import { prisma } from './prisma';
import { isCentralAdminPerson } from './centralAdmin';
import { profilePhotoPath } from './profilePhoto';
import { pushToPersonsLocalized } from './pushLocalized';
import { communityAudience } from './presence';
import { mixIfComplete, mixRoundOnServer } from './prayerMixServer';
import { reactionTallies } from './reactionTally';
import { getHeadquartersCommunityId } from './tree';
import { inRoomIds } from './roomPresence';
import { topicsOpen, assertNotPaused, awardPresenceFor, GatheringError, loadGathering, verifyClip, type ClipIn } from './gatherings';

// The prayer card (decided by the founder on 6 December 2026). Members give prayer topics (written, or a short voice note; private
// if they wish: only the day's prayer leaders and the central admin see it). The central admin chooses, for each date, who leads
// the prayer and who helps. A leader starts a time of praying together for a topic (or a point of their own, with a short voice
// instruction) for a few minutes; members tap "Join the prayer" and their phone records them praying; at Amen (or when the time is
// up) every recording stops. The leader's phone then joins the voices into one recording, posted under the topic. Nobody hears the
// others live: the joined recording is heard after Amen.

const MIN = 60 * 1000;
export const ROUND_MINUTES = [1, 2, 3, 5] as const;
/** The Headquarters room's prayer time, always. */
export const HQ_ROUND_MINUTES = 2;
/** Recordings of a round are still accepted this long after its end (a very slow connection sends its voice when it can). */
export const VOICE_GRACE_MS = 30 * MIN;
/** A recording can be a little longer than the round (the phone stops a moment after the end). */
const VOICE_SLACK_MS = 30_000;
export const TOPIC_MAX_MS = 70_000;
export const INSTRUCTION_MAX_MS = 2 * MIN + 10_000;
export const TOPIC_TEXT_MAX = 1000;
/** Rounds can be started from 5 minutes before the start to 30 minutes after the end. */
const ROUNDS_FROM_MS = 5 * MIN;
const ROUNDS_UNTIL_MS = 30 * MIN;

type Event = Awaited<ReturnType<typeof loadGathering>>;
type Round = { startedAt: Date; plannedMs: number; endedAt: Date | null };

/** When a round ends: at Amen, or when its time is up. */
export const roundEnd = (r: Round) => (r.endedAt ? r.endedAt.getTime() : r.startedAt.getTime() + r.plannedMs);
export const roundActive = (r: Round, now: number) => now < roundEnd(r);

/** The central admin, or someone he chose to lead or help on this date. */
export async function canLeadPrayer(personId: string, eventId: string): Promise<boolean> {
  if (await isCentralAdminPerson(personId)) return true;
  return Boolean(await prisma.gatheringLeader.findUnique({ where: { eventId_personId: { eventId, personId } }, select: { id: true } }));
}

async function prayerEvent(eventId: string): Promise<Event> {
  const event = await loadGathering(eventId);
  if (event.cancelledAt) throw new GatheringError('This gathering was cancelled.', 409, 'CANCELLED');
  return event;
}

// ---- Leaders ----

/** The central admin chooses who leads (and who helps) on this date. Those newly chosen are told. */
export async function setLeaders(byPersonId: string, eventId: string, leads: { personId: string; role: 'LEAD' | 'HELPER' }[]) {
  if (!(await isCentralAdminPerson(byPersonId))) throw new GatheringError('Only the central admin chooses who leads.', 403, 'NOT_ALLOWED');
  const event = await loadGathering(eventId);
  const unique = [...new Map(leads.map((l) => [l.personId, l])).values()].slice(0, 12);
  const people = await prisma.person.findMany({ where: { id: { in: unique.map((l) => l.personId) }, erasedAt: null }, select: { id: true } });
  const known = new Set(people.map((p) => p.id));
  const wanted = unique.filter((l) => known.has(l.personId));
  const before = await prisma.gatheringLeader.findMany({ where: { eventId }, select: { personId: true } });
  const had = new Set(before.map((b) => b.personId));
  await prisma.$transaction([
    prisma.gatheringLeader.deleteMany({ where: { eventId, personId: { notIn: wanted.map((l) => l.personId) } } }),
    ...wanted.map((l) =>
      prisma.gatheringLeader.upsert({ where: { eventId_personId: { eventId, personId: l.personId } }, create: { eventId, personId: l.personId, role: l.role }, update: { role: l.role } }),
    ),
  ]);
  const fresh = wanted.filter((l) => !had.has(l.personId) && l.personId !== byPersonId);
  for (const l of fresh) {
    const day = (french: boolean) => event.startsAt.toLocaleDateString(french ? 'fr-FR' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Africa/Douala' });
    void pushToPersonsLocalized([l.personId], (french) =>
      french
        ? { title: l.role === 'LEAD' ? '🙏 Vous conduisez la prière' : '🙏 Vous aidez à conduire la prière', body: `${event.titleFr || event.title}, ${day(true)}.`, url: `/member/events/${eventId}`, tag: `prayer-lead-${eventId}` }
        : { title: l.role === 'LEAD' ? '🙏 You lead the prayer' : '🙏 You help lead the prayer', body: `${event.title}, ${day(false)}.`, url: `/member/events/${eventId}`, tag: `prayer-lead-${eventId}` },
    );
  }
  return wanted.length;
}

/** People of the assembly matching a name, for choosing leaders (the central admin only). */
export async function leaderCandidates(byPersonId: string, eventId: string, q: string) {
  if (!(await isCentralAdminPerson(byPersonId))) throw new GatheringError('Only the central admin chooses who leads.', 403, 'NOT_ALLOWED');
  const event = await loadGathering(eventId);
  const term = q.trim();
  if (term.length < 2) return [];
  const rows = await prisma.person.findMany({
    where: { erasedAt: null, name: { contains: term, mode: 'insensitive' }, communityMemberships: { some: { communityId: event.communityId, status: 'ACTIVE' } } },
    select: { id: true, name: true, photoStorageKey: true, photoUpdatedAt: true },
    orderBy: { name: 'asc' },
    take: 15,
  });
  return rows.map((p) => ({ personId: p.id, name: p.name, photoUrl: profilePhotoPath(p) }));
}

// ---- Topics ----

export async function addTopic(personId: string, eventId: string, input: { text?: string | null; audio?: ClipIn | null; private?: boolean }, now = new Date()) {
  const event = await prayerEvent(eventId);
  await assertNotPaused(personId, eventId, now);
  if (!topicsOpen(event, now) && !(await canLeadPrayer(personId, eventId))) throw new GatheringError('Prayer requests are not open yet.', 409, 'TOPICS_OFF');
  if (now.getTime() > event.endsAt.getTime() + ROUNDS_UNTIL_MS) throw new GatheringError('This prayer is over.', 409, 'CLOSED');
  const text = (input.text ?? '').trim().slice(0, TOPIC_TEXT_MAX) || null;
  if (!text && !input.audio) throw new GatheringError('Please write or record your prayer topic.', 400, 'EMPTY');
  if (input.audio) await verifyClip(input.audio, event.communityId, TOPIC_MAX_MS);
  const topic = await prisma.prayerTopic.create({
    data: {
      eventId,
      personId,
      text,
      // Every prayer request is prayed for by everyone: there is no private one any more (older private ones stay hidden as they were).
      private: false,
      ...(input.audio ? { audioKey: input.audio.storageKey, audioMime: input.audio.mimeType, audioBytes: input.audio.byteSize, audioDurationMs: Math.round(input.audio.durationMs) } : {}),
      createdAt: now,
    },
  });
  await awardPresenceFor(eventId, personId, now);
  return topic.id;
}

/** A topic is removed by its author, a leader of the day or the central admin (with the prayers made for it). */
export async function removeTopic(personId: string, eventId: string, topicId: string) {
  const topic = await prisma.prayerTopic.findUnique({ where: { id: topicId }, select: { eventId: true, personId: true } });
  if (!topic || topic.eventId !== eventId) throw new GatheringError('Prayer topic not found.', 404);
  if (topic.personId !== personId && !(await canLeadPrayer(personId, eventId))) throw new GatheringError('Only the person who gave it, or a leader, can remove it.', 403);
  await prisma.prayerTopic.delete({ where: { id: topicId } });
}

// ---- Rounds ----

/** A leader starts praying together, for a topic or a point of their own, for 1, 2, 3 or 5 minutes. Everyone is told. */
export async function startRound(personId: string, eventId: string, input: { topicId?: string | null; title?: string | null; minutes: number; instruction?: ClipIn | null }, now = new Date()) {
  const event = await prayerEvent(eventId);
  if (!(await canLeadPrayer(personId, eventId))) throw new GatheringError('Only the leaders of this prayer can start it.', 403, 'NOT_ALLOWED');
  const t = now.getTime();
  if (t < event.startsAt.getTime() - ROUNDS_FROM_MS || t > event.endsAt.getTime() + ROUNDS_UNTIL_MS) throw new GatheringError('Praying together is open during the gathering only.', 409, 'CLOSED');
  // The Headquarters room prays 2 minutes at most, every time (the founder, 17 December 2026); the leader may still say Amen sooner.
  const hq = (await getHeadquartersCommunityId()) === event.communityId;
  const minutes = hq ? HQ_ROUND_MINUTES : input.minutes;
  if (!(ROUND_MINUTES as readonly number[]).includes(minutes)) throw new GatheringError('Please choose 1, 2, 3 or 5 minutes.');
  const title = (input.title ?? '').trim().slice(0, 200) || null;
  let topicLabel: string | null = null;
  if (input.topicId) {
    const topic = await prisma.prayerTopic.findUnique({ where: { id: input.topicId }, select: { eventId: true, text: true, private: true, person: { select: { name: true } } } });
    if (!topic || topic.eventId !== eventId) throw new GatheringError('Prayer topic not found.', 404);
    // A private topic is never named in the alert everyone receives.
    topicLabel = topic.private ? null : topic.person.name;
  } else if (!title) {
    throw new GatheringError('Please choose a topic or write what we pray for.');
  }
  if (input.instruction) await verifyClip(input.instruction, event.communityId, INSTRUCTION_MAX_MS);
  const open = await prisma.prayerRound.findMany({ where: { eventId, endedAt: null }, select: { startedAt: true, plannedMs: true, endedAt: true } });
  if (open.some((r) => roundActive(r, t))) throw new GatheringError('A prayer is going on. Say Amen first.', 409, 'BUSY');
  const round = await prisma.prayerRound.create({
    data: {
      eventId,
      topicId: input.topicId ?? null,
      title,
      startedByPersonId: personId,
      startedAt: now,
      plannedMs: minutes * MIN,
      ...(input.instruction
        ? { instructionKey: input.instruction.storageKey, instructionMime: input.instruction.mimeType, instructionBytes: input.instruction.byteSize, instructionMs: Math.round(input.instruction.durationMs) }
        : {}),
    },
  });
  // Starting a prayer takes the room to the prayer.
  await prisma.assemblyEvent.updateMany({ where: { id: eventId, closedAt: null }, data: { roomStep: 'PRAYER', roomStepAt: now } });
  // The Headquarters room alerts by phone only those who are outside the room (the others see the prayer start on the screen).
  const insideNow = hq ? await inRoomIds(eventId, now) : new Set<string>();
  const audience = (await communityAudience(event.communityId)).filter((a) => !insideNow.has(a.personId));
  const what = (french: boolean) => title ?? (topicLabel ? (french ? `Pour ${topicLabel}` : `For ${topicLabel}`) : french ? 'Un sujet de prière' : 'A prayer topic');
  void pushToPersonsLocalized(
    audience.map((a) => a.personId).filter((id) => id !== personId),
    (french) =>
      french
        ? { title: `🙏 Nous prions maintenant · ${minutes} min`, body: `${what(true)}. Touchez « Rejoindre la prière ».`, url: `/member/chats/group/${event.communityId}`, tag: `prayer-round-${round.id}` }
        : { title: `🙏 We are praying now · ${minutes} min`, body: `${what(false)}. Tap "Join the prayer".`, url: `/member/chats/group/${event.communityId}`, tag: `prayer-round-${round.id}` },
  );
  return round.id;
}

async function loadRound(eventId: string, roundId: string) {
  const round = await prisma.prayerRound.findUnique({ where: { id: roundId } });
  if (!round || round.eventId !== eventId) throw new GatheringError('Prayer not found.', 404);
  return round;
}

/** "Join the prayer": while the prayer is going on. */
export async function joinRound(personId: string, eventId: string, roundId: string, now = new Date()) {
  const round = await loadRound(eventId, roundId);
  await assertNotPaused(personId, eventId, now);
  if (!roundActive(round, now.getTime())) throw new GatheringError('This prayer has ended.', 409, 'ENDED');
  await prisma.prayerVoice.upsert({ where: { roundId_personId: { roundId, personId } }, create: { roundId, personId, joinedAt: now }, update: {} });
  await awardPresenceFor(eventId, personId, now);
}

/** The member's recording of their praying, sent when the prayer stops. */
export async function sendVoice(personId: string, eventId: string, roundId: string, clip: ClipIn, now = new Date()) {
  const round = await loadRound(eventId, roundId);
  const event = await loadGathering(eventId);
  const voice = await prisma.prayerVoice.findUnique({ where: { roundId_personId: { roundId, personId } } });
  if (!voice) throw new GatheringError('Please join the prayer first.', 409, 'NOT_JOINED');
  if (now.getTime() > roundEnd(round) + VOICE_GRACE_MS) throw new GatheringError('This prayer has ended.', 409, 'ENDED');
  await verifyClip(clip, event.communityId, round.plannedMs + VOICE_SLACK_MS);
  await prisma.prayerVoice.update({ where: { id: voice.id }, data: { storageKey: clip.storageKey, mime: clip.mimeType, bytes: clip.byteSize, durationMs: Math.round(clip.durationMs), sentAt: now } });
  if (round.mixKey) {
    // A late voice (a slow line): the joined prayer is made again, with this voice in it.
    await prisma.prayerRound.update({ where: { id: roundId }, data: { mixVersion: 0 } });
    void mixRoundOnServer(roundId).catch(() => {});
  } else {
    // The last voice in a prayer that has ended: the server joins them at once.
    void mixIfComplete(roundId, now).catch(() => {});
  }
}

/** Amen: the prayer stops now for everyone (a leader). */
export async function amenRound(personId: string, eventId: string, roundId: string, now = new Date()) {
  if (!(await canLeadPrayer(personId, eventId))) throw new GatheringError('Only the leaders of this prayer can say Amen here.', 403, 'NOT_ALLOWED');
  const round = await loadRound(eventId, roundId);
  if (!roundActive(round, now.getTime())) return;
  await prisma.prayerRound.updateMany({ where: { id: roundId, endedAt: null }, data: { endedAt: now } });
}

/** The voices joined into one recording, sent by a leader's phone after the prayer. */
export async function sendMix(personId: string, eventId: string, roundId: string, clip: ClipIn & { voices: number }, now = new Date()) {
  if (!(await canLeadPrayer(personId, eventId))) throw new GatheringError('Only the leaders of this prayer can post it.', 403, 'NOT_ALLOWED');
  const round = await loadRound(eventId, roundId);
  if (roundActive(round, now.getTime())) throw new GatheringError('The prayer is still going on.', 409, 'ACTIVE');
  const event = await loadGathering(eventId);
  // The server already joined it (small and quick to play): a leader's phone does not replace it.
  if (round.mixKey && round.mixMime !== 'audio/wav') return;
  await verifyClip(clip, event.communityId, round.plannedMs + VOICE_SLACK_MS * 2);
  await prisma.prayerRound.update({ where: { id: roundId }, data: { mixKey: clip.storageKey, mixMime: clip.mimeType, mixBytes: clip.byteSize, mixMs: Math.round(clip.durationMs), mixVoices: clip.voices, ...(round.endedAt ? {} : { endedAt: new Date(roundEnd(round)) }) } });
}

/** The same joined prayer in a compact sound, sent by the leader's phone after the first (a phone on a slow line plays it at once). */
export async function sendSmallMix(personId: string, eventId: string, roundId: string, clip: ClipIn, now = new Date()) {
  if (!(await canLeadPrayer(personId, eventId))) throw new GatheringError('Only the leaders of this prayer can post it.', 403, 'NOT_ALLOWED');
  const round = await loadRound(eventId, roundId);
  if (roundActive(round, now.getTime())) throw new GatheringError('The prayer is still going on.', 409, 'ACTIVE');
  if (!round.mixKey) throw new GatheringError('The joined prayer is not ready yet.', 409, 'NO_MIX');
  if (round.mixMime !== 'audio/wav') return;
  const event = await loadGathering(eventId);
  await verifyClip(clip, event.communityId, round.plannedMs + VOICE_SLACK_MS * 2);
  await prisma.prayerRound.update({ where: { id: roundId }, data: { mixSmallKey: clip.storageKey, mixSmallMime: clip.mimeType, mixSmallBytes: clip.byteSize } });
}

/** The storage key of one recording of this prayer card (topic, instruction, voice or joined recording), for a listening link. */
export async function prayerAudioKey(viewerId: string, eventId: string, what: 'topic' | 'instruction' | 'voice' | 'mix' | 'mixsmall', id: string): Promise<string> {
  let key: string | null = null;
  if (what === 'topic') {
    const t = await prisma.prayerTopic.findUnique({ where: { id }, select: { eventId: true, audioKey: true, private: true, personId: true } });
    if (t && t.eventId === eventId && (!t.private || t.personId === viewerId || (await canLeadPrayer(viewerId, eventId)))) key = t.audioKey;
  } else if (what === 'voice') {
    const v = await prisma.prayerVoice.findUnique({ where: { id }, select: { storageKey: true, round: { select: { eventId: true } } } });
    if (v && v.round.eventId === eventId) key = v.storageKey;
  } else {
    const r = await prisma.prayerRound.findUnique({ where: { id }, select: { eventId: true, instructionKey: true, mixKey: true, mixSmallKey: true } });
    if (r && r.eventId === eventId) key = what === 'mix' ? r.mixKey : what === 'mixsmall' ? r.mixSmallKey : r.instructionKey;
  }
  if (!key) throw new GatheringError('Recording not found.', 404);
  return key;
}

const personSelect = { id: true, name: true, photoStorageKey: true, photoUpdatedAt: true } as const;
const clipOf = (key: string | null, ms: number | null, bytes: number | null) => (key ? { durationMs: ms ?? 0, byteSize: bytes ?? 0 } : null);

/** The leaders, prayer topics and prayers of the gathering, the same for everybody in the room. */
export function prayerRows(eventId: string, shared: ReadOnce) {
  return shared('prayer', async () => {
    const [leaders, topics, rounds] = await Promise.all([
      prisma.gatheringLeader.findMany({ where: { eventId }, orderBy: [{ role: 'asc' }, { createdAt: 'asc' }], include: { person: { select: personSelect } } }),
      prisma.prayerTopic.findMany({ where: { eventId }, orderBy: { createdAt: 'asc' }, include: { person: { select: personSelect } } }),
      prisma.prayerRound.findMany({
        where: { eventId },
        orderBy: { startedAt: 'asc' },
        include: { startedBy: { select: { name: true } }, voices: { orderBy: { joinedAt: 'asc' }, include: { person: { select: personSelect } } } },
      }),
    ]);
    return { leaders, topics, rounds };
  });
}

/** The prayer part of the card: the day's leaders, the topics and the times of praying together. */
export async function prayerInfo(event: Event, viewerId: string, isAdmin: boolean, now = new Date(), shared: ReadOnce = readOnce(), own: ReadOnce = readOnce()) {
  const { leaders, topics, rounds } = await prayerRows(event.id, shared);
  const canLead = isAdmin || leaders.some((l) => l.personId === viewerId);
  const leaderList = leaders.map((l) => ({ personId: l.personId, name: l.person.name, photoUrl: profilePhotoPath(l.person), role: l.role }));
  const t = now.getTime();
  const roundTallies = await reactionTallies(event.id, viewerId, rounds.map((r) => r.id), shared, own);
  const visible = topics.filter((x) => !x.private || canLead || x.personId === viewerId);
  const visibleIds = new Set(visible.map((x) => x.id));
  const roundItems = rounds.map((r, index) => {
    const mine = r.voices.find((v) => v.personId === viewerId);
    const hidden = Boolean(r.topicId && !visibleIds.has(r.topicId));
    return {
      id: r.id,
      // Its place in the evening (1 = the first prayer, 2 = the second ...).
      number: index + 1,
      // A round for a private topic the viewer cannot see is shown without its topic.
      topicId: hidden ? null : r.topicId,
      title: r.title,
      privateTopic: hidden,
      startedBy: r.startedBy?.name ?? null,
      startedByMe: r.startedByPersonId === viewerId,
      startedAt: r.startedAt.toISOString(),
      endsAt: new Date(roundEnd(r)).toISOString(),
      plannedMs: r.plannedMs,
      active: roundActive(r, t),
      // Ended by a leader's Amen (not by the time running out): the members' screen says which.
      endedByAmen: Boolean(r.endedAt),
      instruction: clipOf(r.instructionKey, r.instructionMs, r.instructionBytes),
      joined: r.voices.length,
      // What was given to the prayed-together recording, and what this viewer gave.
      reactions: roundTallies.counts(r.id),
      myReactions: roundTallies.mine(r.id),
      faces: r.voices.slice(0, 6).map((v) => ({ personId: v.personId, name: v.person.name, photoUrl: profilePhotoPath(v.person) })),
      // Every voice that arrived, with when its person joined (the joined recording lines them up from there).
      voices: r.voices
        .filter((v) => v.storageKey)
        .map((v) => ({ id: v.id, personId: v.personId, name: v.person.name, durationMs: v.durationMs ?? 0, offsetMs: Math.max(0, v.joinedAt.getTime() - r.startedAt.getTime()) })),
      mix: r.mixKey ? { durationMs: r.mixMs ?? 0, byteSize: r.mixBytes ?? 0, voices: r.mixVoices ?? 0, small: r.mixSmallKey ? { byteSize: r.mixSmallBytes ?? 0, mime: r.mixSmallMime ?? 'audio/webm' } : null } : null,
      mine: { joined: Boolean(mine), sent: Boolean(mine?.storageKey) },
    };
  });
  return {
    leaders: leaderList,
    canLead,
    topics: visible.map((x) => ({
      id: x.id,
      personId: x.personId,
      name: x.person.name,
      photoUrl: profilePhotoPath(x.person),
      isOwn: x.personId === viewerId,
      text: x.text,
      audio: clipOf(x.audioKey, x.audioDurationMs, x.audioBytes),
      private: x.private,
      createdAt: x.createdAt.toISOString(),
    })),
    rounds: roundItems,
    activeRoundId: roundItems.find((r) => r.active)?.id ?? null,
  };
}
