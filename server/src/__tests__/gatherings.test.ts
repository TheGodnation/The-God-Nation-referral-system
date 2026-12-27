import { describe, it, expect, vi, afterEach } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';

vi.mock('../lib/storage', async () => {
  const actual = await vi.importActual<typeof import('../lib/storage')>('../lib/storage');
  return {
    ...actual,
    isStorageConfigured: () => true,
    headObject: vi.fn(async () => ({ contentLength: 1000, contentType: 'audio/webm' })),
    createDownloadUrl: vi.fn(async () => ({ url: 'https://files.example/sharing', expiresAt: new Date(Date.now() + 60_000) })),
  };
});

import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { EmailService } from '../lib/email';
import { generateStorageKey } from '../lib/attachmentPolicy';
import { postDueGatheringCards, stageOf, windowsOf } from '../lib/gatherings';
import { bootstrap } from './testUtils';

// The card of a group Bible meditation or prayer: posted in the chat a few minutes before the start; presence at the start and
// at the end gives King's Tokens once; voice sharings in English and/or French; the founder's word first.
const app = createApp();
const PASSWORD = 'GoodPass123!';
let n = 0;
const MIN = 60 * 1000;
const HOUR = 60 * MIN;

function agentWithIp() {
  n += 1;
  const raw = request.agent(app);
  const ip = `10.145.${Math.floor(n / 256)}.${n % 256}`;
  const methods = ['get', 'post', 'patch', 'put', 'delete'] as const;
  const w = {} as Record<(typeof methods)[number], (p: string) => request.Test>;
  for (const m of methods) w[m] = (p: string) => raw[m](p).set('X-Forwarded-For', ip);
  return w;
}

async function signedIn(name: string, opts: { admin?: boolean; communityId?: string; leaderOf?: string } = {}) {
  n += 1;
  const email = `gat${n}@example.com`;
  const person = await prisma.person.create({ data: { name: `${name} ${n}`, whatsappNumber: `+2376590${String(n).padStart(5, '0')}`, profileCompletedAt: new Date() } });
  await prisma.memberAccount.create({ data: { personId: person.id, email, passwordHash: await bcrypt.hash(PASSWORD, 4) } });
  if (opts.admin) await prisma.user.create({ data: { name: 'Central Admin', email: `gat-admin-${n}@test.local`, passwordHash: 'x', role: 'ADMIN', personId: person.id } });
  if (opts.communityId) await prisma.communityMembership.create({ data: { personId: person.id, communityId: opts.communityId, status: 'ACTIVE' } });
  if (opts.leaderOf) {
    const boss = await prisma.user.create({ data: { name: 'Boss', email: `gat-boss-${n}@test.local`, passwordHash: 'x', role: 'ADMIN' } });
    await prisma.roleAssignment.create({ data: { personId: person.id, roleType: 'SCOPED_LEADER', communityId: opts.leaderOf, assignedByUserId: boss.id } });
  }
  const agent = agentWithIp();
  const { csrf } = await bootstrap(agent as any);
  if (opts.admin) {
    const spy = vi.spyOn(EmailService, 'sendMemberLoginLink').mockResolvedValue({ ok: true });
    await agent.post('/api/member/auth/login').set('X-CSRF-Token', csrf).send({ email, password: PASSWORD });
    const code = spy.mock.calls[spy.mock.calls.length - 1][0].code as string;
    await agent.post('/api/member/auth/verify-code').set('X-CSRF-Token', csrf).send({ email, code });
    spy.mockRestore();
  } else {
    await agent.post('/api/member/auth/login').set('X-CSRF-Token', csrf).send({ email, password: PASSWORD });
  }
  return { person, agent, csrf };
}
type Who = Awaited<ReturnType<typeof signedIn>>;
const send = (who: Who, method: 'post' | 'patch' | 'delete', path: string, body: Record<string, unknown> = {}) => who.agent[method](path).set('X-CSRF-Token', who.csrf).send(body);

async function gathering(communityId: string, startsAt: Date, over: Record<string, unknown> = {}) {
  return prisma.assemblyEvent.create({
    // The tests start with the leader having opened contributions and prayer requests (see 'The leader runs the evening' below for
    // the rooms where he has not).
    data: { communityId, title: 'Group Bible meditation', titleFr: 'Méditation biblique collective', startsAt, endsAt: new Date(startsAt.getTime() + HOUR), gatheringKind: 'MEDITATION', scriptureRef: 'Psalm 1:1–3', scriptureEn: 'Blessed is the man…', scriptureFr: 'Heureux l’homme…', contributionsOpenedAt: new Date(), topicsOpenedAt: new Date(), ...over },
  });
}

const clip = (communityId: string, durationMs = 150_000) => ({ storageKey: generateStorageKey(communityId), mimeType: 'audio/webm', byteSize: 1000, durationMs });

afterEach(() => vi.restoreAllMocks());

describe('Stages and windows', () => {
  it('a meditation has sharing from the start (no time set aside to meditate), then the last 10 minutes closing', () => {
    const s = new Date('2026-12-07T19:00:00Z');
    const e = { startsAt: s, endsAt: new Date(s.getTime() + HOUR) };
    expect(stageOf(e, s.getTime() - MIN)).toBe('BEFORE');
    expect(stageOf(e, s.getTime() + MIN)).toBe('SHARING');
    // Even where an older gathering had minutes written for it.
    expect(stageOf({ ...e, gatheringKind: 'MEDITATION', openingMinutes: 45 }, s.getTime() + MIN)).toBe('SHARING');
    // An older group prayer keeps its first part (scripture and topics).
    expect(stageOf({ ...e, gatheringKind: 'PRAYER' }, s.getTime() + 10 * MIN)).toBe('MEDITATE');
    expect(stageOf(e, s.getTime() + 35 * MIN)).toBe('SHARING');
    expect(stageOf(e, s.getTime() + 55 * MIN)).toBe('CLOSING');
    expect(stageOf(e, s.getTime() + HOUR)).toBe('ENDED');
    const w = windowsOf(e);
    expect(w.startOpensAt.toISOString()).toBe('2026-12-07T18:55:00.000Z');
    expect(w.startClosesAt.toISOString()).toBe('2026-12-07T19:30:00.000Z');
    expect(w.endOpensAt.toISOString()).toBe('2026-12-07T19:50:00.000Z');
    expect(w.endClosesAt.toISOString()).toBe('2026-12-07T20:15:00.000Z');
  });
});

describe('The card in the chat', () => {
  it('is posted once, 5 minutes before the start, by the central admin, and shows in the chat with its event', async () => {
    const c = await prisma.community.create({ data: { name: `HQ ${n++}` } });
    const admin = await signedIn('Founder', { admin: true });
    const member = await signedIn('Member', { communityId: c.id });
    const soon = await gathering(c.id, new Date(Date.now() + 4 * MIN));
    await gathering(c.id, new Date(Date.now() + 30 * MIN));
    await prisma.assemblyEvent.create({ data: { communityId: c.id, title: 'Plain event', startsAt: new Date(Date.now() + 2 * MIN), endsAt: new Date(Date.now() + HOUR) } });
    expect(await postDueGatheringCards()).toBe(1);
    expect(await postDueGatheringCards()).toBe(0);
    const card = await prisma.assemblyEvent.findUniqueOrThrow({ where: { id: soon.id } });
    const message = await prisma.message.findUniqueOrThrow({ where: { id: card.gatheringMessageId! } });
    expect(message.kind).toBe('GATHERING');
    expect(message.senderPersonId).toBe(admin.person.id);
    const chat = await member.agent.get(`/api/communities/${c.id}/conversation/messages`);
    expect(chat.status).toBe(200);
    const item = chat.body.items.find((m: { id: string }) => m.id === message.id);
    expect(item.kind).toBe('GATHERING');
    expect(item.gathering).toEqual({ eventId: soon.id });
  });

  it('the central admin removes a card posted by mistake: it disappears from the chat and the gathering is cancelled (no more reminders); others cannot', async () => {
    const c = await prisma.community.create({ data: { name: `HQ ${n++}` } });
    const admin = await signedIn('Founder', { admin: true });
    const member = await signedIn('Member', { communityId: c.id });
    const soon = await gathering(c.id, new Date(Date.now() + 4 * MIN));
    expect(await postDueGatheringCards()).toBe(1);
    const card = await prisma.assemblyEvent.findUniqueOrThrow({ where: { id: soon.id } });
    const url = `/api/communities/${c.id}/conversation/messages/${card.gatheringMessageId}`;
    expect((await send(member, 'delete', url)).status).toBeGreaterThanOrEqual(403);
    expect((await prisma.assemblyEvent.findUniqueOrThrow({ where: { id: soon.id } })).cancelledAt).toBeNull();
    const removed = await send(admin, 'delete', url);
    expect(removed.status, JSON.stringify(removed.body)).toBe(200);
    expect((await prisma.assemblyEvent.findUniqueOrThrow({ where: { id: soon.id } })).cancelledAt).not.toBeNull();
    const chat = await member.agent.get(`/api/communities/${c.id}/conversation/messages`);
    expect(chat.body.items.find((m: { id: string }) => m.id === card.gatheringMessageId).deleted).toBe(true);
    // It is not posted again.
    expect(await postDueGatheringCards()).toBe(0);
  });

  it('shows the scripture in the reader’s language; only members of the assembly can see it', async () => {
    const c = await prisma.community.create({ data: { name: `HQ ${n++}` } });
    const member = await signedIn('Member', { communityId: c.id });
    const outsider = await signedIn('Outsider');
    const e = await gathering(c.id, new Date(Date.now() + 2 * MIN));
    const en = await member.agent.get(`/api/gatherings/${e.id}`);
    expect(en.status).toBe(200);
    expect(en.body.scripture).toBe('Blessed is the man…');
    expect(en.body.scriptureRef).toBe('Psalm 1:1–3');
    expect(en.body.stage).toBe('BEFORE');
    expect(en.body.kind).toBe('MEDITATION');
    const fr = await member.agent.get(`/api/gatherings/${e.id}`).set('X-App-Language', 'fr');
    expect(fr.body.scripture).toBe('Heureux l’homme…');
    expect(fr.body.title).toBe('Méditation biblique collective');
    expect((await outsider.agent.get(`/api/gatherings/${e.id}`)).status).toBe(404);
  });
});

