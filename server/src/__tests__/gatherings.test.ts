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
    data: { communityId, title: 'Group Bible meditation', titleFr: 'Méditation biblique collective', startsAt, endsAt: new Date(startsAt.getTime() + HOUR), gatheringKind: 'MEDITATION', scriptureRef: 'Psalm 1:1–3', scriptureEn: 'Blessed is the man…', scriptureFr: 'Heureux l’homme…', ...over },
  });
}

const clip = (communityId: string, durationMs = 150_000) => ({ storageKey: generateStorageKey(communityId), mimeType: 'audio/webm', byteSize: 1000, durationMs });

afterEach(() => vi.restoreAllMocks());

describe('Stages and windows', () => {
  it('meditate for 30 minutes, then sharing, then the last 10 minutes closing', () => {
    const s = new Date('2026-12-07T19:00:00Z');
    const e = { startsAt: s, endsAt: new Date(s.getTime() + HOUR) };
    expect(stageOf(e, s.getTime() - MIN)).toBe('BEFORE');
    expect(stageOf(e, s.getTime() + 10 * MIN)).toBe('MEDITATE');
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
    return gathering(c, startsAt, { gatheringKind: 'PRAYER', title: 'Group prayer' });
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
    await send(marie, 'post', `/api/gatherings/${e.id}/topics`, { text: 'A private matter', private: true });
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
    expect(mixed.body.rounds[0].mix).toEqual({ durationMs: 120_000, byteSize: 1000, voices: 1 });
    expect((await paul.agent.get(`/api/gatherings/${e.id}/audio?what=mix&id=${roundId}`)).status).toBe(200);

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

  it('a meditation card has no prayer topics', async () => {
    const c = await prisma.community.create({ data: { name: `HQ ${n++}` } });
    const founder = await signedIn('Founder', { admin: true });
    const e = await gathering(c.id, new Date(Date.now() - 10 * MIN));
    expect((await send(founder, 'post', `/api/gatherings/${e.id}/topics`, { text: 'x' })).body.code).toBe('NOT_PRAYER');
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
    const e = await gathering(c.id, new Date(Date.now() - 20 * MIN), { gatheringKind: 'PRAYER', title: 'Group prayer', directionEn: 'Pray with faith' });
    await prisma.person.update({ where: { id: marie.person.id }, data: { photoStorageKey: `profile-photos/${marie.person.id}/x.jpg` } });
    await send(marie, 'post', `/api/gatherings/${e.id}/presence`, { phase: 'START' });
    await send(marie, 'post', `/api/gatherings/${e.id}/topics`, { text: 'Healing for my mother' });
    await send(marie, 'post', `/api/gatherings/${e.id}/topics`, { text: 'A very private matter', private: true });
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
  });
});
