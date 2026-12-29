import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// When a live that was announced ("Live now") ends, the members who did not join are told they missed it. The alert takes the place of
// "Live now" on their phone (same tag), also for a phone that was off (same topic).
const sent: { ids: string[]; payload: any }[] = [];
vi.mock('../lib/push', () => ({
  isPushConfigured: () => true,
  vapidPublicKey: () => 'k',
  pushToPerson: vi.fn(async () => {}),
  pushToUser: vi.fn(async () => {}),
  pushToPersons: vi.fn(async (ids: string[], payload: any) => { sent.push({ ids: [...ids].sort(), payload }); }),
}));

import { prisma } from '../lib/prisma';
import { setLiveDriverForTests, type LiveDriver } from '../lib/liveKit';
import { endEvent, joinPass, missedLiveText, startEvent } from '../lib/liveEvents';

const fakeDriver: LiveDriver = {
  configured: () => true,
  async setCanSpeak() {},
  async listParticipants() { return []; },
  async closeRoom() {},
  async pass(_room, identity) { return { url: 'wss://example.livekit.cloud', token: identity }; },
};

let n = 0;
let groupId: string;
let host: { id: string };
const person = async (name: string, language: 'en' | 'fr' = 'en') => {
  n += 1;
  const p = await prisma.person.create({ data: { name: `${name} ${n}`, whatsappNumber: `+2377400${String(n).padStart(5, '0')}`, preferredLanguage: language, profileCompletedAt: new Date() } });
  await prisma.communityMembership.create({ data: { personId: p.id, communityId: groupId } });
  return p;
};
const missed = () => sent.filter((s) => /missed|manqué/.test(s.payload.title));
const liveNow = () => sent.filter((s) => s.payload.title.startsWith('🔴 Live now'));
/** The alerts are sent without holding up the host: wait a moment for them. */
const settle = () => new Promise((r) => setTimeout(r, 200));

beforeEach(async () => {
  sent.length = 0;
  setLiveDriverForTests(fakeDriver);
  groupId = (await prisma.community.create({ data: { name: `Missed Test Group ${Date.now()}${n}`, autoPlacementEligible: false } })).id;
  host = await person('Host');
  await prisma.user.create({ data: { name: 'Central Admin', email: `lm-${n}-${Date.now()}@test.local`, passwordHash: 'x', role: 'ADMIN', personId: host.id } });
});
afterEach(() => setLiveDriverForTests(null));

describe('"You missed our live"', () => {
  it('goes, when the live ends, only to the members who did not join, in their own language, in place of "Live now"', async () => {
    const joined = await person('Joined');
    const away = await person('Away');
    const absent = await person('Absente', 'fr');
    const ev = await startEvent({ hostPersonId: host.id, communityId: groupId, title: 'Prayer and Meditation' });
    await settle();
    await joinPass(ev.id, host.id);
    await joinPass(ev.id, joined.id);
    await joinPass(ev.id, joined.id);
    expect((await prisma.liveEvent.findUnique({ where: { id: ev.id } }))!.joinedIds).toEqual([joined.id]);
    expect(missed()).toHaveLength(0);

    await endEvent(ev.id, host.id);
    await endEvent(ev.id, host.id); // a second tap tells nobody again
    await settle();
    expect(missed()).toHaveLength(2);
    const english = missed().find((s) => s.payload.title.startsWith('🙏 You missed our live · '))!;
    const french = missed().find((s) => s.payload.title.startsWith('🙏 Vous avez manqué notre direct · '))!;
    expect(english.ids).toEqual([away.id]);
    expect(french.ids).toEqual([absent.id]);
    expect(english.payload.body).toMatch(/^Prayer and Meditation, \w+day at \d{1,2}:\d\d (am|pm)\. Please join us next time\.$/);
    expect(french.payload.body).toMatch(/^Prayer and Meditation, \w+ à \d{1,2} h \d\d\. Rejoignez-nous la prochaine fois\.$/);
    const first = liveNow()[0].payload;
    expect(first.tag).toBe(`live-${groupId}`);
    expect(first.topic).toMatch(/^[A-Za-z0-9_-]{32}$/);
    for (const s of missed()) expect(s.payload).toMatchObject({ tag: first.tag, topic: first.topic, url: `/member/chats/group/${groupId}` });
  });

  it('is not sent for a live that was never announced (inside the prayer room)', async () => {
    await person('Away');
    const ev = await startEvent({ hostPersonId: host.id, communityId: groupId, title: 'Room', notify: false });
    await endEvent(ev.id, host.id);
    await settle();
    expect(sent).toHaveLength(0);
  });

  it('a live started again sends no "missed" for the first try, and whoever had joined it is still counted', async () => {
    const early = await person('Early');
    const away = await person('Away');
    const first = await startEvent({ hostPersonId: host.id, communityId: groupId, title: 'Prayer' });
    await joinPass(first.id, early.id);
    const second = await startEvent({ hostPersonId: host.id, communityId: groupId, title: 'Prayer' });
    await settle();
    expect(missed()).toHaveLength(0);
    await endEvent(second.id, host.id);
    await settle();
    expect(missed().map((s) => s.ids)).toEqual([[away.id]]);
  });

  it('does not name a live that was given no name, and says the time in Cameroon', () => {
    const at = new Date('2026-12-29T19:11:00Z');
    expect(missedLiveText(false, 'Headquarters', 'Live event', at)).toEqual({ title: '🙏 You missed our live · Headquarters', body: 'Tuesday at 8:11 pm. Please join us next time.' });
    expect(missedLiveText(true, 'Headquarters', 'Direct', at)).toEqual({ title: '🙏 Vous avez manqué notre direct · Headquarters', body: 'Mardi à 20 h 11. Rejoignez-nous la prochaine fois.' });
    expect(missedLiveText(false, 'Headquarters', 'Prayer and Meditation', new Date('2026-12-29T23:05:00Z')).body).toBe('Prayer and Meditation, Wednesday at 12:05 am. Please join us next time.');
  });
});