describe('Presence and King’s Tokens', () => {
  it('start opens 5 minutes before; the end opens 10 minutes before the end; both give the tokens once', async () => {
    const c = await prisma.community.create({ data: { name: `HQ ${n++}` } });
    const from = new Date('2026-11-01T00:00:00Z');
    await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', tokensStartAt: from, headquartersCommunityId: c.id } as any, update: { tokensStartAt: from, headquartersCommunityId: c.id } });
    const member = await signedIn('Member', { communityId: c.id });
    // Too early for the start.
    const later = await gathering(c.id, new Date(Date.now() + 20 * MIN));
    expect((await send(member, 'post', `/api/gatherings/${later.id}/presence`, { phase: 'START' })).body.code).toBe('NOT_YET');

    // Started 52 minutes ago (ends in 8): the start is closed, the end is open.
    const now = await gathering(c.id, new Date(Date.now() - 52 * MIN));
    expect((await send(member, 'post', `/api/gatherings/${now.id}/presence`, { phase: 'START' })).body.code).toBe('CLOSED');

    // Started 10 minutes ago, ends in 50 minutes: the start is open, the end not yet.
    const e = await gathering(c.id, new Date(Date.now() - 10 * MIN));
    const start = await send(member, 'post', `/api/gatherings/${e.id}/presence`, { phase: 'START' });
    expect(start.status).toBe(200);
    expect(start.body.tokens).toBe(0);
    expect(start.body.card.present.count).toBe(1);
    expect(start.body.card.mine.startAt).toBeTruthy();
    expect((await send(member, 'post', `/api/gatherings/${e.id}/presence`, { phase: 'END' })).body.code).toBe('NOT_YET');

    // The end moves near: the end button opens, and the tokens come.
    await prisma.assemblyEvent.update({ where: { id: e.id }, data: { endsAt: new Date(Date.now() + 5 * MIN) } });
    const end = await send(member, 'post', `/api/gatherings/${e.id}/presence`, { phase: 'END' });
    expect(end.status).toBe(200);
    // Two taps are not enough: one real act on the card is needed too (a sharing, a prayer topic or a prayer joined).
    expect(end.body.tokens).toBe(0);
    const shared = await send(member, 'post', `/api/gatherings/${e.id}/sharings`, { en: clip(c.id) });
    expect(shared.status).toBe(201);
    expect(shared.body.mine.tokens).toBe(200);
    const again = await send(member, 'post', `/api/gatherings/${e.id}/presence`, { phase: 'END' });
    expect(again.body.tokens).toBe(0);
    const entries = await prisma.tokenEntry.findMany({ where: { personId: member.person.id, reason: 'GATHERING_PRESENCE' } });
    expect(entries).toHaveLength(1);
    // The shares (treasury, keepers, project) are created with it.
    expect(await prisma.tokenEntry.count({ where: { shareOfEntryId: entries[0].id } })).toBeGreaterThan(0);
  });

  it('a gathering in another group (a test group) gives no King’s Tokens, and its card promises none', async () => {
    const hq = await prisma.community.create({ data: { name: `HQ ${n++}` } });
    const test = await prisma.community.create({ data: { name: `Test group ${n++}` } });
    const start = new Date('2026-11-01T00:00:00Z');
    await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', tokensStartAt: start, headquartersCommunityId: hq.id } as any, update: { tokensStartAt: start, headquartersCommunityId: hq.id } });
    const member = await signedIn('Member', { communityId: test.id });
    const e = await gathering(test.id, new Date(Date.now() - 10 * MIN));
    expect((await send(member, 'post', `/api/gatherings/${e.id}/presence`, { phase: 'START' })).body.card.reward).toBe(0);
    await prisma.assemblyEvent.update({ where: { id: e.id }, data: { endsAt: new Date(Date.now() + 5 * MIN) } });
    const end = await send(member, 'post', `/api/gatherings/${e.id}/presence`, { phase: 'END' });
    expect(end.body.tokens).toBe(0);
    expect(end.body.card.mine.endAt).toBeTruthy();
    expect(await prisma.tokenEntry.count({ where: { reason: 'GATHERING_PRESENCE' } })).toBe(0);
  });
});

describe('Voice sharings', () => {
  it('a member shares in one language or both; the founder’s word is apart and first; anyone can listen; only the owner or the central admin removes', async () => {
    const c = await prisma.community.create({ data: { name: `HQ ${n++}` } });
    const founder = await signedIn('Founder', { admin: true });
    const a = await signedIn('Grace', { communityId: c.id });
    const b = await signedIn('Paul', { communityId: c.id });
    const e = await gathering(c.id, new Date(Date.now() - 35 * MIN));

    expect((await send(a, 'post', `/api/gatherings/${e.id}/sharings`, {})).body.code).toBe('EMPTY');
    expect((await send(a, 'post', `/api/gatherings/${e.id}/sharings`, { en: clip(c.id, 6 * MIN) })).body.code).toBe('TOO_LONG');
    const other = await prisma.community.create({ data: { name: `Other ${n++}` } });
    expect((await send(a, 'post', `/api/gatherings/${e.id}/sharings`, { en: clip(other.id) })).status).toBe(400);

    const mine = await send(a, 'post', `/api/gatherings/${e.id}/sharings`, { en: clip(c.id), fr: clip(c.id, 140_000), note: 'members cannot write' });
    expect(mine.status).toBe(201);
    expect(mine.body.sharings).toHaveLength(1);
    expect(mine.body.sharings[0].en.durationMs).toBe(150_000);
    expect(mine.body.sharings[0].fr.durationMs).toBe(140_000);
    expect(mine.body.sharings[0].note).toBeNull();
    expect(mine.body.sharings[0].isOwn).toBe(true);

    await send(b, 'post', `/api/gatherings/${e.id}/sharings`, { fr: clip(c.id) });
    const word = await send(founder, 'post', `/api/gatherings/${e.id}/sharings`, { en: clip(c.id, 10 * MIN), fr: clip(c.id, 9 * MIN), note: 'Meditate day and night.' });
    expect(word.status).toBe(201);
    expect(word.body.founderWord.note).toBe('Meditate day and night.');
    expect(word.body.sharings.map((s: { name: string }) => s.name.split(' ')[0])).toEqual(['Paul', 'Grace']);

    const sharingId = mine.body.sharings[0].id;
    const url = await b.agent.get(`/api/gatherings/${e.id}/sharings/${sharingId}/url?lang=fr`);
    expect(url.status).toBe(200);
    expect(url.body.url).toBe('https://files.example/sharing');
    expect((await b.agent.get(`/api/gatherings/${e.id}/sharings/${word.body.sharings[0].id}/url?lang=en`)).status).toBe(404);

    expect((await send(b, 'delete', `/api/gatherings/${e.id}/sharings/${sharingId}`)).status).toBe(403);
    const removed = await send(founder, 'delete', `/api/gatherings/${e.id}/sharings/${sharingId}`);
    expect(removed.status).toBe(200);
    expect(removed.body.sharings).toHaveLength(1);
  });

  it('sharing is closed two hours after the end', async () => {
    const c = await prisma.community.create({ data: { name: `HQ ${n++}` } });
    const a = await signedIn('Grace', { communityId: c.id });
    const e = await gathering(c.id, new Date(Date.now() - 4 * HOUR));
    expect((await send(a, 'post', `/api/gatherings/${e.id}/sharings`, { en: clip(c.id) })).body.code).toBe('CLOSED');
  });
});

describe('Events: the card and the scripture', () => {
  it('a leader turns on the card and writes the day’s scripture; a repeating gathering gives the card to every date, the scripture to one', async () => {
    const c = await prisma.community.create({ data: { name: `HQ ${n++}` } });
    const leader = await signedIn('Leader', { communityId: c.id, leaderOf: c.id });
    const created = await send(leader, 'post', '/api/events', {
      communityId: c.id, title: 'Prayer', startsAt: new Date(Date.now() + 2 * HOUR).toISOString(), endsAt: new Date(Date.now() + 3 * HOUR).toISOString(),
      repeat: 'WEEKLY', gatheringKind: 'PRAYER', scriptureRef: 'James 5:16', scriptureEn: 'Pray for one another', scriptureFr: 'Priez les uns pour les autres',
    });
    expect(created.status).toBe(201);
    const first = await leader.agent.get(`/api/events/${created.body.id}`);
    expect(first.body.gatheringKind).toBe('PRAYER');
    expect(first.body.scriptureRef).toBe('James 5:16');
    expect(first.body.scriptureFr).toBe('Priez les uns pour les autres');
    const dates = await prisma.assemblyEvent.findMany({ where: { communityId: c.id }, orderBy: { startsAt: 'asc' } });
    expect(dates.length).toBeGreaterThan(1);
    expect(dates.every((d) => d.gatheringKind === 'PRAYER')).toBe(true);
    expect(dates[1].scriptureRef).toBeNull();

    // Next week's scripture, on that date only.
    expect((await send(leader, 'patch', `/api/events/${dates[1].id}`, { scriptureRef: 'Psalm 23', scriptureEn: 'The Lord is my shepherd' })).status).toBe(200);
    const next = await prisma.assemblyEvent.findUniqueOrThrow({ where: { id: dates[1].id } });
    expect(next.scriptureRef).toBe('Psalm 23');
    expect((await prisma.assemblyEvent.findUniqueOrThrow({ where: { id: dates[2].id } })).scriptureRef).toBeNull();

    // Turning the card off for this date and the later ones.
    expect((await send(leader, 'patch', `/api/events/${dates[1].id}`, { gatheringKind: 'NONE', applyToSeries: true })).status).toBe(200);
    const after = await prisma.assemblyEvent.findMany({ where: { communityId: c.id }, orderBy: { startsAt: 'asc' } });
    expect(after[0].gatheringKind).toBe('PRAYER');
    expect(after.slice(1).every((d) => d.gatheringKind === null)).toBe(true);
  });
});

