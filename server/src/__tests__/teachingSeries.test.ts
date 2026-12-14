import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Readable } from 'stream';
import { prisma } from '../lib/prisma';
import { addPart, appendPartClip, createSeries, deletePartClip, deleteSeries, finishSeries, getSeries, releaseDueSeries, removePart, scheduleSeries, sendNextNow, setPartClip, setPartWait, updateSeries } from '../lib/teachingSeries';

// A teaching in parts: English and French recordings made ahead, released one part after another (automatic, or when the author taps
// "Send next part"), in the home group, chosen groups or all groups. Storage and the writer/translator are faked. Names are made up.
const stored = new Map<string, Buffer>();
const copies: { sourceKey: string; destKey: string }[] = [];
vi.mock('../lib/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/storage')>()),
  isStorageConfigured: () => true,
  createDownloadUrl: async ({ storageKey }: { storageKey: string }) => ({ url: `https://download.example/${storageKey}`, expiresAt: new Date() }),
  headObject: async ({ storageKey }: { storageKey: string }) => (stored.has(storageKey) ? { contentLength: stored.get(storageKey)!.length, contentType: 'audio/webm' } : null),
  getObjectStream: async ({ storageKey }: { storageKey: string }) => (stored.has(storageKey) ? { body: Readable.from([stored.get(storageKey)!]), contentLength: stored.get(storageKey)!.length } : null),
  deleteObject: async ({ storageKey }: { storageKey: string }) => void stored.delete(storageKey),
  copyObject: async (p: { sourceKey: string; destKey: string }) => {
    copies.push(p);
    stored.set(p.destKey, stored.get(p.sourceKey) ?? Buffer.alloc(1));
  },
}));
vi.mock('../lib/audioJoin', () => ({
  joinAudio: async (a: string, b: string, dest: string) => {
    const body = Buffer.concat([stored.get(a) ?? Buffer.alloc(0), stored.get(b) ?? Buffer.alloc(0)]);
    stored.set(dest, body);
    return { mimeType: 'audio/mp4', byteSize: body.length };
  },
}));
vi.mock('../lib/translation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/translation')>()),
  isTranslationConfigured: () => false,
  transcribeAndStoreMessageAudio: async () => undefined,
  translateAndStoreMessage: async () => undefined,
}));

let n = 0;
const T0 = new Date('2026-12-14T19:00:00Z');
const min = (m: number) => new Date(T0.getTime() + m * 60000);

async function setUp() {
  n += 1;
  const person = await prisma.person.create({ data: { name: `Teacher ${n}`, whatsappNumber: `+2377900${String(n).padStart(5, '0')}`, profileCompletedAt: new Date() } });
  await prisma.user.create({ data: { name: 'Central', email: `series-admin-${n}-${Date.now()}@test.local`, passwordHash: 'x', role: 'ADMIN', personId: person.id } });
  const home = await prisma.community.create({ data: { name: `Home ${n}` } });
  const other = await prisma.community.create({ data: { name: `Other ${n}` } });
  return { person, home, other };
}
async function clip(groupId: string, language: 'en' | 'fr') {
  const storageKey = `communities/${groupId}/attachments/${crypto.randomUUID()}`;
  stored.set(storageKey, Buffer.alloc(3000, language === 'en' ? 7 : 9));
  return { language, storageKey, mimeType: 'audio/webm', byteSize: 3000 };
}
const pair = async (g: string) => [await clip(g, 'en'), await clip(g, 'fr')];
const messagesIn = (communityId: string) =>
  prisma.message.findMany({ where: { conversation: { communityId }, teachingSeriesId: { not: null } }, orderBy: { createdAt: 'asc' }, include: { attachments: true } });

beforeEach(async () => {
  stored.clear();
  copies.length = 0;
  await prisma.teachingSeries.deleteMany();
});

