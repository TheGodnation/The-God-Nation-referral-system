import { describe, it, expect } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { bootstrap } from './testUtils';

// The phone app's header token on the assembly chat (Stage A of the native chat): the same rules as the website, no CSRF token needed
// for a header token, and nothing else in the application reachable with it.
const app = createApp();
let n = 0;
function client() {
  n += 1;
  const ip = `10.93.${Math.floor(n / 256) % 256}.${n % 256}`;
  const raw = request.agent(app);
  const w = {} as Record<'get' | 'post', (p: string) => request.Test>;
  for (const m of ['get', 'post'] as const) w[m] = (p: string) => raw[m](p).set('X-Forwarded-For', ip);
  return w;
}
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

async function phoneMember(tag: string, inCommunityId?: string) {
  const person = await prisma.person.create({ data: { name: `Bearer ${tag}`, whatsappNumber: `+23768${String(Date.now()).slice(-7)}${n}`, termsVersion: '2026-11-10', profileCompletedAt: new Date() } });
  const email = `bearer-${tag}-${Date.now()}@example.com`;
  await prisma.memberAccount.create({ data: { personId: person.id, email, passwordHash: await bcrypt.hash('GoodPass123!', 4) } });
  if (inCommunityId) await prisma.communityMembership.create({ data: { personId: person.id, communityId: inCommunityId } });
  const c = client();
  const { csrf } = await bootstrap(c as any);
  expect((await c.post('/api/member/auth/login').set('X-CSRF-Token', csrf).send({ email, password: 'GoodPass123!' })).status).toBe(200);
  const t = await c.post('/api/mobile/auth/from-session').set('X-CSRF-Token', csrf).send({ platform: 'android' });
  expect(t.status).toBe(200);
  return { person, token: t.body.accessToken as string };
}

describe('reporting and blocking from the app\'s chat', () => {
  it('reports a message really written by that person in a chat the reporter is part of, once; only the central admin sees the words', async () => {
    const community = await prisma.community.create({ data: { name: `Bearer Report ${Date.now()}`, autoPlacementEligible: false } });
    const [me, writer, stranger] = [await phoneMember('r1', community.id), await phoneMember('r2', community.id), await phoneMember('r3')];
    const anon = request(app);
    const sent = await anon.post(`/api/communities/${community.id}/conversation/messages`).set(bearer(writer.token)).send({ body: 'send me money', clientId: `rep-${Date.now()}` });
    expect(sent.status).toBe(201);
    const report = (token: string, over: object = {}) => anon.post('/api/member/reports').set(bearer(token)).send({ personId: writer.person.id, targetType: 'GROUP_MESSAGE', targetId: sent.body.id, reason: 'Scam, lies or deception', ...over });
    const first = await report(me.token);
    expect(first.status).toBe(201);
    expect((await report(me.token)).body).toEqual({ id: first.body.id, already: true });
    expect((await report(stranger.token)).status).toBe(404);
    expect((await report(me.token, { personId: stranger.person.id })).status).toBe(404);
    expect((await report(me.token, { targetType: 'PRIVATE_MESSAGE' })).status).toBe(404);

    // The central admin reads what was written; a leader of the assembly sees the report without the words.
    const leaderPerson = await prisma.person.create({ data: { name: 'Report Leader', whatsappNumber: `+23769${String(Date.now()).slice(-7)}` } });
    await prisma.communityMembership.create({ data: { personId: leaderPerson.id, communityId: community.id } });
    const chief = await prisma.user.create({ data: { name: 'Chief', email: `rep-chief-${Date.now()}@test.local`, passwordHash: 'x', role: 'ADMIN' } });
    await prisma.roleAssignment.create({ data: { personId: leaderPerson.id, roleType: 'SCOPED_LEADER', communityId: community.id, assignedByUserId: chief.id } });
    const seen = async (role: 'ADMIN' | 'LEADER', path: string, personId?: string) => {
      const email = `rep-${role.toLowerCase()}-${Date.now()}@test.local`;
      await prisma.user.create({ data: { name: role, email, passwordHash: await bcrypt.hash('GoodPass123!', 4), role, ...(personId ? { personId } : {}) } });
      const c = client();
      const { csrf } = await bootstrap(c as any);
      expect((await c.post('/api/auth/login').set('X-CSRF-Token', csrf).send({ email, password: 'GoodPass123!' })).status).toBe(200);
      const list = await c.get(path);
      expect(list.status).toBe(200);
      return list.body.items.find((r: { id: string }) => r.id === first.body.id);
    };
    expect((await seen('ADMIN', '/api/admin/member-reports')).targetPreview).toBe('send me money');
    const forLeader = await seen('LEADER', '/api/leader/member-reports', leaderPerson.id);
    expect(forLeader).toMatchObject({ targetType: 'GROUP_MESSAGE', targetPreview: null });
  });

  it('blocks and unblocks a member with the phone token, and never the people who look after the community', async () => {
    const [me, them] = [await phoneMember('b1'), await phoneMember('b2')];
    const anon = request(app);
    expect((await anon.post('/api/member/blocks').set(bearer(me.token)).send({ personId: them.person.id })).body).toEqual({ friendStatus: 'BLOCKED' });
    expect(await prisma.personBlock.count({ where: { blockerPersonId: me.person.id, blockedPersonId: them.person.id } })).toBe(1);
    expect((await anon.delete(`/api/member/blocks/${them.person.id}`).set(bearer(me.token))).status).toBe(200);
    expect(await prisma.personBlock.count({ where: { blockerPersonId: me.person.id } })).toBe(0);
    const chief = await prisma.person.create({ data: { name: 'Central', whatsappNumber: `+23767${String(Date.now()).slice(-7)}` } });
    await prisma.user.create({ data: { name: 'Central', email: `bl-admin-${Date.now()}@test.local`, passwordHash: 'x', role: 'ADMIN', personId: chief.id } });
    const no = await anon.post('/api/member/blocks').set(bearer(me.token)).send({ personId: chief.id });
    expect([no.status, no.body.code]).toEqual([403, 'CANNOT_BLOCK']);
  });
});

