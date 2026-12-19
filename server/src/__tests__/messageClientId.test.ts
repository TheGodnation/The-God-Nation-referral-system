import { describe, it, expect } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { bootstrap } from './testUtils';

// A message sent twice with the same phone-made ID (the answer to the first try was lost) is saved once.
const app = createApp();
const PASSWORD = 'GoodPass123!';
let n = 0;

async function member(name: string) {
  n += 1;
  const email = `cid${n}@example.com`;
  const person = await prisma.person.create({ data: { name: `${name} ${n}`, whatsappNumber: `+2376640${String(n).padStart(5, '0')}`, profileCompletedAt: new Date() } });
  await prisma.memberAccount.create({ data: { personId: person.id, email, passwordHash: await bcrypt.hash(PASSWORD, 4) } });
  const raw = request.agent(app);
  const ip = `10.191.${Math.floor(n / 256)}.${n % 256}`;
  const wrapped = { get: (p: string) => raw.get(p).set('X-Forwarded-For', ip), post: (p: string) => raw.post(p).set('X-Forwarded-For', ip), agent: raw };
  const { csrf } = await bootstrap(wrapped as any);
  await raw.post('/api/member/auth/login').set('X-Forwarded-For', ip).set('X-CSRF-Token', csrf).send({ email, password: PASSWORD });
  const post = (path: string, body: Record<string, unknown>) => raw.post(path).set('X-Forwarded-For', ip).set('X-CSRF-Token', csrf).send(body);
  return { person, post };
}

describe('Group chat: the same message sent twice is saved once', () => {
  it('returns the message already saved, and keeps different IDs and no ID as separate messages', async () => {
    const a = await member('Sender');
    const community = await prisma.community.create({ data: { name: 'Client id group' } });
    await prisma.communityMembership.create({ data: { personId: a.person.id, communityId: community.id, status: 'ACTIVE' } });
    const url = `/api/communities/${community.id}/conversation/messages`;
    const first = await a.post(url, { body: 'Once only', clientId: 'phone-made-id-0001' });
    const again = await a.post(url, { body: 'Once only', clientId: 'phone-made-id-0001' });
    expect(first.status).toBe(201);
    expect(again.status).toBe(201);
    expect(again.body.id).toBe(first.body.id);
    const other = await a.post(url, { body: 'Another', clientId: 'phone-made-id-0002' });
    const none1 = await a.post(url, { body: 'No id' });
    const none2 = await a.post(url, { body: 'No id' });
    expect(new Set([first.body.id, other.body.id, none1.body.id, none2.body.id]).size).toBe(4);
    const conversation = await prisma.conversation.findUnique({ where: { communityId: community.id } });
    expect(await prisma.message.count({ where: { conversationId: conversation!.id, body: 'Once only' } })).toBe(1);
  });

  it('two sends at the very same moment still give one message', async () => {
    const a = await member('Racer');
    const community = await prisma.community.create({ data: { name: 'Client id race' } });
    await prisma.communityMembership.create({ data: { personId: a.person.id, communityId: community.id, status: 'ACTIVE' } });
    // The chat itself already exists (it is made when the first message is sent; the race tested here is about the message).
    await prisma.conversation.create({ data: { communityId: community.id } });
    const url = `/api/communities/${community.id}/conversation/messages`;
    const [x, y] = await Promise.all([a.post(url, { body: 'Race', clientId: 'phone-made-id-race1' }), a.post(url, { body: 'Race', clientId: 'phone-made-id-race1' })]);
    expect([x.status, y.status]).toEqual([201, 201]);
    expect(x.body.id).toBe(y.body.id);
    const conversation = await prisma.conversation.findUnique({ where: { communityId: community.id } });
    expect(await prisma.message.count({ where: { conversationId: conversation!.id, body: 'Race' } })).toBe(1);
  });

  it('another person using the same ID is a different message', async () => {
    const [a, b] = [await member('One'), await member('Two')];
    const community = await prisma.community.create({ data: { name: 'Client id two' } });
    for (const p of [a, b]) await prisma.communityMembership.create({ data: { personId: p.person.id, communityId: community.id, status: 'ACTIVE' } });
    const url = `/api/communities/${community.id}/conversation/messages`;
    const x = await a.post(url, { body: 'From one', clientId: 'shared-looking-id-1' });
    const y = await b.post(url, { body: 'From two', clientId: 'shared-looking-id-1' });
    expect(x.status).toBe(201);
    expect(y.status).toBe(201);
    expect(x.body.id).not.toBe(y.body.id);
  });

  it('refuses a badly formed ID', async () => {
    const a = await member('Bad');
    const community = await prisma.community.create({ data: { name: 'Client id bad' } });
    await prisma.communityMembership.create({ data: { personId: a.person.id, communityId: community.id, status: 'ACTIVE' } });
    const res = await a.post(`/api/communities/${community.id}/conversation/messages`, { body: 'x', clientId: 'no spaces allowed!' });
    expect(res.status).toBe(400);
  });
});

describe('Private chat: the same message sent twice is saved once', () => {
  it('returns the message already saved', async () => {
    const [m, leader] = [await member('Member'), await member('Leader')];
    const conversation = await prisma.privateConversation.create({ data: { memberPersonId: m.person.id, initiatorPersonId: leader.person.id } });
    const url = `/api/private-messages/conversations/${conversation.id}/messages`;
    const first = await m.post(url, { body: 'Private once', clientId: 'phone-private-id-01' });
    const again = await m.post(url, { body: 'Private once', clientId: 'phone-private-id-01' });
    expect(first.status).toBe(201);
    expect(again.status).toBe(201);
    expect(again.body.id).toBe(first.body.id);
    expect(again.body.isOwn).toBe(true);
    expect(await prisma.privateMessage.count({ where: { conversationId: conversation.id, body: 'Private once' } })).toBe(1);
    const [x, y] = await Promise.all([m.post(url, { body: 'P race', clientId: 'phone-private-id-02' }), m.post(url, { body: 'P race', clientId: 'phone-private-id-02' })]);
    expect(x.body.id).toBe(y.body.id);
    expect(await prisma.privateMessage.count({ where: { conversationId: conversation.id, body: 'P race' } })).toBe(1);
  });
});