describe('The prayer card', () => {
  async function prayerDay(c: string, startsAt = new Date(Date.now() - 20 * MIN)) {
    return gathering(c, startsAt, { gatheringKind: 'PRAYER', title: 'Group prayer', topicsOn: true });
  }

  it('the central admin chooses who leads and who helps; only they can start a prayer; the time line follows the minutes set', async () => {
    const c = await prisma.community.create({ data: { name: `HQ ${n++}` } });
    const founder = await signedIn('Founder', { admin: true });
    const lead = await signedIn('Ruth', { communityId: c.id });
    const helper = await signedIn('Eric', { communityId: c.id });
    const member = await signedIn('Anne', { communityId: c.id });
    const e = await prayerDay(c.id);
    await prisma.assemblyEvent.update({ where: { id: e.id }, data: { openingMinutes: 20, closingMinutes: 5, directionEn: 'Pray with faith', questionsEn: 'Who needs prayer?\n\nWhat do we thank God for?' } });

    expect((await send(member, 'post', `/api/gatherings/${e.id}/rounds`, { title: 'For Cameroon', minutes: 2 })).status).toBe(403);
    expect((await send(lead, 'patch', `/api/gatherings/${e.id}/leaders`)).status).toBe(404);
    expect((await lead.agent.put(`/api/gatherings/${e.id}/leaders`).set('X-CSRF-Token', lead.csrf).send({ leads: [] })).status).toBe(403);

    const found = await founder.agent.get(`/api/gatherings/${e.id}/leader-candidates?q=Ru`);
    expect(found.body.items.map((p: { personId: string }) => p.personId)).toContain(lead.person.id);
    const set = await founder.agent.put(`/api/gatherings/${e.id}/leaders`).set('X-CSRF-Token', founder.csrf).send({ leads: [{ personId: lead.person.id, role: 'LEAD' }, { personId: helper.person.id, role: 'HELPER' }] });
    expect(set.status).toBe(200);
    expect(set.body.leaders.map((l: { role: string }) => l.role)).toEqual(['LEAD', 'HELPER']);

    const card = await helper.agent.get(`/api/gatherings/${e.id}`);
    expect(card.body.canLead).toBe(true);
    expect(card.body.direction).toBe('Pray with faith');
    expect(card.body.questions).toEqual(['Who needs prayer?', 'What do we thank God for?']);
    expect(new Date(card.body.openingEndsAt).getTime() - new Date(card.body.startsAt).getTime()).toBe(20 * MIN);
    expect(new Date(card.body.endsAt).getTime() - new Date(card.body.closingAt).getTime()).toBe(5 * MIN);
    expect((await member.agent.get(`/api/gatherings/${e.id}`)).body.canLead).toBe(false);

    expect((await send(helper, 'post', `/api/gatherings/${e.id}/rounds`, { title: 'For Cameroon', minutes: 4 })).status).toBe(400);
    const started = await send(helper, 'post', `/api/gatherings/${e.id}/rounds`, { title: 'For Cameroon', minutes: 2 });
    expect(started.status).toBe(201);
    expect(started.body.activeRoundId).toBeTruthy();
    // One at a time.
    expect((await send(lead, 'post', `/api/gatherings/${e.id}/rounds`, { title: 'For the nations', minutes: 2 })).body.code).toBe('BUSY');
  });

  it('topics: private ones are seen by the author and the leaders only; praying together: join, record, Amen, joined recording', async () => {
    const c = await prisma.community.create({ data: { name: `HQ ${n++}` } });
    const founder = await signedIn('Founder', { admin: true });
    const marie = await signedIn('Marie', { communityId: c.id });
    const paul = await signedIn('Paul', { communityId: c.id });
    const e = await prayerDay(c.id);

    expect((await send(marie, 'post', `/api/gatherings/${e.id}/topics`, {})).body.code).toBe('EMPTY');
    const pub = await send(marie, 'post', `/api/gatherings/${e.id}/topics`, { text: 'Healing', audio: clip(c.id, 40_000) });
    expect(pub.status).toBe(201);
    // There is no private request any more (the choice is ignored)…
    await send(marie, 'post', `/api/gatherings/${e.id}/topics`, { text: 'A private matter', private: true });
    expect((await prisma.prayerTopic.findFirstOrThrow({ where: { text: 'A private matter' } })).private).toBe(false);
    // …but one asked for privately before stays hidden as it was.
    await prisma.prayerTopic.updateMany({ where: { text: 'A private matter' }, data: { private: true } });
    expect((await paul.agent.get(`/api/gatherings/${e.id}`)).body.topics.map((t: { text: string }) => t.text)).toEqual(['Healing']);
    expect((await founder.agent.get(`/api/gatherings/${e.id}`)).body.topics).toHaveLength(2);
    const topicId = pub.body.topics[0].id;
    expect((await paul.agent.get(`/api/gatherings/${e.id}/audio?what=topic&id=${topicId}`)).body.url).toBe('https://files.example/sharing');

    const started = await send(founder, 'post', `/api/gatherings/${e.id}/rounds`, { topicId, minutes: 2, instruction: clip(c.id, 25_000) });
    expect(started.status, JSON.stringify(started.body)).toBe(201);
    const roundId = started.body.activeRoundId;
    expect(started.body.rounds[0].topicId).toBe(topicId);
    expect(started.body.rounds[0].instruction.durationMs).toBe(25_000);

    expect((await send(paul, 'post', `/api/gatherings/${e.id}/rounds/${roundId}/voice`, clip(c.id, 60_000))).body.code).toBe('NOT_JOINED');
    const joined = await send(paul, 'post', `/api/gatherings/${e.id}/rounds/${roundId}/join`);
    expect(joined.status, JSON.stringify(joined.body)).toBe(200);
    expect(joined.body.rounds[0].mine.joined).toBe(true);
    await send(marie, 'post', `/api/gatherings/${e.id}/rounds/${roundId}/join`);
    // The joined recording cannot come before Amen; a member cannot say Amen.
    expect((await send(founder, 'post', `/api/gatherings/${e.id}/rounds/${roundId}/mix`, { ...clip(c.id, 120_000), voices: 2 })).body.code).toBe('ACTIVE');
    expect((await send(paul, 'post', `/api/gatherings/${e.id}/rounds/${roundId}/amen`)).status).toBe(403);
    const amen = await send(founder, 'post', `/api/gatherings/${e.id}/rounds/${roundId}/amen`);
    expect(amen.body.activeRoundId).toBeNull();
    expect((await send(paul, 'post', `/api/gatherings/${e.id}/rounds/${roundId}/join`)).body.code).toBe('ENDED');

    // The recordings still arrive after Amen (a few minutes allowed); too long is refused.
    expect((await send(paul, 'post', `/api/gatherings/${e.id}/rounds/${roundId}/voice`, clip(c.id, 4 * MIN))).body.code).toBe('TOO_LONG');
    const sent = await send(paul, 'post', `/api/gatherings/${e.id}/rounds/${roundId}/voice`, clip(c.id, 70_000));
    expect(sent.status).toBe(200);
    expect(sent.body.rounds[0].voices).toHaveLength(1);
    expect(sent.body.rounds[0].mine.sent).toBe(true);
    expect(sent.body.rounds[0].joined).toBe(2);

    const mixed = await send(founder, 'post', `/api/gatherings/${e.id}/rounds/${roundId}/mix`, { ...clip(c.id, 120_000), voices: 1 });
    expect(mixed.status).toBe(200);
    expect(mixed.body.rounds[0].mix).toEqual({ durationMs: 120_000, byteSize: 1000, voices: 1, small: null });
    expect((await paul.agent.get(`/api/gatherings/${e.id}/audio?what=mix&id=${roundId}`)).status).toBe(200);
    // A voice from a very poor line arrives late (20 minutes after the end is still welcome): the joined prayer is marked to be made again.
    await prisma.prayerRound.update({ where: { id: roundId }, data: { endedAt: new Date(Date.now() - 20 * MIN), mixVersion: 2 } });
    expect((await send(paul, 'post', `/api/gatherings/${e.id}/rounds/${roundId}/voice`, clip(c.id, 70_000))).status).toBe(200);
    expect((await prisma.prayerRound.findUniqueOrThrow({ where: { id: roundId } })).mixVersion).toBe(0);
    await prisma.prayerRound.update({ where: { id: roundId }, data: { endedAt: new Date(Date.now() - 3 * MIN) } });
    // The compact version (a leader's phone sends it after its plain sound file): only a leader sends it, after the first.
    await prisma.prayerRound.update({ where: { id: roundId }, data: { mixMime: 'audio/wav' } });
    expect((await paul.agent.get(`/api/gatherings/${e.id}/audio?what=mixsmall&id=${roundId}`)).status).toBe(404);
    const small = { ...clip(c.id, 120_000), mimeType: 'audio/webm', byteSize: 1000 };
    expect((await send(paul, 'post', `/api/gatherings/${e.id}/rounds/${roundId}/mix-small`, small)).status).toBe(403);
    const withSmall = await send(founder, 'post', `/api/gatherings/${e.id}/rounds/${roundId}/mix-small`, small);
    expect(withSmall.status).toBe(200);
    expect(withSmall.body.rounds[0].mix.small).toEqual({ byteSize: 1000, mime: 'audio/webm' });
    expect((await paul.agent.get(`/api/gatherings/${e.id}/audio?what=mixsmall&id=${roundId}`)).status).toBe(200);

    // A round for a private topic does not show the topic to others.
    const privateTopic = (await founder.agent.get(`/api/gatherings/${e.id}`)).body.topics.find((t: { private: boolean }) => t.private);
    await send(founder, 'post', `/api/gatherings/${e.id}/rounds`, { topicId: privateTopic.id, minutes: 1 });
    const seen = (await paul.agent.get(`/api/gatherings/${e.id}`)).body.rounds[1];
    expect(seen.topicId).toBeNull();
    expect(seen.privateTopic).toBe(true);

    // Only the author or a leader removes a topic.
    expect((await send(paul, 'delete', `/api/gatherings/${e.id}/topics/${topicId}`)).status).toBe(403);
    expect((await send(marie, 'delete', `/api/gatherings/${e.id}/topics/${topicId}`)).status).toBe(200);
  });

  it('a meditation day takes no prayer topics from members, but a leader can still start a prayer point', async () => {
    const c = await prisma.community.create({ data: { name: `HQ ${n++}` } });
    const founder = await signedIn('Founder', { admin: true });
    const member = await signedIn('Member', { communityId: c.id });
    const e = await gathering(c.id, new Date(Date.now() - 10 * MIN), { topicsOpenedAt: null });
    expect((await send(member, 'post', `/api/gatherings/${e.id}/topics`, { text: 'x' })).body.code).toBe('TOPICS_OFF');
    const started = await send(founder, 'post', `/api/gatherings/${e.id}/rounds`, { title: 'For Cameroon', minutes: 2 });
    expect(started.status).toBe(201);
    // Starting the prayer takes the room to it.
    expect(started.body.room.step).toBe('PRAYER');
  });
});