describe('forwarding from the app\'s chat', () => {
  it('sends a copy with the "Forwarded" label only where the member may write, and all or nothing', async () => {
    const mk = (n: string) => prisma.community.create({ data: { name: `Bearer Fwd ${n} ${Date.now()}`, autoPlacementEligible: false } });
    const [from, to, closed] = [await mk('from'), await mk('to'), await mk('closed')];
    const me = await phoneMember('f1', from.id);
    await prisma.communityMembership.create({ data: { personId: me.person.id, communityId: to.id } });
    const anon = request(app);
    const words = `good news ${Date.now()}`;
    const sent = await anon.post(`/api/communities/${from.id}/conversation/messages`).set(bearer(me.token)).send({ body: words, clientId: `fwd-${Date.now()}` });
    const forward = (targets: string[]) =>
      anon.post('/api/chat/forward').set(bearer(me.token)).send({ source: { kind: 'group', chatId: from.id, messageId: sent.body.id }, targets: targets.map((chatId) => ({ kind: 'group', chatId })), markForwarded: false });
    expect((await forward([to.id, closed.id])).status).toBe(403);
    expect(await prisma.message.count({ where: { body: words } })).toBe(1);
    expect((await forward([to.id])).status).toBe(201);
    const copy = await prisma.message.findFirstOrThrow({ where: { body: words, conversation: { communityId: to.id } } });
    expect(copy).toMatchObject({ forwarded: true, senderPersonId: me.person.id }); // the label cannot be left off by a member
    expect((await anon.get('/api/chat/forward/options').set(bearer(me.token))).body).toEqual({ canHideLabel: false });
    expect(Object.keys((await anon.get('/api/chat/forward/activity').set(bearer(me.token))).body.groups).sort()).toEqual([from.id, to.id].sort());
  });
});

