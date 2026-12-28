import { prisma } from './prisma';
import { GatheringError, loadGathering, START_OPENS_BEFORE_MS } from './gatherings';
import { LiveError, endEvent, liveAllowedIn, startEvent } from './liveEvents';
import { isCentralAdminPerson } from './centralAdmin';
import { parseYoutubeVideoId } from './updates';
import { getHeadquartersCommunityId } from './tree';
import type { ReadOnce } from './roomShare';
import { keepYoutube, recordingReady } from './liveRecording';

// The live inside the Meditation and Prayer Room (the founder, 27 December 2026): the National Coordinator turns the live on to teach,
// off while people record what they understood, on again to hear them or to pray, as often as wanted in one evening.
//   - "In our app": each "on" is a live event of its own (liveEvents.ts), held in this room: people can raise a hand and speak.
//   - "By YouTube": the live video shows at the top of the room: only the teacher speaks.
// One of the two at a time. While a live is on, the line of recorded voices waits (gatheringRoom.ts).

type Room = { id: string; communityId: string; closedAt: Date | null; cancelledAt?: Date | null; liveVideoId: string | null; liveVideoOn: boolean };

export interface RoomLiveNow { app: { id: string; provider: string; /** Everyone is told: "This live is recorded". */ recorded: boolean } | null; youtube: string | null; /** When the live that is on was turned on. */ since?: string }

/**
 * Where the live may be turned on in a room: like the live events, a test group only, until ROOM_LIVE=headquarters (the Headquarters too),
 * ROOM_LIVE=all (every group, rooms only) or LIVE_GROUPS=all.
 */
export async function roomLiveAllowedIn(communityId: string, setting = process.env.ROOM_LIVE): Promise<boolean> {
  const where = String(setting ?? '').trim().toLowerCase();
  if (where === 'all') return true;
  if (where === 'headquarters' && (await getHeadquartersCommunityId()) === communityId) return true;
  return liveAllowedIn((await prisma.community.findUnique({ where: { id: communityId }, select: { name: true } }))?.name ?? '');
}

export async function roomLiveNow(room: Room): Promise<RoomLiveNow> {
  if (room.closedAt) return { app: null, youtube: null };
  const app = await prisma.liveEvent.findFirst({ where: { gatheringId: room.id, status: 'LIVE' }, orderBy: { startedAt: 'desc' }, select: { id: true, provider: true, startedAt: true } });
  return { app: app && { id: app.id, provider: app.provider, recorded: await recordingReady() }, youtube: !app && room.liveVideoOn ? room.liveVideoId : null, ...(app ? { since: app.startedAt.toISOString() } : {}) };
}

/** What the room shows, and (for the National Coordinator) whether the switch is there, with the last YouTube live to turn on again. */
export async function roomLiveView(room: Room, live: RoomLiveNow, viewerId: string, canLead: boolean, shared: ReadOnce) {
  const canSwitch =
    canLead && !room.closedAt && (await isCentralAdminPerson(viewerId)) && (await shared('live-allowed', () => roomLiveAllowedIn(room.communityId)));
  return { ...live, canSwitch, lastYoutube: canSwitch ? room.liveVideoId : null };
}

async function mayTurn(personId: string, eventId: string) {
  const event = await loadGathering(eventId);
  if (!(await isCentralAdminPerson(personId))) throw new GatheringError('Only the National Coordinator can turn the live on or off.', 403, 'NOT_ALLOWED');
  return event;
}

export async function turnRoomLiveOn(personId: string, eventId: string, input: { by: 'app'; provider?: string } | { by: 'youtube'; link?: string }, now = new Date()): Promise<void> {
  const event = await mayTurn(personId, eventId);
  if (event.cancelledAt) throw new GatheringError('This gathering was cancelled.', 409, 'CANCELLED');
  if (event.closedAt) throw new GatheringError('The room is closed.', 409, 'CLOSED');
  if (now.getTime() < event.startsAt.getTime() - START_OPENS_BEFORE_MS) throw new GatheringError('Not open yet.', 409, 'NOT_YET');
  if (!(await roomLiveAllowedIn(event.communityId))) throw new GatheringError('The live in the room is being tried out in the test group only for now.', 403, 'TEST_GROUP_ONLY');
  if (input.by === 'youtube') {
    const videoId = input.link?.trim() ? parseYoutubeVideoId(input.link) : event.liveVideoId;
    if (!videoId) throw new GatheringError('This is not a YouTube link. Copy the link of your live on YouTube and paste it here.', 400, 'BAD_LINK');
    await endRoomLive(eventId);
    await prisma.assemblyEvent.update({ where: { id: eventId }, data: { liveVideoId: videoId, liveVideoOn: true } });
    await keepYoutube(eventId, videoId);
  } else {
    const on = await prisma.liveEvent.findFirst({ where: { gatheringId: eventId, status: 'LIVE' }, select: { id: true } });
    if (!on) {
      try {
        // Nobody is told by phone: the live goes on and off many times in an evening, and the room shows it by itself.
        await startEvent({ hostPersonId: personId, communityId: event.communityId, title: event.title, provider: input.provider, notify: false, gatheringId: eventId });
      } catch (err) {
        if (err instanceof LiveError) throw new GatheringError(err.message, err.status, err.code);
        throw err;
      }
    }
    await prisma.assemblyEvent.update({ where: { id: eventId }, data: { liveVideoOn: false } });
  }
  // Whatever recorded voice was playing for everyone stops; it plays again when the live is off.
  await prisma.gatheringPlayhead.deleteMany({ where: { eventId } });
}

export async function turnRoomLiveOff(personId: string, eventId: string): Promise<void> {
  await mayTurn(personId, eventId);
  await endRoomLive(eventId);
}

/** The live of a room ends (turned off, changed for the other way, or the room was closed). */
export async function endRoomLive(eventId: string): Promise<void> {
  const on = await prisma.liveEvent.findMany({ where: { gatheringId: eventId, status: 'LIVE' }, select: { id: true } });
  for (const e of on) await endEvent(e.id, null);
  await prisma.assemblyEvent.updateMany({ where: { id: eventId, liveVideoOn: true }, data: { liveVideoOn: false } });
}