describe('The ranking', () => {
  it('counts the tokens for being present at a gathering', async () => {
    const c = await prisma.community.create({ data: { name: `HQ ${n++}` } });
    const from = new Date('2026-11-01T00:00:00Z');
    await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', tokensStartAt: from, headquartersCommunityId: c.id } as any, update: { tokensStartAt: from, headquartersCommunityId: c.id } });
    const member = await signedIn('Faithful', { communityId: c.id });
    const e = await gathering(c.id, new Date(Date.now() - 10 * MIN));
    await send(member, 'post', `/api/gatherings/${e.id}/presence`, { phase: 'START' });
    await prisma.assemblyEvent.update({ where: { id: e.id }, data: { endsAt: new Date(Date.now() + 5 * MIN) } });
    await send(member, 'post', `/api/gatherings/${e.id}/presence`, { phase: 'END' });
    await send(member, 'post', `/api/gatherings/${e.id}/sharings`, { en: clip(c.id) });
    const ranking = await member.agent.get('/api/member/tokens/ranking');
    expect(ranking.status).toBe(200);
    expect(JSON.stringify(ranking.body)).toContain('Faithful');
  });
});

describe('The card shared on WhatsApp / Facebook (public, read-only)', () => {
  it('shows the card to anyone without an account: photos but never names, public topics only, no member sharings', async () => {
    const c = await prisma.community.create({ data: { name: `HQ ${n++}` } });
    const founder = await signedIn('Founder', { admin: true });
    const marie = await signedIn('Marie Secret', { communityId: c.id });
    const e = await gathering(c.id, new Date(Date.now() - 20 * MIN), { gatheringKind: 'PRAYER', title: 'Group prayer', directionEn: 'Pray with faith', topicsOn: true });
    await prisma.person.update({ where: { id: marie.person.id }, data: { photoStorageKey: `profile-photos/${marie.person.id}/x.jpg` } });
    await send(marie, 'post', `/api/gatherings/${e.id}/presence`, { phase: 'START' });
    await send(marie, 'post', `/api/gatherings/${e.id}/topics`, { text: 'Healing for my mother' });
    await send(marie, 'post', `/api/gatherings/${e.id}/topics`, { text: 'A very private matter' });
    await prisma.prayerTopic.updateMany({ where: { text: 'A very private matter' }, data: { private: true } });
    await send(founder, 'post', `/api/gatherings/${e.id}/rounds`, { title: 'For Cameroon', minutes: 2 });

    const res = await request(app).get(`/api/public/gatherings/${e.id}`);
    expect(res.status).toBe(200);
    const body = JSON.stringify(res.body);
    expect(res.body).toMatchObject({ kind: 'PRAYER', direction: 'Pray with faith', present: { count: 1 } });
    expect(res.body.topics.map((t: { text: string }) => t.text)).toEqual(['Healing for my mother']);
    expect(res.body.activeRoundId).toBeTruthy();
    // Never a name or a person id of a member.
    expect(body).not.toContain('Marie Secret');
    expect(body).not.toContain(marie.person.id);
    expect(body).not.toContain('A very private matter');
    // The photo is asked for through the gathering only.
    const photo = res.body.present.faces[0].photo as string;
    expect(photo).toMatch(new RegExp(`^/api/public/gatherings/${e.id}/photo\\?of=p:`));
    const unknown = await request(app).get(`/api/public/gatherings/${e.id}/photo?of=p:not-a-presence`);
    expect(unknown.status).toBe(404);
    // A private topic's voice is never given out.
    const priv = await prisma.prayerTopic.findFirstOrThrow({ where: { private: true } });
    expect((await request(app).get(`/api/public/gatherings/${e.id}/audio?what=topic&id=${priv.id}`)).status).toBe(404);
    expect((await request(app).get('/api/public/gatherings/not-an-event')).status).toBe(404);
  });
});

describe('The shared card\'s link preview', () => {
  it('recognises /g/<id> and writes a title for WhatsApp and Facebook', async () => {
    const { gatheringPathOf } = await import('../lib/ogMeta');
    const { gatheringPreview } = await import('../lib/publicGathering');
    expect(gatheringPathOf('/g/abc-123')).toBe('abc-123');
    expect(gatheringPathOf('/g/abc/def')).toBeNull();
    const c = await prisma.community.create({ data: { name: `HQ ${n++}` } });
    const e = await gathering(c.id, new Date(Date.now() + 60 * MIN), { gatheringKind: 'PRAYER', directionEn: 'Pray with faith' });
    const preview = await gatheringPreview(e.id, 'en');
    expect(preview?.title).toBe('🙏 Group prayer · Psalm 1:1–3');
    expect(preview?.text).toContain('Follow it live on The God Nation.');
    expect((await gatheringPreview(e.id, 'fr'))?.title).toContain('Prière collective');
    // One corporate meditation card: its name says "and prayer" when prayer is switched on.
    const plain = await gathering(c.id, new Date(Date.now() + 90 * MIN), { topicsOn: false });
    expect((await gatheringPreview(plain.id, 'en'))?.title).toBe('🙏 Corporate meditation · Psalm 1:1–3');
    const withPrayer = await gathering(c.id, new Date(Date.now() + 120 * MIN), { topicsOn: true });
    expect((await gatheringPreview(withPrayer.id, 'en'))?.title).toBe('🙏 Corporate meditation and prayer · Psalm 1:1–3');
    expect((await gatheringPreview(withPrayer.id, 'fr'))?.title).toContain('Méditation et prière collectives');
  });
});


