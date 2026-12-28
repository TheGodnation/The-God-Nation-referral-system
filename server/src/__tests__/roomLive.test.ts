import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { prisma } from '../lib/prisma';
import { setLiveDriverForTests, type LiveDriver } from '../lib/liveKit';
import { canStartIn, currentEventOf, setOpenMics, raiseHand } from '../lib/liveEvents';
import { roomLiveAllowedIn, turnRoomLiveOff, turnRoomLiveOn } from '../lib/roomLive';
import { closeWithoutWord } from '../lib/gatheringRoom';
import { playNow } from '../lib/gatheringQueue';
import { gatheringInfo, saveSharing } from '../lib/gatherings';
import { generateStorageKey } from '../lib/attachmentPolicy';
import * as push from '../lib/push';

vi.mock('../lib/storage', async () => {
  const actual = await vi.importActual<typeof import('../lib/storage')>('../lib/storage');
  return { ...actual, isStorageConfigured: () => true, headObject: vi.fn(async () => ({ contentLength: 1000, contentType: 'audio/webm' })) };
});

// The live inside the Meditation and Prayer Room: on to teach, off while people record, on again to hear them or to pray.
let n = 0;
const MIN = 60_000;
const closed: string[] = [];
const driver: LiveDriver = {
  configured: () => true,
  async setCanSpeak() {},
  async listParticipants() { return []; },
  async closeRoom(room) { closed.push(room); },
  async pass(_room, identity) { return { url: 'wss://example.livekit.cloud', token: identity }; },
};
async function person(name: string, groupId?: string, admin = false) {
  n += 1;
  const p = await prisma.person.create({ data: { name: `${name} ${n}`, whatsappNumber: `+2377411${String(n).padStart(5, '0')}`, profileCompletedAt: new Date() } });
  if (admin) await prisma.user.create({ data: { name: 'Central Admin', email: `rl-admin-${n}-${Date.now()}@test.local`, passwordHash: 'x', role: 'ADMIN', personId: p.id } });
  if (groupId) await prisma.communityMembership.create({ data: { personId: p.id, communityId: groupId } });
  return p;
}
async function room(groupName: string, over: Record<string, unknown> = {}) {
  const group = await prisma.community.create({ data: { name: `${groupName} ${Date.now()}${n++}`, autoPlacementEligible: false } });
  const event = await prisma.assemblyEvent.create({
    data: { communityId: group.id, title: 'Group Bible meditation', startsAt: new Date(Date.now() - 10 * MIN), endsAt: new Date(Date.now() + 50 * MIN), gatheringKind: 'MEDITATION', roomStep: 'SHARING', contributionsOpenedAt: new Date(), ...over },
  });
  return { group, event };
}
const liveOf = async (eventId: string, personId: string) => (await gatheringInfo(eventId, personId, 'en')).room.live;

let host: { id: string };
beforeEach(async () => {
  closed.length = 0;
  setLiveDriverForTests(driver);
  host = await person('Host', undefined, true);
});
afterEach(() => {
  setLiveDriverForTests(null);
  vi.restoreAllMocks();
});

