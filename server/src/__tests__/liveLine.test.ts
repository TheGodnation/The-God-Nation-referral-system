import { peekCounts, takeCounts } from '../lib/healthCounters';
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { WebSocket } from 'ws';
import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { attachLiveLine, noteFetched } from '../lib/liveLine';
import { bootstrap } from './testUtils';

// The live line: a signal reaches the people of a chat, and only them, within a moment of a message being written.
const app = createApp();
const PASSWORD = 'GoodPass123!';
let n = 0;
let server: http.Server;
let port = 0;
const sockets: WebSocket[] = [];

beforeAll(async () => {
  server = http.createServer(app);
  attachLiveLine(server);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
afterEach(() => {
  while (sockets.length) sockets.pop()!.terminate();
  delete process.env.LIVE_LINE;
});

async function member(name: string) {
  n += 1;
  const email = `live${n}@example.com`;
  const person = await prisma.person.create({ data: { name: `${name} ${n}`, whatsappNumber: `+2376630${String(n).padStart(5, '0')}`, profileCompletedAt: new Date() } });
  await prisma.memberAccount.create({ data: { personId: person.id, email, passwordHash: await bcrypt.hash(PASSWORD, 4) } });
  const raw = request.agent(app);
  const ip = `10.181.${Math.floor(n / 256)}.${n % 256}`;
  const { csrf, visitorId } = await bootstrap({ get: (p: string) => raw.get(p).set('X-Forwarded-For', ip), post: (p: string) => raw.post(p).set('X-Forwarded-For', ip), agent: raw } as any);
  const res = await raw.post('/api/member/auth/login').set('X-Forwarded-For', ip).set('X-CSRF-Token', csrf).send({ email, password: PASSWORD });
  const login = (res.headers['set-cookie'] as unknown as string[] | undefined)?.map((c) => c.split(';')[0]) ?? [];
  const cookie = [...login, `csrf_token=${csrf}`, `visitor_id=${visitorId}`].join('; ');
  return { person, cookie, csrf };
}

function connect(cookie: string | null, origin?: string) {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  if (origin) headers.origin = origin;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/live`, { headers });
  sockets.push(ws);
  const got: any[] = [];
  ws.on('message', (raw) => got.push(JSON.parse(String(raw))));
  const opened = new Promise<'open' | number>((resolve) => {
    ws.on('open', () => resolve('open'));
    ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
    ws.on('error', () => resolve(0));
  });
  return { ws, got, opened };
}

async function until(check: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return check();
}

describe('The live line', () => {
  it('needs a signed-in member and this site as the page', async () => {
    const a = await member('Ann');
    expect(await connect(null).opened).toBe(401);
    expect(await connect(a.cookie, 'https://evil.example').opened).toBe(403);
    expect(await connect(a.cookie, `http://127.0.0.1:${port}`).opened).toBe('open');
    process.env.LIVE_LINE = 'off';
    expect(await connect(a.cookie).opened).toBe(404);
  });

  it('signals the members of a group chat when a message is written, and nobody else', async () => {
    const [a, b, outsider] = [await member('Sender'), await member('Reader'), await member('Outsider')];
    const community = await prisma.community.create({ data: { name: 'Live group' } });
    const conversation = await prisma.conversation.create({ data: { communityId: community.id } });
    for (const p of [a, b]) await prisma.communityMembership.create({ data: { personId: p.person.id, communityId: community.id, status: 'ACTIVE' } });
    const ca = connect(a.cookie);
    const cb = connect(b.cookie);
    const co = connect(outsider.cookie);
    expect([await ca.opened, await cb.opened, await co.opened]).toEqual(['open', 'open', 'open']);
    expect(await until(() => ca.got.length > 0 && cb.got.length > 0 && co.got.length > 0)).toBe(true);
    await prisma.message.create({ data: { conversationId: conversation.id, senderPersonId: a.person.id, body: 'Hello live' } });
    expect(await until(() => cb.got.some((m) => m.t === 'poke' && m.k === 'g' && m.id === community.id))).toBe(true);
    expect(ca.got.some((m) => m.t === 'poke' && m.id === community.id)).toBe(true);
    await new Promise((r) => setTimeout(r, 300));
    expect(co.got.some((m) => m.t === 'poke')).toBe(false);
  });

  it('measures how long a message took to reach a phone that was listening; not one that was away, nor the writer', async () => {
    const [a, b] = [await member('Timed writer'), await member('Timed reader')];
    const cb = connect(b.cookie);
    await cb.opened;
    await until(() => cb.got.length > 0);
    takeCounts();
    const measured = () => peekCounts().arrivals.reduce((x, y) => x + y, 0);
    const now = Date.now() + 5000;
    noteFetched(b.person.id, { createdAt: new Date(now - 700), senderPersonId: a.person.id }, now);
    expect(peekCounts().arrivals[1]).toBe(1); // within a second
    noteFetched(b.person.id, { createdAt: new Date(now - 3600_000), senderPersonId: a.person.id }, now); // written while away
    noteFetched(b.person.id, { createdAt: new Date(now - 700), senderPersonId: b.person.id }, now); // their own
    noteFetched(a.person.id, { createdAt: new Date(now - 700), senderPersonId: b.person.id }, now); // not on the line
    expect(measured()).toBe(1);
  });

  it('signals a reaction and a read position too (the ticks change at once)', async () => {
    const [a, b] = [await member('Sender2'), await member('Reader2')];
    const community = await prisma.community.create({ data: { name: 'Live group 2' } });
    const conversation = await prisma.conversation.create({ data: { communityId: community.id } });
    for (const p of [a, b]) await prisma.communityMembership.create({ data: { personId: p.person.id, communityId: community.id, status: 'ACTIVE' } });
    const msg = await prisma.message.create({ data: { conversationId: conversation.id, senderPersonId: a.person.id, body: 'React to me' } });
    const ca = connect(a.cookie);
    await ca.opened;
    await until(() => ca.got.length > 0);
    ca.got.length = 0;
    await prisma.communityConversationRead.create({ data: { personId: b.person.id, conversationId: conversation.id, lastReadAt: new Date() } });
    expect(await until(() => ca.got.some((m) => m.t === 'poke' && m.id === community.id))).toBe(true);
    ca.got.length = 0;
    await prisma.messageReaction.create({ data: { messageId: msg.id, personId: b.person.id, emoji: '🙏' } });
    expect(await until(() => ca.got.some((m) => m.t === 'poke' && m.id === community.id))).toBe(true);
  });

  it('many people reading a message: the first is signalled at once, the others together a little later', async () => {
    const [a, ...readers] = [await member('Writer'), await member('R1'), await member('R2'), await member('R3')];
    const community = await prisma.community.create({ data: { name: 'Live group reads' } });
    const conversation = await prisma.conversation.create({ data: { communityId: community.id } });
    for (const p of [a, ...readers]) await prisma.communityMembership.create({ data: { personId: p.person.id, communityId: community.id, status: 'ACTIVE' } });
    // The message they are reading: its writer sees the ticks change. Somebody who wrote nothing here has no ticks, and is not asked to look.
    await prisma.message.create({ data: { conversationId: conversation.id, senderPersonId: a.person.id, body: 'Read me' } });
    const silent = await member('Silent');
    await prisma.communityMembership.create({ data: { personId: silent.person.id, communityId: community.id, status: 'ACTIVE' } });
    const cs = connect(silent.cookie);
    await cs.opened;
    await until(() => cs.got.length > 0);
    const ca = connect(a.cookie);
    await ca.opened;
    await until(() => ca.got.length > 0);
    ca.got.length = 0;
    const pokes = () => ca.got.filter((m) => m.t === 'poke' && m.id === community.id).length;
    const read = (i: number) => prisma.communityConversationRead.create({ data: { personId: readers[i].person.id, conversationId: conversation.id, lastReadAt: new Date() } });
    await read(0);
    expect(await until(() => pokes() === 1, 1000)).toBe(true);
    await read(1);
    await new Promise((r) => setTimeout(r, 300));
    await read(2);
    await new Promise((r) => setTimeout(r, 300));
    expect(pokes()).toBe(1);
    // The last mark is never lost.
    expect(await until(() => pokes() === 2, 4000)).toBe(true);
    expect(cs.got.some((m) => m.t === 'poke')).toBe(false);
  });

  it('signals both people of a private chat and no one else', async () => {
    const [a, b, outsider] = [await member('Leader'), await member('Member'), await member('Other')];
    const conversation = await prisma.privateConversation.create({ data: { memberPersonId: b.person.id, initiatorPersonId: a.person.id } });
    const ca = connect(a.cookie);
    const cb = connect(b.cookie);
    const co = connect(outsider.cookie);
    await Promise.all([ca.opened, cb.opened, co.opened]);
    await until(() => ca.got.length > 0 && cb.got.length > 0 && co.got.length > 0);
    ca.got.length = 0;
    cb.got.length = 0;
    co.got.length = 0;
    await prisma.privateMessage.create({ data: { conversationId: conversation.id, senderPersonId: a.person.id, body: 'Private hello' } });
    expect(await until(() => ca.got.some((m) => m.k === 'p' && m.id === conversation.id) && cb.got.some((m) => m.k === 'p' && m.id === conversation.id))).toBe(true);
    await new Promise((r) => setTimeout(r, 300));
    expect(co.got.some((m) => m.t === 'poke')).toBe(false);
  });

  it('answers a ping, and a burst of writes gives one signal, not one per write', async () => {
    const a = await member('Burst');
    const community = await prisma.community.create({ data: { name: 'Live group 3' } });
    const conversation = await prisma.conversation.create({ data: { communityId: community.id } });
    await prisma.communityMembership.create({ data: { personId: a.person.id, communityId: community.id, status: 'ACTIVE' } });
    const ca = connect(a.cookie);
    await ca.opened;
    await until(() => ca.got.length > 0);
    ca.ws.send(JSON.stringify({ t: 'ping' }));
    expect(await until(() => ca.got.some((m) => m.t === 'pong'))).toBe(true);
    ca.got.length = 0;
    await Promise.all([1, 2, 3, 4, 5].map((i) => prisma.message.create({ data: { conversationId: conversation.id, senderPersonId: a.person.id, body: `m${i}` } })));
    await until(() => ca.got.some((m) => m.t === 'poke'));
    await new Promise((r) => setTimeout(r, 300));
    expect(ca.got.filter((m) => m.t === 'poke').length).toBeLessThanOrEqual(2);
  });
});