describe('The Meditation and Prayer Room', () => {
  async function room() {
    const c = await prisma.community.create({ data: { name: `HQ ${n++}` } });
    const from = new Date('2026-11-01T00:00:00Z');
    await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', tokensStartAt: from, headquartersCommunityId: c.id } as any, update: { tokensStartAt: from, headquartersCommunityId: c.id } });
    const founder = await signedIn('Founder', { admin: true });
    const helper = await signedIn('Day leader', { communityId: c.id });
    const member = await signedIn('Member', { communityId: c.id });
    // Started 40 minutes ago, ends in 20.
    const e = await gathering(c.id, new Date(Date.now() - 40 * MIN));
    await prisma.gatheringLeader.create({ data: { eventId: e.id, personId: helper.person.id, role: 'HELPER' } });
    return { c, founder, helper, member, e };
  }

  it('the leaders steer the room; members cannot; the clock is the safety net', async () => {
    const { founder, helper, member, e } = await room();
    // Nobody steered yet: 40 minutes in is sharing time by the clock.
    expect((await member.agent.get(`/api/gatherings/${e.id}`)).body.room.step).toBe('SHARING');
    expect((await send(member, 'put', `/api/gatherings/${e.id}/step`, { step: 'PRAYER' })).status).toBe(403);
    expect((await send(helper, 'put', `/api/gatherings/${e.id}/step`, { step: 'MEDITATE' })).body.room.step).toBe('MEDITATE');
    expect((await member.agent.get(`/api/gatherings/${e.id}`)).body.room.step).toBe('MEDITATE');
    expect((await send(founder, 'put', `/api/gatherings/${e.id}/step`, { step: 'MAYBE' })).status).toBe(400);
  });

  it('a closing word takes everyone to it at once and ends the live part; my word does not', async () => {
    const { founder, member, e, c } = await room();
    const word = await send(founder, 'post', `/api/gatherings/${e.id}/words`, { kind: 'WORD', en: clip(c.id, 8 * MIN), fr: clip(c.id, 7 * MIN) });
    expect(word.status).toBe(201);
    expect(word.body.room.step).toBe('WORD');
    expect(word.body.room.myWord.fr.durationMs).toBe(7 * MIN);
    expect((await send(member, 'post', `/api/gatherings/${e.id}/words`, { kind: 'WORD', en: clip(c.id) })).status).toBe(403);
    expect((await send(founder, 'post', `/api/gatherings/${e.id}/words`, { kind: 'WORD' })).body.code).toBe('EMPTY');

    const closing = await send(founder, 'post', `/api/gatherings/${e.id}/words`, { kind: 'CLOSING', en: clip(c.id, 12 * MIN), note: 'Go and be faithful.' });
    expect(closing.status).toBe(201);
    // The member sees it on the next refresh: the room is closed and the closing word is pinned.
    const seen = (await member.agent.get(`/api/gatherings/${e.id}`)).body.room;
    expect(seen.step).toBe('CLOSED');
    expect(seen.closedAt).toBeTruthy();
    expect(seen.closingWord).toMatchObject({ kind: 'CLOSING', note: 'Go and be faithful.', isFounder: true });
    // Listening links for words, for members.
    expect((await member.agent.get(`/api/gatherings/${e.id}/words/${seen.closingWord.id}/url?lang=en`)).status).toBe(200);
    expect((await member.agent.get(`/api/gatherings/${e.id}/words/${seen.closingWord.id}/url?lang=fr`)).status).toBe(404);
    // Closed: no more steering, and the minutes stop counting.
    expect((await send(founder, 'put', `/api/gatherings/${e.id}/step`, { step: 'SHARING' })).body.code).toBe('CLOSED');
    expect((await send(member, 'post', `/api/gatherings/${e.id}/here`)).body.counted).toBe(false);
  });

  it('presence by itself: minutes only each 55 seconds; half the time plus one thing (Amen, a reaction) gives the tokens once', async () => {
    const { member, e } = await room();
    const here = () => send(member, 'post', `/api/gatherings/${e.id}/here`);
    expect((await here()).body.counted).toBe(true);
    // A second phone at the same moment counts nothing more.
    expect((await here()).body.counted).toBe(false);
    expect((await prisma.gatheringPresence.findFirstOrThrow({ where: { eventId: e.id } })).minutes).toBe(1);
    // Half the live time (60 minutes planned): 30 minutes. Say they were there 29 minutes already.
    await prisma.gatheringPresence.updateMany({ where: { eventId: e.id }, data: { minutes: 29, lastPingAt: new Date(Date.now() - 2 * MIN) } });
    expect((await here()).body.counted).toBe(true);
    // Half the time, but nothing done yet: nothing.
    expect(await prisma.tokenEntry.count({ where: { reason: 'GATHERING_PRESENCE' } })).toBe(0);
    const card = (await member.agent.get(`/api/gatherings/${e.id}`)).body.room.me;
    expect(card).toMatchObject({ minutes: 30, required: 30, counted: false, amen: false });
    // The closing Amen, I was here: counted, rewarded once.
    const amen = await send(member, 'post', `/api/gatherings/${e.id}/amen`);
    expect(amen.status).toBe(200);
    expect(amen.body.room.me).toMatchObject({ counted: true, amen: true });
    expect(await prisma.tokenEntry.count({ where: { reason: 'GATHERING_PRESENCE' } })).toBe(1);
    await send(member, 'post', `/api/gatherings/${e.id}/amen`);
    expect(await prisma.tokenEntry.count({ where: { reason: 'GATHERING_PRESENCE' } })).toBe(1);
  });

  it('too little time is not presence, even with an Amen; a reaction can be the one thing instead', async () => {
    const { member, helper, e } = await room();
    await send(member, 'post', `/api/gatherings/${e.id}/here`);
    await send(member, 'post', `/api/gatherings/${e.id}/amen`);
    expect(await prisma.tokenEntry.count({ where: { reason: 'GATHERING_PRESENCE' } })).toBe(0);
    // Another member stays long enough and reacts.
    await send(helper, 'post', `/api/gatherings/${e.id}/here`);
    await prisma.gatheringPresence.updateMany({ where: { eventId: e.id, personId: helper.person.id }, data: { minutes: 35 } });
    expect((await send(helper, 'post', `/api/gatherings/${e.id}/reactions`, { kind: 'FIRE' })).status).toBe(400);
    expect((await send(helper, 'post', `/api/gatherings/${e.id}/reactions`, { kind: 'AMEN' })).status).toBe(201);
    expect(await prisma.tokenEntry.count({ where: { reason: 'GATHERING_PRESENCE', personId: helper.person.id } })).toBe(1);
    // Not twice in one second.
    expect((await send(helper, 'post', `/api/gatherings/${e.id}/reactions`, { kind: 'GLORY' })).body.code).toBe('TOO_FAST');
  });

  it('reactions are counted for everyone; comments are one stream and a leader can remove any', async () => {
    const { founder, helper, member, e } = await room();
    await send(member, 'post', `/api/gatherings/${e.id}/reactions`, { kind: 'POWER' });
    await send(helper, 'post', `/api/gatherings/${e.id}/reactions`, { kind: 'POWER' });
    const posted = await send(member, 'post', `/api/gatherings/${e.id}/comments`, { body: 'Amen! Planted by the rivers 🙌' });
    expect(posted.status).toBe(201);
    expect((await send(member, 'post', `/api/gatherings/${e.id}/comments`, { body: '   ' })).body.code).toBe('EMPTY');
    const view = (await helper.agent.get(`/api/gatherings/${e.id}`)).body.room;
    expect(view.reactions).toMatchObject({ POWER: 2, AMEN: 0 });
    expect(view.recentReactions).toHaveLength(2);
    expect(view.comments.map((c: { body: string }) => c.body)).toEqual(['Amen! Planted by the rivers 🙌']);
    const id = view.comments[0].id;
    // Another plain member cannot remove it; a leader of the day can; so can the central admin.
    const other = await signedIn('Other', { communityId: (await prisma.assemblyEvent.findUniqueOrThrow({ where: { id: e.id } })).communityId });
    expect((await send(other, 'delete', `/api/gatherings/${e.id}/comments/${id}`)).status).toBe(403);
    expect((await send(helper, 'delete', `/api/gatherings/${e.id}/comments/${id}`)).body.room.comments).toHaveLength(0);
    await send(member, 'post', `/api/gatherings/${e.id}/comments`, { body: 'Hello again' }).catch(() => {});
    void founder;
  });

  it('a room still open 30 minutes after its planned end closes by itself', async () => {
    const { c } = await room();
    const { closeStaleRooms } = await import('../lib/gatheringRoom');
    const old = await gathering(c.id, new Date(Date.now() - 3 * HOUR));
    await prisma.assemblyEvent.update({ where: { id: old.id }, data: { gatheringMessageId: `msg-${n++}` } });
    expect(await closeStaleRooms()).toBe(1);
    expect((await prisma.assemblyEvent.findUniqueOrThrow({ where: { id: old.id } })).closedAt).toBeTruthy();
    expect(await closeStaleRooms()).toBe(0);
  });
});