describe('The live inside the prayer room', () => {
  it('is turned on and off as often as wanted: everyone in the room sees it, nobody is told by phone, and the chat keeps only the room card', async () => {
    const told = vi.spyOn(push, 'pushToPersons');
    const { group, event } = await room('Live Test Group');
    const member = await person('Member', group.id);
    expect(await liveOf(event.id, member.id)).toEqual({ app: null, youtube: null, canSwitch: false, lastYoutube: null });
    expect((await liveOf(event.id, host.id)).canSwitch).toBe(true);

    await turnRoomLiveOn(host.id, event.id, { by: 'app' });
    const first = (await liveOf(event.id, member.id)).app!;
    expect(first.provider).toBe('livekit');
    // Tapped twice: still the same live.
    await turnRoomLiveOn(host.id, event.id, { by: 'app' });
    expect((await liveOf(event.id, member.id)).app!.id).toBe(first.id);
    expect(await currentEventOf(group.id, member.id)).toBeNull();
    // Its members speak as in any live event: muted, they ask for a turn.
    await setOpenMics(first.id, host.id, false);
    expect((await raiseHand(first.id, member.id)).status).toBe('WAITING');

    await turnRoomLiveOff(host.id, event.id);
    expect((await liveOf(event.id, member.id)).app).toBeNull();
    expect(closed).toHaveLength(1);

    await turnRoomLiveOn(host.id, event.id, { by: 'app' });
    expect((await liveOf(event.id, member.id)).app!.id).not.toBe(first.id);
    expect(told).not.toHaveBeenCalled();
  });

  it('YouTube: the video shows for everyone, changing to our app turns it off, and it can be turned on again without the link', async () => {
    const { group, event } = await room('Live Test Group');
    const member = await person('Member', group.id);
    await expect(turnRoomLiveOn(host.id, event.id, { by: 'youtube' })).rejects.toMatchObject({ code: 'BAD_LINK' });
    await expect(turnRoomLiveOn(host.id, event.id, { by: 'youtube', link: 'https://example.com/live/dQw4w9WgXcQ' })).rejects.toMatchObject({ code: 'BAD_LINK' });
    await turnRoomLiveOn(host.id, event.id, { by: 'youtube', link: 'https://youtube.com/live/dQw4w9WgXcQ?si=abc' });
    expect(await liveOf(event.id, member.id)).toEqual({ app: null, youtube: 'dQw4w9WgXcQ', canSwitch: false, lastYoutube: null });

    await turnRoomLiveOn(host.id, event.id, { by: 'app' });
    const both = await liveOf(event.id, host.id);
    expect(both.app).not.toBeNull();
    expect(both.youtube).toBeNull();
    expect(both.lastYoutube).toBe('dQw4w9WgXcQ');

    await turnRoomLiveOn(host.id, event.id, { by: 'youtube' });
    expect(await liveOf(event.id, member.id)).toMatchObject({ app: null, youtube: 'dQw4w9WgXcQ' });
    expect(await prisma.liveEvent.count({ where: { gatheringId: event.id, status: 'LIVE' } })).toBe(0);
    await turnRoomLiveOff(host.id, event.id);
    expect((await liveOf(event.id, member.id)).youtube).toBeNull();
  });

  it('the recorded voices wait while the live is on, and play again when it is off', async () => {
    const { group, event } = await room('Live Test Group');
    const member = await person('Member', group.id);
    await prisma.gatheringSharing.create({ data: { eventId: event.id, personId: member.id, position: 1, enKey: `rl/${event.id}`, enMime: 'audio/webm', enBytes: 1000, enDurationMs: 90_000 } });
    const heads = () => prisma.gatheringPlayhead.count({ where: { eventId: event.id } });
    await liveOf(event.id, member.id);
    expect(await heads()).toBe(1);
    await turnRoomLiveOn(host.id, event.id, { by: 'app' });
    await liveOf(event.id, member.id);
    expect(await heads()).toBe(0);
    await turnRoomLiveOff(host.id, event.id);
    await liveOf(event.id, member.id);
    expect(await heads()).toBe(1);
  });

  it('closing the room ends the live; a closed room cannot go live', async () => {
    const { event } = await room('Live Test Group');
    await turnRoomLiveOn(host.id, event.id, { by: 'app' });
    await closeWithoutWord(host.id, event.id);
    expect(await prisma.liveEvent.count({ where: { gatheringId: event.id, status: 'LIVE' } })).toBe(0);
    expect(await liveOf(event.id, host.id)).toMatchObject({ app: null, youtube: null, canSwitch: false });
    await expect(turnRoomLiveOn(host.id, event.id, { by: 'app' })).rejects.toMatchObject({ code: 'CLOSED' });
  });

  it('only the National Coordinator turns it on or off, and only in a test group until it is opened', async () => {
    const { group, event } = await room('Live Test Group');
    const leader = await person('Leader', group.id);
    await prisma.gatheringLeader.create({ data: { eventId: event.id, personId: leader.id } });
    expect((await liveOf(event.id, leader.id)).canSwitch).toBe(false);
    await expect(turnRoomLiveOn(leader.id, event.id, { by: 'app' })).rejects.toMatchObject({ status: 403 });
    await turnRoomLiveOn(host.id, event.id, { by: 'app' });
    await expect(turnRoomLiveOff(leader.id, event.id)).rejects.toMatchObject({ status: 403 });

    const other = await room('Headquarters');
    expect((await liveOf(other.event.id, host.id)).canSwitch).toBe(false);
    await expect(turnRoomLiveOn(host.id, other.event.id, { by: 'youtube', link: 'https://youtu.be/dQw4w9WgXcQ' })).rejects.toMatchObject({ code: 'TEST_GROUP_ONLY' });
    process.env.ROOM_LIVE = 'all';
    try {
      expect(await roomLiveAllowedIn(other.group.id)).toBe(true);
      await turnRoomLiveOn(host.id, other.event.id, { by: 'app' });
      expect((await liveOf(other.event.id, host.id)).app).not.toBeNull();
      // The live events outside the rooms stay in the test group.
      expect(await canStartIn(other.group.id, host.id)).toBe(false);
    } finally {
      delete process.env.ROOM_LIVE;
    }
  });

  it('can be opened in the Headquarters alone: the other groups stay closed', async () => {
    const hq = await room('Mother Assembly');
    const other = await room('Another Assembly');
    await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', headquartersCommunityId: hq.group.id }, update: { headquartersCommunityId: hq.group.id } });
    process.env.ROOM_LIVE = 'headquarters';
    try {
      expect((await liveOf(hq.event.id, host.id)).canSwitch).toBe(true);
      await turnRoomLiveOn(host.id, hq.event.id, { by: 'app' });
      expect((await liveOf(hq.event.id, host.id)).app).not.toBeNull();
      expect((await liveOf(other.event.id, host.id)).canSwitch).toBe(false);
      await expect(turnRoomLiveOn(host.id, other.event.id, { by: 'app' })).rejects.toMatchObject({ code: 'TEST_GROUP_ONLY' });
      // Only the National Coordinator has the switch, there too.
      const member = await person('Member', hq.group.id);
      expect((await liveOf(hq.event.id, member.id)).canSwitch).toBe(false);
    } finally {
      delete process.env.ROOM_LIVE;
      await prisma.settings.update({ where: { id: 'singleton' }, data: { headquartersCommunityId: null } });
    }
  });

  it('while the live is on, somebody with a weak network may record, even before the sharing is opened; the host can play it to everyone', async () => {
    const { group, event } = await room('Live Test Group', { roomStep: 'WELCOME', contributionsOpenedAt: null });
    const member = await person('Member', group.id);
    const clip = () => ({ storageKey: generateStorageKey(group.id), mimeType: 'audio/webm', byteSize: 1000, durationMs: 60_000 });
    await expect(saveSharing(member.id, event.id, { en: clip() })).rejects.toMatchObject({ code: 'NOT_OPEN' });
    await turnRoomLiveOn(host.id, event.id, { by: 'app' });
    const id = await saveSharing(member.id, event.id, { en: clip() });
    const info = (await gatheringInfo(event.id, host.id, 'en')).room;
    expect(info.queue.items.map((i) => i.id)).toContain(id);
    expect(info.live.since).toBeTruthy();
    // Nothing plays by itself during the live; the host plays it, and everyone's room has it as the voice playing now.
    expect(info.queue.heads.en).toBeNull();
    await playNow(event.id, 'SHARING', id);
    expect((await gatheringInfo(event.id, member.id, 'en')).room.queue.heads.en?.id).toBe(id);
  });
});