describe('the phone token on the assembly chat', () => {
  it('works when the web view\'s cookies come along too (the app\'s requests share them), with no CSRF token; a bad token is still refused', async () => {
    const community = await prisma.community.create({ data: { name: `Bearer Both ${Date.now()}`, autoPlacementEligible: false } });
    const me = await phoneMember('both', community.id);
    // The same person also signed in on the website in the web view: a cookie session and a header token on one request.
    const email = (await prisma.memberAccount.findFirstOrThrow({ where: { personId: me.person.id } })).email;
    const c = client();
    const { csrf } = await bootstrap(c as any);
    expect((await c.post('/api/member/auth/login').set('X-CSRF-Token', csrf).send({ email, password: 'GoodPass123!' })).status).toBe(200);
    const sent = await c.post(`/api/communities/${community.id}/conversation/messages`).set(bearer(me.token)).send({ body: 'cookie and token', clientId: `both-${Date.now()}` });
    expect(sent.status).toBe(201);
    const bad = await c.post(`/api/communities/${community.id}/conversation/messages`).set(bearer('y'.repeat(43))).send({ body: 'x' });
    expect(bad.status).toBe(401);
  });

  it('reads and writes the chat of an assembly the member belongs to, with no CSRF token, and a repeated send keeps one message', async () => {
    const community = await prisma.community.create({ data: { name: `Bearer Chat ${Date.now()}`, autoPlacementEligible: false } });
    const me = await phoneMember('a', community.id);
    const anon = request(app);
    const list = await anon.get(`/api/communities/${community.id}/conversation`).set(bearer(me.token));
    expect(list.status).toBe(200);
    const clientId = `phone-${Date.now()}`;
    const first = await anon.post(`/api/communities/${community.id}/conversation/messages`).set(bearer(me.token)).send({ body: 'Greetings from the phone', clientId });
    expect(first.status).toBe(201);
    const again = await anon.post(`/api/communities/${community.id}/conversation/messages`).set(bearer(me.token)).send({ body: 'Greetings from the phone', clientId });
    expect(again.status).toBe(201);
    expect(again.body.id).toBe(first.body.id);
    const messages = await anon.get(`/api/communities/${community.id}/conversation/messages`).set(bearer(me.token));
    expect(messages.status).toBe(200);
    expect(JSON.stringify(messages.body)).toContain('Greetings from the phone');
    expect(await prisma.message.count({ where: { conversation: { communityId: community.id }, body: 'Greetings from the phone' } })).toBe(1);
  });

  it('keeps the website rules: a member outside the assembly is refused, a bad or missing token is refused', async () => {
    const community = await prisma.community.create({ data: { name: `Bearer Closed ${Date.now()}`, autoPlacementEligible: false } });
    const outsider = await phoneMember('b');
    const anon = request(app);
    expect((await anon.get(`/api/communities/${community.id}/conversation`).set(bearer(outsider.token))).status).toBe(403);
    expect((await anon.post(`/api/communities/${community.id}/conversation/messages`).set(bearer(outsider.token)).send({ body: 'hi' })).status).toBe(403);
    expect((await anon.get(`/api/communities/${community.id}/conversation`).set(bearer('x'.repeat(43)))).status).toBe(401);
    expect((await anon.get(`/api/communities/${community.id}/conversation`).set({ Authorization: 'Bearer short' }))).toHaveProperty('status', 401);
    expect((await anon.get(`/api/communities/${community.id}/conversation`)).status).toBe(401);
  });

  it('lets the phone token ask to upload a photo or voice message (assembly and private), only for chats the member is in', async () => {
    const community = await prisma.community.create({ data: { name: `Bearer Upload ${Date.now()}`, autoPlacementEligible: false } });
    const inside = await phoneMember('u1', community.id);
    const outside = await phoneMember('u2');
    const anon = request(app);
    const body = { originalFilename: 'voice.m4a', mimeType: 'audio/mp4', byteSize: 5000 };
    const mine = await anon.post(`/api/communities/${community.id}/attachments/authorize`).set(bearer(inside.token)).send(body);
    expect([200, 503]).toContain(mine.status); // 503 only because no file storage is set up in tests
    expect((await anon.post(`/api/communities/${community.id}/attachments/authorize`).set(bearer(outside.token)).send(body)).status).toBe(403);
    expect((await anon.post(`/api/communities/${community.id}/attachments/authorize`).send(body)).status).toBe(401);
    const other = await phoneMember('u3');
    const conv = await prisma.privateConversation.create({ data: { memberPersonId: inside.person.id, initiatorPersonId: other.person.id } });
    const priv = await anon.post(`/api/private-messages/conversations/${conv.id}/attachments/authorize`).set(bearer(inside.token)).send(body);
    expect([200, 503]).toContain(priv.status);
    expect((await anon.post(`/api/private-messages/conversations/${conv.id}/attachments/authorize`).set(bearer(outside.token)).send(body)).status).toBe(404);
  });

  it('lets the phone token fetch a person\'s picture (none set here: "no photo", not "sign in")', async () => {
    const me = await phoneMember('p');
    const anon = request(app);
    expect((await anon.get(`/api/people/${me.person.id}/photo`).set(bearer(me.token))).status).toBe(404);
    expect((await anon.get(`/api/people/${me.person.id}/photo`)).status).toBe(401);
    // The same for the picture of an assembly.
    const g = await prisma.community.create({ data: { name: `Bearer Picture ${Date.now()}`, autoPlacementEligible: false } });
    expect((await anon.get(`/api/group-photos/${g.id}`).set(bearer(me.token))).status).toBe(404);
    expect((await anon.get(`/api/group-photos/${g.id}`)).status).toBe(401);
  });

  it('opens what the cards of a chat, a student\'s chat and the app\'s Chats page need, as the member themself', async () => {
    const me = await phoneMember('cards');
    const anon = request(app);
    for (const path of ['/api/member/training/agreement', '/api/member/exam-world']) {
      expect((await anon.get(path).set(bearer(me.token))).status, path).toBe(200);
      expect((await anon.get(path)).status, path).toBe(401);
    }
    expect((await anon.get('/api/gatherings/00000000-0000-4000-8000-000000000000').set(bearer(me.token))).status).toBe(404);
    expect((await anon.post('/api/member/teaching-rota/rate').set(bearer(me.token)).send({ messageId: 'none', level: 'GOOD' })).status).toBeGreaterThanOrEqual(400);
    expect((await anon.post('/api/private-messages/read-all').set(bearer(me.token)).send({})).status).toBe(200);
    // The acts of the room itself stay on the website (its cookie and CSRF token).
    expect((await anon.post('/api/gatherings/00000000-0000-4000-8000-000000000000/presence').set(bearer(me.token)).send({ phase: 'START' })).status).toBeGreaterThanOrEqual(401);
  });

  it('is accepted only on the chat paths: nothing else is reachable with the phone token this way', async () => {
    const me = await phoneMember('c');
    const anon = request(app);
    // Other member routes do not see the phone token: the website sign-in check answers "nobody".
    const who = await anon.get('/api/member/auth/me').set(bearer(me.token));
    expect(who.status).toBe(200);
    expect(who.body.member).toBeNull();
    expect((await anon.get('/api/private-messages/unread-summary').set(bearer(me.token))).status).toBe(401);
    expect((await anon.post('/api/member/auth/logout').set(bearer(me.token))).status).toBeGreaterThanOrEqual(400);
  });

  it('a website cookie still needs its CSRF token on the same route', async () => {
    const community = await prisma.community.create({ data: { name: `Bearer Cookie ${Date.now()}`, autoPlacementEligible: false } });
    const person = await prisma.person.create({ data: { name: 'Cookie Member', whatsappNumber: `+23769${String(Date.now()).slice(-7)}${n}`, termsVersion: '2026-11-10', profileCompletedAt: new Date() } });
    const email = `cookie-${Date.now()}@example.com`;
    await prisma.memberAccount.create({ data: { personId: person.id, email, passwordHash: await bcrypt.hash('GoodPass123!', 4) } });
    await prisma.communityMembership.create({ data: { personId: person.id, communityId: community.id } });
    const c = client();
    const { csrf } = await bootstrap(c as any);
    expect((await c.post('/api/member/auth/login').set('X-CSRF-Token', csrf).send({ email, password: 'GoodPass123!' })).status).toBe(200);
    expect((await c.post(`/api/communities/${community.id}/conversation/messages`).send({ body: 'no token' })).status).toBe(403);
    expect((await c.post(`/api/communities/${community.id}/conversation/messages`).set('X-CSRF-Token', csrf).send({ body: 'with token' })).status).toBe(201);
  });
});