describe('The live queue, the moderator and the paused person', () => {
  async function queueRoom() {
    const c = await prisma.community.create({ data: { name: `HQ ${n++}` } });
    const from = new Date('2026-11-01T00:00:00Z');
    await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', tokensStartAt: from, headquartersCommunityId: c.id } as any, update: { tokensStartAt: from, headquartersCommunityId: c.id } });
    const founder = await signedIn('Founder', { admin: true });
    const helper = await signedIn('Day leader', { communityId: c.id });
    const a = await signedIn('Anna', { communityId: c.id });
    const b = await signedIn('Ben', { communityId: c.id });
    const e = await gathering(c.id, new Date(Date.now() - 40 * MIN));
    await prisma.gatheringLeader.create({ data: { eventId: e.id, personId: helper.person.id, role: 'HELPER' } });
    const url = `/api/gatherings/${e.id}`;
    const queue = async (who: Who) => (await who.agent.get(url)).body.room.queue;
    return { c, founder, helper, a, b, e, url, queue };
  }

  it("a member's parts stay together as one place; the founder's and leaders' items are never joined; three parts at most", async () => {
    const { c, founder, helper, a, b, url } = await queueRoom();
    await send(a, 'post', `${url}/sharings`, { en: clip(c.id) });
    await send(b, 'post', `${url}/sharings`, { fr: clip(c.id) });
    await send(a, 'post', `${url}/sharings`, { en: clip(c.id, 60_000) });
    await send(a, 'post', `${url}/sharings`, { en: clip(c.id, 70_000) });
    expect((await send(a, 'post', `${url}/sharings`, { en: clip(c.id) })).body.code).toBe('TOO_MANY');
    await send(founder, 'post', `${url}/sharings`, { en: clip(c.id, 30_000) });
    await send(founder, 'post', `${url}/sharings`, { en: clip(c.id, 40_000) });
    await send(helper, 'post', `${url}/sharings`, { en: clip(c.id, 20_000) });
    const rows = await prisma.gatheringSharing.findMany({ orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], select: { person: { select: { name: true } }, position: true } });
    const by = (who: string) => rows.filter((r) => r.person.name.startsWith(who)).map((r) => r.position);
    expect(new Set(by('Anna')).size).toBe(1);
    expect(by('Anna')).toHaveLength(3);
    expect(new Set(by('Founder')).size).toBe(2);
    expect(by('Day leader')).toHaveLength(1);
  });

  it('every listener hears the same voice at the same moment; the queue moves on by itself; unplayed voices are marked', async () => {
    const { c, founder, a, b, e, url, queue } = await queueRoom();
    await send(a, 'post', `${url}/sharings`, { en: clip(c.id, 100_000), fr: clip(c.id, 90_000) });
    await send(b, 'post', `${url}/sharings`, { fr: clip(c.id, 80_000) });
    // Nothing plays until the leaders open the sharings.
    await send(founder, 'put', `${url}/step`, { step: 'MEDITATE' });
    expect((await queue(a)).heads).toEqual({ en: null, fr: null });
    await send(founder, 'put', `${url}/step`, { step: 'SHARING' });
    const first = await queue(b);
    expect(first.heads.en).toMatchObject({ name: expect.stringContaining('Anna'), durationMs: 100_000 });
    expect(first.heads.fr).toMatchObject({ name: expect.stringContaining('Anna'), durationMs: 90_000 });
    // Two phones asking see the very same start.
    expect((await queue(a)).heads.en.startedAt).toBe(first.heads.en.startedAt);
    // Anna's English ends: the English list has no one else (Ben spoke French), the French list goes to Ben.
    await prisma.gatheringPlayhead.updateMany({ where: { eventId: e.id }, data: { endsAt: new Date(Date.now() - 1000) } });
    const next = await queue(a);
    expect(next.heads.en).toBeNull();
    expect(next.heads.fr).toMatchObject({ name: expect.stringContaining('Ben'), durationMs: 80_000 });
    const anna = next.items.find((i: { name: string }) => i.name.startsWith('Anna'));
    expect(anna).toMatchObject({ playedEn: true, playedFr: true });
    expect(next.items.find((i: { name: string }) => i.name.startsWith('Ben'))).toMatchObject({ playedFr: false, playingFr: true });
    // The closing word stops everything.
    await send(founder, 'post', `${url}/words`, { kind: 'CLOSING', en: clip(c.id) });
    expect((await queue(a)).heads).toEqual({ en: null, fr: null });
  });

  it('a leader adds light or a correction to a sharing: it plays right after it, in its own place; a word plays now or next', async () => {
    const { c, founder, helper, a, b, url, queue } = await queueRoom();
    await send(a, 'post', `${url}/sharings`, { en: clip(c.id, 100_000) });
    await send(b, 'post', `${url}/sharings`, { en: clip(c.id, 100_000) });
    const [annaId, benId] = (await queue(a)).items.map((i: { id: string }) => i.id);
    expect((await send(founder, 'post', `${url}/words`, { kind: 'LIGHT', en: clip(c.id, 50_000) })).body.code).toBe('NO_TARGET');
    expect((await send(a, 'post', `${url}/words`, { kind: 'LIGHT', en: clip(c.id), targetSharingId: annaId })).status).toBe(403);
    await send(founder, 'post', `${url}/words`, { kind: 'LIGHT', en: clip(c.id, 50_000), fr: clip(c.id, 45_000), targetSharingId: annaId });
    await send(helper, 'post', `${url}/words`, { kind: 'CORRECTION', en: clip(c.id, 30_000), targetSharingId: benId });
    const items = (await queue(b)).items;
    expect(items.map((i: { kind: string; name: string }) => `${i.kind}:${i.name.split(' ')[0]}`)).toEqual(['SHARING:Anna', 'LIGHT:Founder', 'SHARING:Ben', 'CORRECTION:Day']);
    expect(items[1]).toMatchObject({ targetId: annaId, fr: { durationMs: 45_000 } });
    // "My word" plays at once for everyone, two seconds from now; the line goes on afterwards.
    const word = await send(founder, 'post', `${url}/words`, { kind: 'WORD', en: clip(c.id, 20_000) });
    const head = word.body.room.queue.heads.en;
    expect(head).toMatchObject({ kind: 'WORD', durationMs: 20_000 });
    expect(new Date(head.startedAt).getTime() - Date.now()).toBeGreaterThan(500);
    // "Play next" on Ben's sharing puts it first in the line.
    await send(founder, 'put', `${url}/step`, { step: 'SHARING' });
    await prisma.gatheringPlayhead.deleteMany({});
    await send(founder, 'post', `${url}/queue/play`, { type: 'SHARING', id: benId, mode: 'next' });
    const after = (await queue(a)).heads.en;
    expect(after.name).toContain('Ben');
  });

  it('a leader moves a sharing up or down the line; a member cannot', async () => {
    const { c, helper, a, b, url, queue } = await queueRoom();
    await send(a, 'post', `${url}/sharings`, { en: clip(c.id) });
    await send(b, 'post', `${url}/sharings`, { en: clip(c.id) });
    const [annaId, benId] = (await queue(a)).items.map((i: { id: string }) => i.id);
    expect((await send(a, 'post', `${url}/sharings/${benId}/move`, { dir: 'up' })).status).toBe(403);
    await send(helper, 'post', `${url}/sharings/${benId}/move`, { dir: 'up' });
    expect((await queue(a)).items.map((i: { id: string }) => i.id)).toEqual([benId, annaId]);
    await send(helper, 'post', `${url}/sharings/${benId}/move`, { dir: 'up' });
    expect((await queue(a)).items.map((i: { id: string }) => i.id)).toEqual([benId, annaId]);
    await send(helper, 'post', `${url}/sharings/${benId}/move`, { dir: 'down' });
    expect((await queue(a)).items.map((i: { id: string }) => i.id)).toEqual([annaId, benId]);
  });

  it('muting a voice: it stops for everyone and is hidden from others, the author still sees it, a leader can bring it back; the person is told only if the leader chooses', async () => {
    const { c, founder, helper, a, b, url, queue } = await queueRoom();
    await send(a, 'post', `${url}/sharings`, { en: clip(c.id, 100_000) });
    await send(founder, 'put', `${url}/step`, { step: 'SHARING' });
    const annaId = (await queue(b)).items[0].id;
    expect((await queue(b)).heads.en).not.toBeNull();
    expect((await send(b, 'post', `${url}/mute`, { type: 'SHARING', id: annaId, muted: true })).status).toBe(403);
    expect((await send(helper, 'post', `${url}/mute`, { type: 'SHARING', id: annaId, muted: true, tell: false })).status).toBe(200);
    expect((await queue(b)).items).toHaveLength(0);
    expect((await queue(b)).heads.en).toBeNull();
    const own = (await queue(a)).items;
    expect(own).toHaveLength(1);
    expect(own[0].muted).toBe(false);
    expect((await queue(helper)).items[0].muted).toBe(true);
    expect((await a.agent.get(`${url}/sharings/${annaId}/url?lang=en`)).status).toBe(200);
    expect((await b.agent.get(`${url}/sharings/${annaId}/url?lang=en`)).status).toBe(404);
    expect((await b.agent.get(url)).body.sharings).toHaveLength(0);
    await send(helper, 'post', `${url}/mute`, { type: 'SHARING', id: annaId, muted: false });
    expect((await queue(b)).items).toHaveLength(1);
    expect((await queue(b)).heads.en).not.toBeNull();
  });

  it('the central admin and the day\'s leaders pause a member (a leader only by the central admin); told: they cannot take part; not told: what they send is kept but only they see it; lifting brings it back', async () => {
    const { c, founder, helper, a, b, e, url, queue } = await queueRoom();
    const aid = a.person.id;
    expect((await send(b, 'post', `${url}/suspend`, { personId: aid, scope: 'ROOM' })).status).toBe(403);
    expect((await send(helper, 'post', `${url}/suspend`, { personId: helper.person.id, scope: 'ROOM' })).status).toBe(400);
    expect((await send(helper, 'post', `${url}/suspend`, { personId: founder.person.id, scope: 'ROOM' })).status).toBe(400);
    expect((await send(founder, 'post', `${url}/suspend`, { personId: founder.person.id, scope: 'ROOM' })).status).toBe(400);
    // A day's leader can pause a member; a member cannot pause anyone; a leader can only be paused by the central admin.
    expect((await send(founder, 'post', `${url}/suspend`, { personId: helper.person.id, scope: 'ROOM' })).status).toBe(200);
    expect((await send(helper, 'post', `${url}/suspend`, { personId: b.person.id, scope: 'ROOM' })).status).toBe(200);
    await send(founder, 'post', `${url}/suspend/lift`, { personId: helper.person.id });
    await send(helper, 'post', `${url}/suspend/lift`, { personId: b.person.id });
    const otherLeader = await signedIn('Other leader', { communityId: c.id });
    await prisma.gatheringLeader.create({ data: { eventId: e.id, personId: otherLeader.person.id, role: 'HELPER' } });
    expect((await send(helper, 'post', `${url}/suspend`, { personId: otherLeader.person.id, scope: 'ROOM' })).status).toBe(403);
    // Told.
    expect((await send(founder, 'post', `${url}/suspend`, { personId: aid, scope: 'ROOM', tell: true })).status).toBe(200);
    expect((await send(a, 'post', `${url}/comments`, { body: 'hello' })).body.code).toBe('SUSPENDED');
    expect((await send(a, 'post', `${url}/reactions`, { kind: 'AMEN' })).body.code).toBe('SUSPENDED');
    expect((await send(a, 'post', `${url}/sharings`, { en: clip(c.id) })).body.code).toBe('SUSPENDED');
    expect((await a.agent.get(url)).body.room.me.suspended).toBe(true);
    expect((await queue(founder)).suspended).toHaveLength(1);
    // A paused person is not rewarded for the room.
    await prisma.gatheringPresence.create({ data: { eventId: e.id, personId: aid, startAt: new Date(), minutes: 40, amenAt: new Date() } });
    const { presenceEligible } = await import('../lib/gatherings');
    expect(await presenceEligible(await prisma.gatheringPresence.findFirstOrThrow({ where: { eventId: e.id, personId: aid } }))).toBe(false);
    // Lifted, then paused without telling.
    await send(founder, 'post', `${url}/suspend/lift`, { personId: aid });
    expect(await presenceEligible(await prisma.gatheringPresence.findFirstOrThrow({ where: { eventId: e.id, personId: aid } }))).toBe(true);
    expect((await send(a, 'post', `${url}/comments`, { body: 'back again' })).status).toBe(201);
    await prisma.gatheringComment.updateMany({ data: { createdAt: new Date(Date.now() - 60_000) } });
    await send(founder, 'post', `${url}/suspend`, { personId: aid, scope: 'DAY', tell: false });
    expect((await send(a, 'post', `${url}/comments`, { body: 'quietly hidden' })).status).toBe(201);
    await send(a, 'post', `${url}/sharings`, { en: clip(c.id) });
    expect((await a.agent.get(url)).body.room.me.suspended).toBe(false);
    expect((await a.agent.get(url)).body.room.comments.map((x: { body: string }) => x.body)).toContain('quietly hidden');
    expect((await b.agent.get(url)).body.room.comments.map((x: { body: string }) => x.body)).not.toContain('quietly hidden');
    expect((await queue(b)).items).toHaveLength(0);
    expect((await queue(helper)).items[0].paused).toBe(true);
    await send(founder, 'post', `${url}/suspend/lift`, { personId: aid });
    expect((await queue(b)).items).toHaveLength(1);
  });
  it('the public page shows the room read-only: reactions, comments by photo and words only, the closing word; not a paused person\'s comments', async () => {
    const { c, founder, a, b, e, url } = await queueRoom();
    await send(a, 'post', `${url}/comments`, { body: 'Amen from Anna' });
    await send(b, 'post', `${url}/reactions`, { kind: 'POWER' });
    await prisma.gatheringComment.updateMany({ data: { createdAt: new Date(Date.now() - 60_000) } });
    await send(founder, 'post', `${url}/suspend`, { personId: b.person.id, scope: 'ROOM' });
    await prisma.gatheringComment.create({ data: { eventId: e.id, personId: b.person.id, body: 'hidden from visitors' } });
    await send(founder, 'post', `${url}/words`, { kind: 'CLOSING', en: clip(c.id, 60_000), note: 'Go in peace.' });
    const res = await request(app).get(`/api/public/gatherings/${e.id}`);
    expect(res.status).toBe(200);
    expect(res.body.room.reactions.POWER).toBe(1);
    expect(res.body.room.comments.map((x: { body: string }) => x.body)).toEqual(['Amen from Anna']);
    expect(Object.keys(res.body.room.comments[0]).sort()).toEqual(['body', 'createdAt', 'id', 'photo']);
    expect(res.body.room.closingWord).toMatchObject({ note: 'Go in peace.', en: { durationMs: 60_000 }, fr: null });
    expect(JSON.stringify(res.body.room)).not.toContain(a.person.id);
    const audio = await request(app).get(`/api/public/gatherings/${e.id}/audio?what=closing-en&id=${res.body.room.closingWord.id}`);
    expect(audio.status).toBe(200);
  });
  it('a visitor follows the founder\'s voice live (named, with its recording) but a member\'s only as a photo: no name, no recording', async () => {
    const { c, founder, a, e, url } = await queueRoom();
    await send(a, 'post', `${url}/sharings`, { en: clip(c.id, 100_000) });
    await send(founder, 'put', `${url}/step`, { step: 'SHARING' });
    const member = (await request(app).get(`/api/public/gatherings/${e.id}`)).body.room;
    expect(member.playing.en).toMatchObject({ isFounder: false, name: null });
    expect(JSON.stringify(member)).not.toContain('Anna');
    expect((await request(app).get(`/api/public/gatherings/${e.id}/audio?what=live-en&id=${member.playing.en.id}`)).status).toBe(404);
    // The founder's word plays live: a visitor can follow it.
    const word = await send(founder, 'post', `${url}/words`, { kind: 'WORD', en: clip(c.id, 30_000) });
    const live = (await request(app).get(`/api/public/gatherings/${e.id}`)).body.room;
    expect(live.playing.en).toMatchObject({ isFounder: true, name: expect.stringContaining('Founder') });
    expect((await request(app).get(`/api/public/gatherings/${e.id}/audio?what=live-en&id=${live.playing.en.id}`)).status).toBe(200);
    void word;
  });
  it('a reaction goes to what the person is hearing: a voice, the closing word, or the whole room; each voice shows its own counts', async () => {
    const { c, founder, a, b, e, url, queue } = await queueRoom();
    await send(a, 'post', `${url}/sharings`, { en: clip(c.id, 100_000) });
    const annaId = (await queue(b)).items[0].id;
    // To Anna's sharing (twice, by two people), to the whole room (nothing given), to a voice of another room (refused).
    expect((await send(b, 'post', `${url}/reactions`, { kind: 'AMEN', target: { type: 'SHARING', id: annaId } })).status).toBe(201);
    await prisma.gatheringReaction.updateMany({ data: { createdAt: new Date(Date.now() - 60_000) } });
    expect((await send(b, 'post', `${url}/reactions`, { kind: 'POWER', target: { type: 'SHARING', id: annaId } })).status).toBe(201);
    expect((await send(founder, 'post', `${url}/reactions`, { kind: 'AMEN', target: { type: 'SHARING', id: annaId } })).status).toBe(201);
    await prisma.gatheringReaction.updateMany({ data: { createdAt: new Date(Date.now() - 60_000) } });
    expect((await send(b, 'post', `${url}/reactions`, { kind: 'LOVE' })).status).toBe(201);
    await prisma.gatheringReaction.updateMany({ data: { createdAt: new Date(Date.now() - 60_000) } });
    expect((await send(b, 'post', `${url}/reactions`, { kind: 'AMEN', target: { type: 'SHARING', id: 'not-a-voice' } })).body.code).toBe('NO_TARGET');
    const mine = (await queue(a)).items[0];
    expect(mine.reactions).toEqual({ AMEN: 2, POWER: 1, GLORY: 0, LOVE: 0 });
    // What each person gave shows lit for them only.
    expect(mine.myReactions).toEqual([]);
    expect((await queue(b)).items[0].myReactions.sort()).toEqual(['AMEN', 'POWER']);
    // A prayed-together recording can be reacted to as well.
    const round = await prisma.prayerRound.create({ data: { eventId: e.id, plannedMs: 60_000, startedAt: new Date(Date.now() - 20 * MIN), endedAt: new Date(Date.now() - 19 * MIN) } });
    await prisma.gatheringReaction.updateMany({ data: { createdAt: new Date(Date.now() - 60_000) } });
    expect((await send(b, 'post', `${url}/reactions`, { kind: 'GLORY', target: { type: 'ROUND', id: round.id } })).status).toBe(201);
    const seenRound = (await a.agent.get(url)).body.rounds[0];
    expect(seenRound.reactions).toEqual({ AMEN: 0, POWER: 0, GLORY: 1, LOVE: 0 });
    expect(seenRound.myReactions).toEqual([]);
    expect((await b.agent.get(url)).body.rounds[0].myReactions).toEqual(['GLORY']);
    // The room still counts everything (the whole room's total).
    expect((await b.agent.get(url)).body.room.reactions).toMatchObject({ AMEN: 2, POWER: 1, LOVE: 1 });
    // The closing word has its own counts.
    const closing = await send(founder, 'post', `${url}/words`, { kind: 'CLOSING', en: clip(c.id, 60_000) });
    const wordId = closing.body.room.closingWord.id;
    await prisma.gatheringReaction.updateMany({ data: { createdAt: new Date(Date.now() - 60_000) } });
    await send(a, 'post', `${url}/reactions`, { kind: 'GLORY', target: { type: 'WORD', id: wordId } });
    expect((await a.agent.get(url)).body.room.closingWord.reactions).toEqual({ AMEN: 0, POWER: 0, GLORY: 1, LOVE: 0 });
    expect((await a.agent.get(url)).body.room.closingWord.myReactions).toEqual(['GLORY']);
    void e;
  });
});

