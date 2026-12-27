import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../lib/prisma';
import { gatheringInfo } from '../lib/gatherings';
import { addComment, react } from '../lib/gatheringRoom';
import { forgetSharedReads, readOnce, sharedReads } from '../lib/roomShare';

// A full Meditation and Prayer Room: what is the same for everybody is read once a second for all the phones; what belongs to one
// person, and what only some may see, stays theirs.
const asked: (string | undefined)[] = [];
prisma.$use((params, next) => {
  asked.push(params.model);
  return next(params);
});
let n = 0;
const person = (name: string) => prisma.person.create({ data: { name, whatsappNumber: `+2376570${String(++n).padStart(5, '0')}` } });

async function room() {
  const community = await prisma.community.create({ data: { name: 'Room' } });
  const start = new Date(Date.now() - 20 * 60_000);
  const event = await prisma.assemblyEvent.create({
    data: { communityId: community.id, title: 'Meditation', startsAt: start, endsAt: new Date(start.getTime() + 3_600_000), gatheringKind: 'MEDITATION', roomStep: 'SHARING', roomStepAt: start, contributionsOpenedAt: start, topicsOpenedAt: start },
  });
  const [leader, ada, ben] = [await person('Lead'), await person('Ada'), await person('Ben')];
  await prisma.gatheringLeader.create({ data: { eventId: event.id, personId: leader.id, role: 'LEAD' } });
  const clip = (enKey: string) => ({ enKey: `${enKey}-${event.id}`, enMime: 'audio/webm', enBytes: 1000, enDurationMs: 600_000 });
  const heard = await prisma.gatheringSharing.create({ data: { eventId: event.id, personId: ada.id, position: 1, ...clip('a') } });
  const muted = await prisma.gatheringSharing.create({ data: { eventId: event.id, personId: ada.id, position: 2, mutedAt: new Date(), ...clip('b') } });
  return { event, leader, ada, ben, heard, muted };
}
const look = (eventId: string, viewerId: string) => gatheringInfo(eventId, viewerId, 'en', new Date(), { shared: true });

beforeEach(() => void (process.env.ROOM_SHARE = 'on'));
afterEach(() => void (process.env.ROOM_SHARE = 'off'));

describe('the room shared by many phones', () => {
  it('a second phone costs only what is its own, and each sees exactly what it would see alone', async () => {
    const { event, leader, ada, ben, heard, muted } = await room();
    await react(ben.id, event.id, 'LOVE', { type: 'SHARING', id: heard.id });
    const [l, a, b] = await Promise.all([leader, ada, ben].map((p) => look(event.id, p.id)));
    const ids = (i: typeof l) => i.room.queue.items.map((x) => x.id);
    // The muted voice: the leader and its author only.
    expect(ids(l)).toEqual([heard.id, muted.id]);
    expect(ids(a)).toEqual([heard.id, muted.id]);
    expect(ids(b)).toEqual([heard.id]);
    expect([l.canLead, a.canLead, b.canLead]).toEqual([true, false, false]);
    expect([a, b].map((i) => i.mine.tookPart)).toEqual([true, false]);
    expect([a, b].map((i) => i.room.queue.items[0].myReactions)).toEqual([[], ['LOVE']]);
    expect(b.room.me.reacted).toBe(true);
    // The same as read alone, with nothing shared.
    forgetSharedReads(event.id);
    const alone = await gatheringInfo(event.id, ben.id, 'en');
    expect({ ...alone, room: { ...alone.room, serverNow: '' } }).toEqual({ ...b, room: { ...b.room, serverNow: '' } });

    await look(event.id, leader.id);
    asked.length = 0;
    await Promise.all([look(event.id, ada.id), look(event.id, ben.id)]);
    expect(asked).not.toContain('GatheringComment');
    expect(asked).not.toContain('GatheringSharing');
    expect(asked.length).toBeLessThan(10);
  });

  it('a change is seen as soon as the sharing is forgotten (every change in the room does that)', async () => {
    const { event, ada, ben } = await room();
    expect((await look(event.id, ben.id)).room.comments).toEqual([]);
    await addComment(ada.id, event.id, 'Amen');
    forgetSharedReads(event.id);
    expect((await look(event.id, ben.id)).room.comments.map((c) => c.body)).toEqual(['Amen']);
  });

  it('is renewed each second, never keeps a failure, and can be switched off', async () => {
    const t = Date.now();
    expect(sharedReads('e', t)).toBe(sharedReads('e', t + 900));
    expect(sharedReads('e', t)).not.toBe(sharedReads('e', t + 1100));
    process.env.ROOM_SHARE = 'off';
    expect(sharedReads('f', t)).not.toBe(sharedReads('f', t));
    const once = readOnce();
    await expect(once('x', async () => Promise.reject(new Error('down')))).rejects.toThrow('down');
    expect(await once('x', async () => 5)).toBe(5);
  });
});