describe('the phone token on private chats', () => {
  it('reads, sends (once, with no CSRF token), marks read, and keeps other people\'s chats closed', async () => {
    const a = await phoneMember('pa');
    const b = await phoneMember('pb');
    const stranger = await phoneMember('ps');
    const conv = await prisma.privateConversation.create({ data: { memberPersonId: a.person.id, initiatorPersonId: b.person.id } });
    const anon = request(app);
    const base = `/api/private-messages/conversations/${conv.id}`;

    const list = await anon.get('/api/private-messages/conversations').set(bearer(a.token));
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).toContain(conv.id);

    const clientId = `priv-${Date.now()}`;
    const first = await anon.post(`${base}/messages`).set(bearer(a.token)).send({ body: 'Greetings, private', clientId });
    expect(first.status).toBe(201);
    const again = await anon.post(`${base}/messages`).set(bearer(a.token)).send({ body: 'Greetings, private', clientId });
    expect(again.body.id).toBe(first.body.id);

    const theirs = await anon.get(`${base}/messages`).set(bearer(b.token));
    expect(theirs.status).toBe(200);
    expect(theirs.body.items.map((m: any) => m.body)).toEqual(['Greetings, private']);
    expect(theirs.body.items[0].isOwn).toBe(false);
    expect((await anon.post(`${base}/read`).set(bearer(b.token)).send({ messageId: first.body.id })).status).toBe(200);
    const mine = await anon.get(`${base}/messages`).set(bearer(a.token));
    expect(mine.body.items[0].status).toBe('read');

    // Someone who is not in the chat sees nothing and cannot write; a bad token is refused.
    expect((await anon.get(`${base}/messages`).set(bearer(stranger.token))).status).toBe(404);
    expect((await anon.post(`${base}/messages`).set(bearer(stranger.token)).send({ body: 'hi there' })).status).toBe(404);
    expect((await anon.get(`${base}/messages`).set(bearer('z'.repeat(43)))).status).toBe(401);
    expect((await anon.get(`${base}/messages`)).status).toBe(401);
    // Other private-message paths are not opened to the phone token this way.
    expect((await anon.get('/api/private-messages/unread-summary').set(bearer(a.token))).status).toBe(401);
  });
});

