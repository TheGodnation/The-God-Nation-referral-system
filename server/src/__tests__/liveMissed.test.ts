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

// The translator is replaced: it "translates" the program name, or cannot.
let translator: ((text: string) => Promise<{ detectedLanguage: 'en' | 'fr'; translatedBody: string } | null>) | null = null;
const asked: string[] = [];
vi.mock('../lib/translation', async (original) => ({
  ...(await original<typeof import('../lib/translation')>()),
  isTranslationConfigured: () => translator !== null,
  translateName: vi.fn(async (text: string) => { asked.push(text); return translator!(text); }),
}));

import { prisma } from '../lib/prisma';
import { setLiveDriverForTests, type LiveDriver } from '../lib/liveKit';
import { endEvent, joinPass, startEvent } from '../lib/liveEvents';
import { missedLiveText } from '../lib/liveAlerts';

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
const liveNow = () => sent.filter((s) => /^🔴 (Live now|En direct) · /.test(s.payload.title));
/** The alerts are sent without holding up the host: wait a moment for them. */
const settle = () => new Promise((r) => setTimeout(r, 200));

beforeEach(async () => {
  sent.length = 0;
  asked.length = 0;
  translator = null;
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

  it('both alerts name the program in the reader\'s language, whichever language it was typed in', async () => {
    const english = await person('Anglo');
    const french = await person('Franco', 'fr');
    for (const [typed, detectedLanguage, translatedBody] of [['Prayer and Meditation', 'en', 'Prière et méditation.'], ['Prière et méditation', 'fr', '"Prayer and Meditation"']] as const) {
      sent.length = 0;
      asked.length = 0;
      translator = async () => ({ detectedLanguage, translatedBody });
      const ev = await startEvent({ hostPersonId: host.id, communityId: groupId, title: typed });
      await settle();
      await endEvent(ev.id, host.id);
      await settle();
      const bodies = (ids: string) => sent.filter((s) => s.ids.join() === ids).map((s) => s.payload.body.replace(/, .*/, '').replace(/\. .*/, ''));
      expect(bodies(english.id)).toEqual(['Prayer and Meditation', 'Prayer and Meditation']);
      expect(bodies(french.id)).toEqual(['Prière et méditation', 'Prière et méditation']);
      expect(liveNow().map((s) => s.payload.title.split(' · ')[0]).sort()).toEqual(['🔴 En direct', '🔴 Live now']);
      expect(asked).toEqual([typed]); // translated once, at the start
    }
  });

  it('a name that cannot be translated stays as typed, and a live with no name sends nothing to the translator', async () => {
    const french = await person('Franco', 'fr');
    translator = async () => null;
    const ev = await startEvent({ hostPersonId: host.id, communityId: groupId, title: 'Evening prayer' });
    await settle();
    expect(liveNow()[0].payload).toMatchObject({ body: 'Evening prayer. Touchez pour rejoindre et écouter.' });
    await endEvent(ev.id, host.id);
    await settle();
    expect(missed()[0].ids).toEqual([french.id]);
    expect(missed()[0].payload.body).toMatch(/^Evening prayer, /);

    sent.length = 0;
    asked.length = 0;
    const unnamed = await startEvent({ hostPersonId: host.id, communityId: groupId, title: 'Live event' });
    await settle();
    await endEvent(unnamed.id, host.id);
    await settle();
    expect(asked).toEqual([]);
    expect(liveNow()[0].payload.body).toBe('Direct. Touchez pour rejoindre et écouter.');
  });

  it('a live ended before its name came back sends no late "Live now"', async () => {
    await person('Away');
    let answer: () => void = () => {};
    translator = () => new Promise((r) => { answer = () => r({ detectedLanguage: 'en', translatedBody: 'Prière' }); });
    const ev = await startEvent({ hostPersonId: host.id, communityId: groupId, title: 'Prayer' });
    await settle();
    translator = async () => null;
    await endEvent(ev.id, host.id);
    await settle();
    answer();
    await settle();
    expect(liveNow()).toHaveLength(0);
    expect(missed()).toHaveLength(1);
  });
});