describe('The leader runs the evening', () => {
  async function evening(startedMinutesAgo = 10) {
    const c = await prisma.community.create({ data: { name: `HQ ${n++}` } });
    const founder = await signedIn('Founder', { admin: true });
    const helper = await signedIn('Day leader', { communityId: c.id });
    const member = await signedIn('Member', { communityId: c.id });
    // Nothing opened yet: the room is a quiet welcome.
    const e = await gathering(c.id, new Date(Date.now() - startedMinutesAgo * MIN), { contributionsOpenedAt: null, topicsOpenedAt: null, gatheringKind: 'PRAYER', title: 'Group prayer', topicsOn: true });
    await prisma.gatheringLeader.create({ data: { eventId: e.id, personId: helper.person.id, role: 'HELPER' } });
    return { c, founder, helper, member, e, url: `/api/gatherings/${e.id}` };
  }

  it('the welcome and the meditation instruction are the leader\'s to record; they are heard in their own player, not in the line of voices', async () => {
    const { c, founder, member, url } = await evening();
    expect((await send(member, 'post', `${url}/words`, { kind: 'WELCOME', en: clip(c.id) })).status).toBe(403);
    const first = await send(founder, 'post', `${url}/words`, { kind: 'WELCOME', en: clip(c.id, 100_000), fr: clip(c.id, 100_000) });
    expect(first.status, JSON.stringify(first.body)).toBeLessThan(300);
    await send(founder, 'post', `${url}/words`, { kind: 'GUIDE', en: clip(c.id, 30_000) });
    const room = (await member.agent.get(url)).body.room;
    expect(room.welcome).toMatchObject({ kind: 'WELCOME', en: { durationMs: 100_000 } });
    expect(room.guide).toMatchObject({ kind: 'GUIDE' });
    // Neither of them is a word in the line, nor the leader's contribution.
    expect(room.queue.items).toHaveLength(0);
    expect(room.myWord).toBeNull();
    expect((await member.agent.get(`${url}/words/${room.welcome.id}/url?lang=en`)).status).toBe(200);
  });

  it('the Headquarters room lists directions and teachings first to last, numbered only when there are several of a kind', async () => {
    const { c, founder, member, url } = await evening();
    // Not the Headquarters room: the ordered words are refused (the other groups keep the room as it is).
    expect((await send(founder, 'post', `${url}/words`, { kind: 'DIRECTION', en: clip(c.id, 15_000) })).status).toBe(403);
    expect((await member.agent.get(url)).body.room).toMatchObject({ ordered: false, leaderWords: [] });
    await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', headquartersCommunityId: c.id } as any, update: { headquartersCommunityId: c.id } });
    expect((await send(member, 'post', `${url}/words`, { kind: 'DIRECTION', en: clip(c.id, 15_000) })).status).toBe(403);
    await send(founder, 'post', `${url}/words`, { kind: 'DIRECTION', en: clip(c.id, 15_000) });
    const one = (await member.agent.get(url)).body.room;
    expect(one.ordered).toBe(true);
    expect(one.leaderWords).toHaveLength(1);
    expect(one.leaderWords[0]).toMatchObject({ kind: 'DIRECTION', seq: 1, of: 1 });
    await send(founder, 'post', `${url}/words`, { kind: 'DIRECTION', en: clip(c.id, 12_000) });
    await send(founder, 'post', `${url}/words`, { kind: 'TEACHING', fr: clip(c.id, 90_000) });
    // A teaching with written words only is allowed too.
    const written = await send(founder, 'post', `${url}/words`, { kind: 'TEACHING', note: 'Part two, in words.' });
    expect(written.status, JSON.stringify(written.body)).toBeLessThan(300);
    const room = (await member.agent.get(url)).body.room;
    expect(room.leaderWords.map((w: { kind: string; seq: number; of: number }) => `${w.kind}:${w.seq}/${w.of}`)).toEqual(['DIRECTION:1/2', 'DIRECTION:2/2', 'TEACHING:1/2', 'TEACHING:2/2']);
    // They are not in the line of voices, and the leader's own "word" stays empty.
    expect(room.queue.items).toHaveLength(0);
    expect(room.myWord).toBeNull();
    expect((await member.agent.get(`${url}/words/${room.leaderWords[0].id}/url?lang=en`)).status).toBe(200);
  });

  it('the call for prayer topics takes the Headquarters room to the Prayer topics step and opens the topics; it is listed in order', async () => {
    const { c, founder, member, url } = await evening();
    // Not the Headquarters room: refused, and the step cannot be chosen.
    expect((await send(founder, 'post', `${url}/words`, { kind: 'PRAYER_CALL', en: clip(c.id, 10_000) })).status).toBe(403);
    expect((await send(founder, 'put', `${url}/step`, { step: 'TOPICS' })).status).toBe(403);
    await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', headquartersCommunityId: c.id } as any, update: { headquartersCommunityId: c.id } });
    await prisma.assemblyEvent.update({ where: { id: (await prisma.assemblyEvent.findFirstOrThrow({ where: { communityId: c.id } })).id }, data: { topicsOpenedAt: null } });
    expect((await member.agent.get(url)).body.room).toMatchObject({ topicsOpen: false });
    expect((await send(member, 'post', `${url}/topics`, { text: 'Too early' })).status).toBe(409);
    await send(founder, 'post', `${url}/words`, { kind: 'DIRECTION', en: clip(c.id, 10_000) });
    const call = await send(founder, 'post', `${url}/words`, { kind: 'PRAYER_CALL', en: clip(c.id, 10_000) });
    expect(call.status, JSON.stringify(call.body)).toBeLessThan(300);
    const room = (await member.agent.get(url)).body.room;
    expect(room.step).toBe('TOPICS');
    expect(room.topicsOpen).toBe(true);
    expect(room.leaderWords.map((w: { kind: string; seq: number; of: number }) => `${w.kind}:${w.seq}/${w.of}`)).toEqual(['DIRECTION:1/1', 'PRAYER_CALL:1/1']);
    expect(room.queue.items).toHaveLength(0);
    expect((await send(member, 'post', `${url}/topics`, { text: 'Please pray for my exams' })).status).toBe(201);
    // The leader can also take the room to that step by hand.
    await send(founder, 'put', `${url}/step`, { step: 'SHARING' });
    expect((await send(founder, 'put', `${url}/step`, { step: 'TOPICS' })).status).toBeLessThan(300);
    expect((await member.agent.get(url)).body.room.step).toBe('TOPICS');
  });

  it('the Headquarters room prays 2 minutes every time, and its prayers are numbered in order; other groups choose their minutes', async () => {
    const { c, founder, url, e } = await evening();
    const other = await send(founder, 'post', `${url}/rounds`, { title: 'For Cameroon', minutes: 5 });
    expect(other.status, JSON.stringify(other.body)).toBeLessThan(300);
    expect((await founder.agent.get(url)).body.rounds[0].plannedMs).toBe(5 * MIN);
    await prisma.prayerRound.updateMany({ where: { eventId: e.id }, data: { endedAt: new Date() } });
    await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', headquartersCommunityId: c.id } as any, update: { headquartersCommunityId: c.id } });
    expect((await send(founder, 'post', `${url}/rounds`, { title: 'For the nations', minutes: 5 })).status).toBeLessThan(300);
    const rounds = (await founder.agent.get(url)).body.rounds;
    expect(rounds.map((r: { number: number; plannedMs: number }) => [r.number, r.plannedMs])).toEqual([[1, 5 * MIN], [2, 2 * MIN]]);
  });

  it('the Headquarters room sends no phone alert to people on the screen: the prayer alert goes only to those outside the room; opening sharing or topics sends none', async () => {
    const { c, founder, member, e, url } = await evening();
    const outside = await signedIn('Outside', { communityId: c.id });
    await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', headquartersCommunityId: c.id } as any, update: { headquartersCommunityId: c.id } });
    const push = await import('../lib/push');
    const sent: string[][] = [];
    vi.spyOn(push, 'pushToPersons').mockImplementation(async (ids: string[]) => {
      sent.push(ids);
      return undefined as never;
    });
    // The member has the room open; the other does not.
    await prisma.gatheringPresence.create({ data: { eventId: e.id, personId: member.person.id, minutes: 3, lastPingAt: new Date() } });
    await send(founder, 'put', `${url}/step`, { step: 'SHARING' });
    await send(founder, 'put', `${url}/topics/open`, { open: true });
    await new Promise((r) => setTimeout(r, 300));
    expect(sent.flat()).toEqual([]);
    expect((await send(founder, 'post', `${url}/rounds`, { title: 'For the nations', minutes: 2 })).status).toBeLessThan(300);
    await vi.waitFor(() => expect(sent.flat()).toContain(outside.person.id));
    expect(sent.flat()).not.toContain(member.person.id);
    vi.restoreAllMocks();
  });

  it('the Headquarters room tells who just joined (first names, a few, then "and N more") and gives each person their own name for the private welcome', async () => {
    const { c, member, helper, e, url } = await evening();
    await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', headquartersCommunityId: c.id } as any, update: { headquartersCommunityId: c.id } });
    const others = [await signedIn('Joseph Kamga', { communityId: c.id }), await signedIn('Marie Biya', { communityId: c.id }), await signedIn('Paul Ndi', { communityId: c.id })];
    for (const o of others) await prisma.gatheringPresence.create({ data: { eventId: e.id, personId: o.person.id, minutes: 1, lastPingAt: new Date() } });
    const room = (await member.agent.get(url)).body.room;
    expect(room.meName).toMatch(/^Member/);
    expect(room.recentJoins.more).toBe(1);
    expect(room.recentJoins.names).toHaveLength(2);
    expect(['Joseph', 'Marie', 'Paul']).toEqual(expect.arrayContaining(room.recentJoins.names));
    // Joined long ago: no longer shown.
    await prisma.gatheringPresence.updateMany({ where: { eventId: e.id }, data: { createdAt: new Date(Date.now() - 10 * MIN) } });
    expect((await helper.agent.get(url)).body.room.recentJoins).toBeNull();
  });

  it('starts as a quiet welcome; members cannot contribute or give prayer requests until the leader opens them', async () => {
    const { c, founder, member, e, url } = await evening();
    const view = (await member.agent.get(url)).body;
    expect(view.room.step).toBe('WELCOME');
    expect(view.room).toMatchObject({ contributionsOpen: false, topicsOpen: false, meditationEndsAt: null });
    expect(view.sharingOpen).toBe(false);
    expect((await send(member, 'post', `${url}/sharings`, { en: clip(c.id) })).body.code).toBe('NOT_OPEN');
    expect((await send(member, 'post', `${url}/topics`, { text: 'Healing' })).body.code).toBe('TOPICS_OFF');
    // The leader can always contribute (his own word first), and always give prayer points.
    expect((await send(founder, 'post', `${url}/sharings`, { en: clip(c.id) })).status).toBe(201);
    expect((await (await founder.agent.get(url)).body).sharingOpen).toBe(true);
    void e;
  });

  it('"Open contributions" lets members share, from then on; "Open prayer requests" lets them give requests, and can be closed again', async () => {
    const { c, helper, member, url } = await evening();
    expect((await send(member, 'put', `${url}/step`, { step: 'SHARING' })).status).toBe(403);
    const opened = await send(helper, 'put', `${url}/step`, { step: 'SHARING' });
    expect(opened.body.room).toMatchObject({ step: 'SHARING', contributionsOpen: true });
    expect((await send(member, 'post', `${url}/sharings`, { en: clip(c.id) })).status).toBe(201);
    // They stay open when the leader moves on to the prayer.
    await send(helper, 'put', `${url}/step`, { step: 'PRAYER' });
    expect((await member.agent.get(url)).body.room.contributionsOpen).toBe(true);
    expect((await send(member, 'put', `${url}/topics/open`, { open: true })).status).toBe(403);
    const topics = await send(helper, 'put', `${url}/topics/open`, { open: true });
    expect(topics.body.room.topicsOpen).toBe(true);
    expect((await send(member, 'post', `${url}/topics`, { text: 'Healing for my mother' })).status).toBe(201);
    await send(helper, 'put', `${url}/topics/open`, { open: false });
    expect((await send(member, 'post', `${url}/topics`, { text: 'Another' })).body.code).toBe('TOPICS_OFF');
  });

  it('the meditation has a countdown the leader sets and changes; at zero nothing moves by itself; only leaders can change it', async () => {
    const { helper, member, e, url } = await evening();
    expect((await send(member, 'post', `${url}/meditation`, { minutes: 20 })).status).toBe(403);
    expect((await send(helper, 'post', `${url}/meditation`, { minutes: 0 })).body.code).toBe('BAD_MINUTES');
    const started = await send(helper, 'post', `${url}/meditation`, { minutes: 20 });
    expect(started.body.room.step).toBe('MEDITATE');
    const ends = () => prisma.assemblyEvent.findUniqueOrThrow({ where: { id: e.id } }).then((x) => x.meditationEndsAt!.getTime());
    const first = await ends();
    expect(Math.abs(first - (Date.now() + 20 * MIN))).toBeLessThan(5000);
    await send(helper, 'post', `${url}/meditation/adjust`, { delta: 5 });
    expect(await ends()).toBe(first + 5 * MIN);
    await send(helper, 'post', `${url}/meditation/adjust`, { delta: -10 });
    expect(await ends()).toBe(first - 5 * MIN);
    expect((await send(member, 'post', `${url}/meditation/adjust`, { delta: 5 })).status).toBe(403);
    // Time is up (the leader's own "finish now"): the room stays on the meditation, contributions stay closed.
    await send(helper, 'post', `${url}/meditation/finish`);
    const after = (await member.agent.get(url)).body.room;
    expect(after).toMatchObject({ step: 'MEDITATE', contributionsOpen: false });
    expect(new Date(after.meditationEndsAt).getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('when the meditation time is up the leaders get a phone alert once; more time earns a new alert; nothing moves by itself', async () => {
    const { helper, founder, e, url } = await evening();
    const { processMeditationAlerts } = await import('../lib/gatheringRoom');
    const push = await import('../lib/push');
    const sent: string[][] = [];
    vi.spyOn(push, 'pushToPersons').mockImplementation(async (ids: string[]) => {
      sent.push(ids);
      return undefined as never;
    });
    await send(helper, 'post', `${url}/meditation`, { minutes: 5 });
    expect(await processMeditationAlerts()).toBe(0);
    await prisma.assemblyEvent.update({ where: { id: e.id }, data: { meditationEndsAt: new Date(Date.now() - 1000) } });
    expect(await processMeditationAlerts()).toBe(1);
    await vi.waitFor(() => expect(sent.flat().sort()).toEqual([helper.person.id, founder.person.id].sort()));
    expect(await processMeditationAlerts()).toBe(0);
    expect((await helper.agent.get(url)).body.room.step).toBe('MEDITATE');
    // Five more minutes, and then the time is up again: another alert.
    await send(helper, 'post', `${url}/meditation/adjust`, { delta: 5 });
    await prisma.assemblyEvent.update({ where: { id: e.id }, data: { meditationEndsAt: new Date(Date.now() - 1000) } });
    expect(await processMeditationAlerts()).toBe(1);
  });

  it('if nobody leads for 20 minutes after the start, the clock takes over (contributions by the clock, as before)', async () => {
    const { c, member, url } = await evening(45);
    const room = (await member.agent.get(url)).body.room;
    expect(room).toMatchObject({ step: 'SHARING', contributionsOpen: true, topicsOpen: true });
    expect((await send(member, 'post', `${url}/sharings`, { en: clip(c.id) })).status).toBe(201);
    // But a leader who has steered the room keeps control, whatever the clock says.
    const led = await evening(45);
    await send(led.helper, 'put', `${led.url}/step`, { step: 'WELCOME' });
    const held = (await led.member.agent.get(led.url)).body.room;
    expect(held).toMatchObject({ step: 'WELCOME', contributionsOpen: false, topicsOpen: false });
  });
});
