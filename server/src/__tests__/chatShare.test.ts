import crypto from 'crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { MEMBER_SESSION_COOKIE_NAME } from '../lib/memberAuth';
import { bootstrap } from './testUtils';

// A full assembly chat: a new message makes every open phone ask at once. The messages are read once for all of them, and each person
// still sees exactly what is theirs to see, at once after every change.
const app = createApp();
const asked: (string | undefined)[] = [];
prisma.$use((params, next) => {
  asked.push(`${params.model}.${params.action}`);
  return next(params);
});
let n = 0;

async function member(communityId: string, joinedAt = new Date('2026-01-01')) {
  n += 1;
  const person = await prisma.person.create({ data: { name: `Member ${n}`, whatsappNumber: `+2376580${String(n).padStart(5, '0')}`, profileCompletedAt: new Date() } });
  const account = await prisma.memberAccount.create({ data: { personId: person.id, email: `share${n}@test.local`, passwordHash: 'x' } });
  await prisma.communityMembership.create({ data: { personId: person.id, communityId, joinedAt } });
  const token = `share-${n}`;
  await prisma.memberSession.create({ data: { memberAccountId: account.id, tokenHash: crypto.createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 89 * 86400000) } });
  const agent = request.agent(app);
  const { csrf } = await bootstrap(agent as any);
  const ip = `10.171.0.${n}`;
  const cookie = `${MEMBER_SESSION_COOKIE_NAME}=${token}; csrf_token=${csrf}`;
  return {
    person,
    get: (path: string) => request(app).get(path).set('Cookie', cookie).set('X-Forwarded-For', ip),
    send: (method: 'post' | 'put' | 'delete' | 'patch', path: string, body: object = {}) => request(app)[method](path).set('Cookie', cookie).set('X-CSRF-Token', csrf).set('X-Forwarded-For', ip).send(body),
  };
}
const words = (res: request.Response) => res.body.items.map((m: { body: string }) => m.body);

async function chat(count = 40) {
  // Members from before June see everything; later ones, the last 30 earlier messages.
  await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', newMemberHistoryFrom: new Date('2026-06-01') }, update: { newMemberHistoryFrom: new Date('2026-06-01') } });
  const community = await prisma.community.create({ data: { name: 'Full chat' } });
  const conv = await prisma.conversation.create({ data: { communityId: community.id } });
  const [ada, ben] = [await member(community.id), await member(community.id)];
  await prisma.message.createMany({
    data: Array.from({ length: count }, (_, i) => ({ conversationId: conv.id, senderPersonId: i % 2 ? ada.person.id : ben.person.id, body: `m${i}`, createdAt: new Date(Date.now() - (count - i) * 60_000) })),
  });
  return { community, conv, ada, ben, url: `/api/communities/${community.id}/conversation/messages` };
}

beforeEach(() => void (process.env.ROOM_SHARE = 'on'));
afterEach(() => void (process.env.ROOM_SHARE = 'off'));

describe('a chat open on many phones', () => {
  it('the messages are read once for phones asking together; what is each person\'s own stays right', async () => {
    const { ada, ben, url } = await chat();
    asked.length = 0;
    const [a, b] = await Promise.all([ada.get(url), ben.get(url)]);
    expect(asked.filter((q) => q === 'Message.findMany')).toHaveLength(1);
    expect(words(a)).toEqual(words(b));
    const own = (r: request.Response) => r.body.items.filter((m: { isOwn: boolean }) => m.isOwn).map((m: { body: string }) => Number(m.body.slice(1)) % 2);
    expect(new Set(own(a))).toEqual(new Set([1]));
    expect(new Set(own(b))).toEqual(new Set([0]));
  });

  it('a message, an edit, a reaction and a "delete for me" are seen by the one who made them the next moment', async () => {
    const { ada, ben, url } = await chat(6);
    const last = (await ada.get(url)).body.items.at(-1).id;
    await ben.get(`${url}?after=${last}`);
    expect((await ada.send('post', url, { body: 'New word' })).status).toBe(201);
    expect(words(await ada.get(`${url}?after=${last}`))).toEqual(['New word']);
    expect(words(await ben.get(`${url}?after=${last}`))).toEqual(['New word']);

    const mine = (await ada.get(`${url}?after=${last}`)).body.items[0].id;
    expect((await ben.send('put', `${url}/${mine}/reaction`, { emoji: '🙏' })).status).toBe(200);
    const reactions = async (who: typeof ada) => (await who.get(`${url}?after=${last}`)).body.items[0].reactions;
    expect(await reactions(ben)).toEqual([{ emoji: '🙏', count: 1, mine: true }]);
    expect(await reactions(ada)).toEqual([{ emoji: '🙏', count: 1, mine: false }]);

    // Hidden for Ada only; Ben, asking at the same moment, still has it.
    expect((await ada.send('post', `${url}/${mine}/hide`)).status).toBeLessThan(300);
    const [a, b] = await Promise.all([ada.get(url), ben.get(url)]);
    expect(words(a)).not.toContain('New word');
    expect(words(b)).toContain('New word');
  });

  it('a newcomer sees only the last 30 earlier messages, also when an old member asks at the same moment', async () => {
    const { community, ada, url } = await chat(45);
    const newcomer = await member(community.id, new Date());
    const page = `${url}?limit=50`;
    const [old, fresh] = await Promise.all([ada.get(page), newcomer.get(page)]);
    expect(old.body.items).toHaveLength(45);
    expect(words(fresh)).toEqual(Array.from({ length: 30 }, (_, i) => `m${i + 15}`));
    // Asking from an old message does not open the older ones either.
    const early = old.body.items[2].id;
    const [o2, f2] = await Promise.all([ada.get(`${page}&after=${early}`), newcomer.get(`${page}&after=${early}`)]);
    expect(o2.body.items).toHaveLength(42);
    expect(words(f2)[0]).toBe('m15');
    expect(f2.body.recent).toHaveLength(30);
  });

  it('someone outside the assembly gets nothing, whatever the others are reading', async () => {
    const { ada, url } = await chat(3);
    const other = await prisma.community.create({ data: { name: 'Elsewhere' } });
    const stranger = await member(other.id);
    const [a, s] = await Promise.all([ada.get(url), stranger.get(url)]);
    expect([a.status, s.status]).toEqual([200, 403]);
    expect((await stranger.get(url.replace('/messages', ''))).status).toBe(403);
  });
});