describe('"typing" and "recording" signs reach the others at once', () => {
  it('a group member starting to record gives the others one signal, and the end of it another', async () => {
    const [a, b] = [await member('Voice A'), await member('Voice B')];
    const community = await prisma.community.create({ data: { name: 'Live recording group' } });
    for (const p of [a, b]) await prisma.communityMembership.create({ data: { personId: p.person.id, communityId: community.id, status: 'ACTIVE' } });
    const cb = connect(b.cookie);
    await cb.opened;
    await until(() => cb.got.length > 0);
    cb.got.length = 0;
    const ping = (body: object) => request(app).post(`/api/communities/${community.id}/conversation/typing`).set('Cookie', a.cookie).set('X-CSRF-Token', a.csrf).set('X-Forwarded-For', '10.181.9.9').send(body);
    expect((await ping({ recording: true })).status).toBe(200);
    expect(await until(() => cb.got.some((m) => m.t === 'poke' && m.id === community.id))).toBe(true);
    // Kept alive every few seconds: the same state is not news again.
    cb.got.length = 0;
    await ping({ recording: true });
    await new Promise((r) => setTimeout(r, 250));
    expect(cb.got.filter((m) => m.t === 'poke')).toHaveLength(0);
    await ping({ typing: false });
    expect(await until(() => cb.got.some((m) => m.t === 'poke'))).toBe(true);
  });
});