describe('a teaching in parts', () => {
  it('is for those who may teach, the topic is optional, and asks for at least one group when not "all groups"', async () => {
    const { person, home } = await setUp();
    const stranger = await prisma.person.create({ data: { name: 'Stranger', whatsappNumber: `+2377901${String(n).padStart(5, '0')}`, profileCompletedAt: new Date() } });
    await expect(createSeries(stranger.id, { title: 'X' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(createSeries(person.id, { title: 'x'.repeat(121) })).rejects.toMatchObject({ code: 'BAD_TITLE' });
    await expect(createSeries(person.id, { title: 'T', gapMinutes: 0 })).rejects.toMatchObject({ code: 'BAD_GAP' });
    await expect(createSeries(person.id, { title: 'T', allGroups: false, communityIds: [] })).rejects.toMatchObject({ code: 'NO_GROUP' });
    const s = await createSeries(person.id, { title: 'The foundation', allGroups: false, communityIds: [home.id] });
    expect(s).toMatchObject({ title: 'The foundation', mode: 'AUTOMATIC', gapMinutes: 5, status: 'DRAFT', parts: [] });
    // No topic is needed.
    const bare = await createSeries(person.id, { allGroups: false, communityIds: [home.id] });
    expect(bare.title).toBe('');
  });

  it('numbers the parts, keeps them in order, and renumbers when one is removed', async () => {
    const { person, home } = await setUp();
    const s = await createSeries(person.id, { title: 'Series', allGroups: false, communityIds: [home.id] });
    const home1 = s.homeCommunityId;
    let v = await addPart(person.id, s.id, await pair(home1));
    v = await addPart(person.id, s.id, [await clip(home1, 'en')]);
    v = await addPart(person.id, s.id, await pair(home1));
    expect(v.parts.map((p) => [p.partNumber, p.complete])).toEqual([[1, true], [2, false], [3, true]]);
    await expect(addPart(person.id, s.id, [{ ...(await clip(home1, 'en')), storageKey: `communities/${crypto.randomUUID()}/attachments/${crypto.randomUUID()}` }])).rejects.toMatchObject({ code: 'BAD_KEY' });
    v = await removePart(person.id, s.id, v.parts[1].id);
    expect(v.parts.map((p) => p.partNumber)).toEqual([1, 2]);
  });

  it('automatic: starts at the time, then one part every gap, in the right order, in every chosen group (the recordings copied there)', async () => {
    const { person, home, other } = await setUp();
    const s = await createSeries(person.id, { title: 'The foundation', mode: 'AUTOMATIC', gapMinutes: 5, startsAt: min(10), allGroups: false, communityIds: [home.id, other.id] });
    // The recordings are made for the home place (the headquarters, else the first chosen group).
    const h = s.homeCommunityId;
    for (let i = 0; i < 3; i++) await addPart(person.id, s.id, await pair(h));
    await expect(scheduleSeries(person.id, s.id, min(20))).rejects.toMatchObject({ code: 'PAST' });
    await scheduleSeries(person.id, s.id, T0);
    // Nothing before the time.
    expect(await releaseDueSeries(min(9))).toBe(0);
    expect(await releaseDueSeries(min(10))).toBe(1);
    expect(await releaseDueSeries(min(12))).toBe(0);
    expect(await releaseDueSeries(min(15))).toBe(1);
    expect(await releaseDueSeries(min(20))).toBe(1);
    expect(await releaseDueSeries(min(25))).toBe(0);
    for (const g of [home.id, other.id]) {
      const msgs = await messagesIn(g);
      expect(msgs.map((m) => m.teachingPartNumber)).toEqual([1, 2, 3]);
      expect(msgs[0]).toMatchObject({ teachingSeriesId: s.id, teachingSeriesTitle: 'The foundation' });
      expect(msgs[0].attachments.map((a) => a.language).sort()).toEqual(['en', 'fr']);
    }
    // The other group got its own copies of the recordings.
    expect(copies.length).toBeGreaterThan(0);
    expect(copies.every((c) => c.destKey.startsWith(`communities/${other.id}/attachments/`) || c.destKey.startsWith(`communities/${home.id}/attachments/`))).toBe(true);
    const done = await getSeries(person.id, s.id);
    expect(done).toMatchObject({ status: 'DONE', releasedCount: 3 });
    expect(done.parts.every((p) => p.released)).toBe(true);
  });

  it('automatic sends a part with one language, unless the author asked to wait for both; then it waits and sends when both are there', async () => {
    const { person, home } = await setUp();
    const s = await createSeries(person.id, { title: 'Wait', startsAt: min(5), allGroups: false, communityIds: [home.id] });
    const h = s.homeCommunityId;
    let v = await addPart(person.id, s.id, [await clip(h, 'en')]);
    expect(v.parts[0]).toMatchObject({ ready: true, complete: false, waitForBoth: false });
    v = await setPartWait(person.id, s.id, v.parts[0].id, true);
    expect(v.parts[0].waitForBoth).toBe(true);
    await scheduleSeries(person.id, s.id, T0);
    expect(await releaseDueSeries(min(6))).toBe(0);
    await setPartClip(person.id, s.id, v.parts[0].id, await clip(h, 'fr'));
    expect(await releaseDueSeries(min(7))).toBe(1);
  });

  it('a part with one language goes out by itself when nothing says to wait, and the group gets only that recording', async () => {
    const { person, home } = await setUp();
    const s = await createSeries(person.id, { title: 'One tongue', startsAt: min(5), allGroups: false, communityIds: [home.id] });
    await addPart(person.id, s.id, [await clip(s.homeCommunityId, 'fr')]);
    await scheduleSeries(person.id, s.id, T0);
    expect(await releaseDueSeries(min(6))).toBe(1);
    const msgs = await messagesIn(home.id);
    expect(msgs[0].attachments.map((a) => a.language)).toEqual(['fr']);
    // No written words: no transcript, no translation.
    expect(msgs[0]).toMatchObject({ body: null, transcribedBody: null, translatedBody: null });
  });

  it('a part can be made empty first, recorded one language at a time over days, changed and emptied again until it goes out', async () => {
    const { person, home } = await setUp();
    const s = await createSeries(person.id, { title: '', mode: 'MANUAL', allGroups: false, communityIds: [home.id] });
    const h = s.homeCommunityId;
    let v = await addPart(person.id, s.id, []);
    expect(v.parts[0]).toMatchObject({ partNumber: 1, ready: false, languages: [] });
    await expect(scheduleSeries(person.id, s.id, T0)).rejects.toMatchObject({ code: 'NO_PARTS' });
    const partId = v.parts[0].id;
    v = await setPartClip(person.id, s.id, partId, await clip(h, 'en'));
    expect(v.parts[0]).toMatchObject({ ready: true, complete: false, languages: ['en'] });
    // Days later: the French beside it.
    v = await setPartClip(person.id, s.id, partId, await clip(h, 'fr'));
    expect(v.parts[0]).toMatchObject({ ready: true, complete: true });
    // Delete one language: the other stays; the part stays.
    v = await deletePartClip(person.id, s.id, partId, 'en');
    expect(v.parts[0].languages).toEqual(['fr']);
    await expect(deletePartClip(person.id, s.id, partId, 'en')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    v = await deletePartClip(person.id, s.id, partId, 'fr');
    expect(v.parts[0]).toMatchObject({ ready: false, languages: [] });
    // Nothing recorded: "Send next part" will not send it.
    await setPartClip(person.id, s.id, partId, await clip(h, 'en'));
    await scheduleSeries(person.id, s.id, T0);
    v = await sendNextNow(person.id, s.id, min(1));
    expect(v.releasedCount).toBe(1);
    await expect(deletePartClip(person.id, s.id, partId, 'en')).rejects.toMatchObject({ code: 'POSTED' });
    await expect(setPartWait(person.id, s.id, partId, true)).rejects.toMatchObject({ code: 'POSTED' });
  });

  it('a manual teaching can be sent straight away, with no scheduling step', async () => {
    const { person, home } = await setUp();
    const s = await createSeries(person.id, { title: '', mode: 'MANUAL', allGroups: false, communityIds: [home.id] });
    await addPart(person.id, s.id, await pair(s.homeCommunityId));
    await addPart(person.id, s.id, await pair(s.homeCommunityId));
    let v = await sendNextNow(person.id, s.id, min(1));
    expect(v).toMatchObject({ status: 'RUNNING', releasedCount: 1 });
    v = await sendNextNow(person.id, s.id, min(2));
    expect(v).toMatchObject({ status: 'DONE', releasedCount: 2 });
    expect((await messagesIn(home.id)).map((m) => m.teachingPartNumber)).toEqual([1, 2]);
    // A part added later reopens it, and goes out as Part 3.
    v = await addPart(person.id, s.id, await pair(s.homeCommunityId));
    expect(v.status).toBe('RUNNING');
    v = await sendNextNow(person.id, s.id, min(3));
    expect((await messagesIn(home.id)).map((m) => m.teachingPartNumber)).toEqual([1, 2, 3]);
  });

  it('"Add more at the end" joins the new recording after the old one, in the same language; with nothing yet it simply becomes the recording', async () => {
    const { person, home } = await setUp();
    const s = await createSeries(person.id, { title: 'More', mode: 'MANUAL', allGroups: false, communityIds: [home.id] });
    const h = s.homeCommunityId;
    let v = await addPart(person.id, s.id, []);
    const partId = v.parts[0].id;
    v = await appendPartClip(person.id, s.id, partId, await clip(h, 'en'));
    expect(v.parts[0].languages).toEqual(['en']);
    const first = await prisma.scheduledTeachingClip.findFirstOrThrow({ where: { teachingId: partId } });
    const second = await clip(h, 'en');
    v = await appendPartClip(person.id, s.id, partId, second);
    const after = await prisma.scheduledTeachingClip.findMany({ where: { teachingId: partId } });
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ language: 'en', byteSize: 6000, mimeType: 'audio/mp4' });
    // The old recording and the extra piece are gone from storage; only the joined one is kept.
    expect(stored.has(first.storageKey)).toBe(false);
    expect(stored.has(second.storageKey)).toBe(false);
    expect(stored.has(after[0].storageKey)).toBe(true);
  });

  it('manual: nothing goes out by itself; "Send next part" sends one at a time, and the last part ends it', async () => {
    const { person, home } = await setUp();
    const s = await createSeries(person.id, { title: 'Manual', mode: 'MANUAL', allGroups: false, communityIds: [home.id] });
    const h = s.homeCommunityId;
    await addPart(person.id, s.id, await pair(h));
    await addPart(person.id, s.id, [await clip(h, 'fr')]);
    // An automatic teaching must be scheduled first (a manual one starts with the first send, see below).
    const auto = await createSeries(person.id, { title: 'Auto', allGroups: false, communityIds: [home.id] });
    await addPart(person.id, auto.id, [await clip(auto.homeCommunityId, 'en')]);
    await expect(sendNextNow(person.id, auto.id, min(1))).rejects.toMatchObject({ code: 'DRAFT' });
    await scheduleSeries(person.id, s.id, T0);
    expect(await releaseDueSeries(min(60))).toBe(0);
    let v = await sendNextNow(person.id, s.id, min(61));
    expect(v).toMatchObject({ status: 'RUNNING', releasedCount: 1 });
    v = await sendNextNow(person.id, s.id, min(62));
    expect(v).toMatchObject({ status: 'DONE', releasedCount: 2 });
    await expect(sendNextNow(person.id, s.id, min(63))).rejects.toMatchObject({ code: 'DONE' });
    // A finished teaching opens again when a part is added.
    v = await addPart(person.id, s.id, await pair(h));
    expect(v.status).toBe('RUNNING');
    v = await sendNextNow(person.id, s.id, min(64));
    expect(v.releasedCount).toBe(3);
  });

  it('can be switched from manual to automatic while running, finished by hand, and removed only before it starts', async () => {
    const { person, home } = await setUp();
    const s = await createSeries(person.id, { title: 'Switch', mode: 'MANUAL', allGroups: false, communityIds: [home.id] });
    const h = s.homeCommunityId;
    for (let i = 0; i < 3; i++) await addPart(person.id, s.id, await pair(h));
    await scheduleSeries(person.id, s.id, T0);
    await sendNextNow(person.id, s.id, min(1));
    await expect(deleteSeries(person.id, s.id)).rejects.toMatchObject({ code: 'STARTED' });
    await updateSeries(person.id, s.id, { mode: 'AUTOMATIC', gapMinutes: 5 });
    expect(await releaseDueSeries(min(3))).toBe(0);
    expect(await releaseDueSeries(min(7))).toBe(1);
    const v = await finishSeries(person.id, s.id);
    expect(v.status).toBe('DONE');
    expect(await releaseDueSeries(min(30))).toBe(0);
    const fresh = await createSeries(person.id, { title: 'Not started', allGroups: false, communityIds: [home.id] });
    await deleteSeries(person.id, fresh.id);
    expect(await prisma.teachingSeries.count({ where: { id: fresh.id } })).toBe(0);
  });

  it('the group sees the series on its messages: title, part number, and whether it is still going on', async () => {
    const { person, home } = await setUp();
    const s = await createSeries(person.id, { title: 'Live look', mode: 'MANUAL', allGroups: false, communityIds: [home.id] });
    const h = s.homeCommunityId;
    await addPart(person.id, s.id, await pair(h));
    await addPart(person.id, s.id, await pair(h));
    await scheduleSeries(person.id, s.id, T0);
    await sendNextNow(person.id, s.id, min(1));
    const member = await prisma.person.create({ data: { name: 'Reader', whatsappNumber: `+2377902${String(n).padStart(5, '0')}`, profileCompletedAt: new Date() } });
    await prisma.communityMembership.create({ data: { communityId: h, personId: member.id, status: 'ACTIVE' } });
    const { prisma: p2 } = await import('../lib/prisma');
    const row = await p2.message.findFirstOrThrow({ where: { teachingSeriesId: s.id } });
    expect(row).toMatchObject({ teachingPartNumber: 1, teachingSeriesTitle: 'Live look' });
    expect((await p2.teachingSeries.findUniqueOrThrow({ where: { id: s.id } })).status).toBe('RUNNING');
  });
});
