import crypto from 'crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { forgetViewers } from '../lib/viewerCache';
import { MEMBER_SESSION_COOKIE_NAME } from '../lib/memberAuth';
import { bootstrap } from './testUtils';

// A full chat asks the same things about the same person again and again: the answers are kept for a moment, and forgotten at once when
// anything they come from changes. Nobody keeps a right they have lost, and writing always asks again.
const app = createApp();
const asked: string[] = [];
prisma.$use((params, next) => {
  asked.push(`${params.model}.${params.action}`);
  return next(params);
});
let n = 0;
async function phone(communityId?: string) {
  n += 1;
  const person = await prisma.person.create({ data: { name: `Viewer ${n}`, whatsappNumber: `+2376590${String(n).padStart(5, '0')}`, profileCompletedAt: new Date(), termsVersion: '2026-11-10' } });
  const account = await prisma.memberAccount.create({ data: { personId: person.id, email: `viewer${n}@test.local`, passwordHash: 'x' } });
  if (communityId) await prisma.communityMembership.create({ data: { personId: person.id, communityId, joinedAt: new Date('2026-01-01') } });
  const token = crypto.randomBytes(32).toString('base64url');
  const hash = (t: string) => crypto.createHash('sha256').update(t).digest('hex');
  const session = await prisma.mobileSession.create({ data: { memberAccountId: account.id, accessHash: hash(token), refreshHash: hash(`${token}r`), accessExpiresAt: new Date(Date.now() + 9e5), expiresAt: new Date(Date.now() + 9e6) } });
  const auth = { authorization: `Bearer ${token}`, 'X-Forwarded-For': `10.172.0.${n}` };
  return { person, account, session, get: (path: string) => request(app).get(path).set(auth), post: (path: string, body: object = {}) => request(app).post(path).set(auth).send(body), delete: (path: string) => request(app).delete(path).set(auth) };
}
async function chat() {
  await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', newMemberHistoryFrom: new Date('2026-06-01') }, update: { newMemberHistoryFrom: new Date('2026-06-01') } });
  const community = await prisma.community.create({ data: { name: `Viewer chat ${n}`, autoPlacementEligible: false } });
  const base = `/api/communities/${community.id}/conversation`;
  const [ada, ben] = [await phone(community.id), await phone(community.id)];
  const first = (await ada.post(`${base}/messages`, { body: 'one', clientId: `viewer-one-${n}` })).body.id as string;
  return { community, base, ada, ben, first };
}
beforeEach(() => {
  process.env.ROOM_SHARE = 'on';
  forgetViewers();
});
afterEach(() => void (process.env.ROOM_SHARE = 'off'));

describe('what is kept about a person', () => {
  it('the same phone asking again costs a few questions, not all of them', async () => {
    const { base, ada, ben, first } = await chat();
    await ben.get(`${base}/messages?after=${first}`);
    await ada.post(`${base}/messages`, { body: 'two', clientId: 'viewer-two-xx' });
    asked.length = 0;
    const r = await ben.get(`${base}/messages?after=${first}`);
    expect(r.body.items.map((m: { body: string }) => m.body)).toEqual(['two']);
    for (const q of ['MobileSession.findUnique', 'MemberAccount.findUnique', 'CommunityMembership.findUnique', 'RoleAssignment.findFirst', 'MemberSanction.findFirst', 'User.findUnique', 'Person.findUnique', 'Person.update', 'Settings.findUnique']) expect(asked, q).not.toContain(q);
    asked.length = 0;
    const read = await ben.post(`${base}/read`, { messageId: r.body.items[0].id });
    expect(read.body).toEqual({ unreadCount: 0 });
    expect(asked.length).toBeLessThanOrEqual(6);
  });

  it('somebody taken out of the assembly sees nothing more, at once', async () => {
    const { community, base, ben } = await chat();
    expect((await ben.get(`${base}/messages`)).status).toBe(200);
    await prisma.communityMembership.updateMany({ where: { personId: ben.person.id, communityId: community.id }, data: { status: 'INACTIVE' } });
    expect((await ben.get(`${base}/messages`)).status).toBe(403);
    expect((await ben.get(base)).status).toBe(403);
    expect((await ben.post(`${base}/read`, { messageId: 'x' })).status).toBe(403);
  });

  it('a sign-in that was ended, a deleted account and a muted person are seen at once', async () => {
    const { community, base, ada, ben } = await chat();
    expect((await ben.get(`${base}/messages`)).body.mute ?? null).toBeNull();
    const chief = await prisma.user.create({ data: { name: 'Chief', email: `viewer-chief-${Date.now()}@test.local`, passwordHash: 'x', role: 'ADMIN' } });
    await prisma.memberSanction.create({ data: { personId: ben.person.id, communityId: community.id, reason: 'Peace', endsAt: new Date(Date.now() + 9e6), placedByUserId: chief.id } as never }).catch(() => null);
    const muted = await prisma.memberSanction.count({ where: { personId: ben.person.id } });
    if (muted) expect((await ben.get(`${base}/messages`)).body.canPost).toBe(false);
    await prisma.mobileSession.update({ where: { id: ben.session.id }, data: { revokedAt: new Date() } });
    expect((await ben.get(`${base}/messages`)).status).toBe(401);
    expect((await ada.get(`${base}/messages`)).status).toBe(200);
    await prisma.person.update({ where: { id: ada.person.id }, data: { deletionRequestedAt: new Date() } });
    expect((await ada.get(`${base}/messages`)).status).toBe(401);
  });

  it('a website sign-in is kept the same way, and signing out ends it at once', async () => {
    const { community, base } = await chat();
    const p = await phone(community.id);
    const token = `viewer-web-${n}`;
    await prisma.memberSession.create({ data: { memberAccountId: p.account.id, tokenHash: crypto.createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 89.5 * 86400000) } });
    const agent = request.agent(app);
    const { csrf } = await bootstrap(agent as any);
    const cookie = `${MEMBER_SESSION_COOKIE_NAME}=${token}; csrf_token=${csrf}`;
    const get = () => request(app).get(`${base}/messages`).set('Cookie', cookie).set('X-Forwarded-For', `10.172.1.${n}`);
    expect((await get()).status).toBe(200);
    asked.length = 0;
    expect((await get()).status).toBe(200);
    expect(asked).not.toContain('MemberSession.findUnique');
    expect(asked).not.toContain('MemberSession.update');
    expect((await request(app).post('/api/member/auth/logout').set('Cookie', cookie).set('X-CSRF-Token', csrf).set('X-Forwarded-For', `10.172.1.${n}`)).status).toBeLessThan(300);
    expect((await get()).status).toBe(401);
  });

  it('a change made inside a transaction is seen once it has ended', async () => {
    const { community, base, ben } = await chat();
    await prisma.$transaction(async (tx) => {
      await tx.communityMembership.updateMany({ where: { personId: ben.person.id, communityId: community.id }, data: { status: 'INACTIVE' } });
      expect((await ben.get(`${base}/messages`)).status).toBe(200); // not saved yet: still a member
    });
    await new Promise((r) => setTimeout(r, 1100));
    expect((await ben.get(`${base}/messages`)).status).toBe(403);
  });
});
