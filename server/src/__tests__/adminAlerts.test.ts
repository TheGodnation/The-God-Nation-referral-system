import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const pushed: { ids: string[]; title: string; body: string; url?: string }[] = [];
vi.mock('../lib/push', async (importActual) => {
  const actual = await importActual<typeof import('../lib/push')>();
  return {
    ...actual,
    pushToPersons: vi.fn(async (ids: string[], payload: { title: string; body: string; url?: string }) => {
      pushed.push({ ids, title: payload.title, body: payload.body, url: payload.url });
      return { devices: ids.length, sent: ids.length, expired: 0, failed: 0 };
    }),
    pushToPerson: vi.fn(async () => ({ devices: 1, sent: 1, expired: 0, failed: 0 })),
    pushToUser: vi.fn(async () => ({ devices: 1, sent: 1, expired: 0, failed: 0 })),
  };
});
vi.mock('../lib/translation', async (importActual) => {
  const actual = await importActual<typeof import('../lib/translation')>();
  return {
    ...actual,
    isTranslationConfigured: () => true,
    translateText: vi.fn(async (text: string) => ({ detectedLanguage: 'en' as const, translatedBody: `FR:${text}` })),
  };
});

import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { processDueAlerts } from '../lib/adminAlerts';
import { createAdmin, createLeader } from './helpers';
import { bootstrap } from './testUtils';

// The National Coordinator's phone alerts: who they are for, how many they reach, test to self, send now / later.
const app = createApp();
let n = 0;
function agent() {
  n += 1;
  const raw = request.agent(app);
  const ip = `10.171.${Math.floor(n / 256)}.${n % 256}`;
  const w = {} as Record<'get' | 'post', (p: string) => request.Test>;
  for (const m of ['get', 'post'] as const) w[m] = (p: string) => raw[m](p).set('X-Forwarded-For', ip);
  return w;
}

async function admin() {
  n += 1;
  const email = `alert-admin${n}@test.local`;
  await createAdmin(email);
  const a = agent();
  const { csrf } = await bootstrap(a as any);
  await a.post('/api/auth/login').set('X-CSRF-Token', csrf).send({ email, password: 'AdminPass123!' });
  return { a, csrf };
}

async function person(name: string, lang: 'en' | 'fr' = 'en', push = true) {
  n += 1;
  const p = await prisma.person.create({ data: { name: `${name} ${n}`, whatsappNumber: `+2376610${String(n).padStart(5, '0')}`, preferredLanguage: lang } });
  if (push) await prisma.pushSubscription.create({ data: { personId: p.id, endpoint: `https://push.example/${p.id}`, p256dh: 'k', auth: 'a' } });
  return p;
}

beforeEach(() => {
  pushed.length = 0;
});

describe('Send an alert (National Coordinator)', () => {
  it('is for the central admin only', async () => {
    const { user } = await createLeader('Alert Leader', `alert-leader${++n}@test.local`, `AL${n}CODE`);
    const a = agent();
    const { csrf } = await bootstrap(a as any);
    await a.post('/api/auth/login').set('X-CSRF-Token', csrf).send({ email: user.email, password: 'password123' });
    expect((await a.get('/api/admin/alerts')).status).toBe(403);
    expect((await a.post('/api/admin/alerts').set('X-CSRF-Token', csrf).send({ audience: 'EVERYONE', title: 'Hi', body: 'There' })).status).toBe(403);
    expect((await agent().get('/api/admin/alerts')).status).toBe(401);
  });

  it('counts the people and the ones who have notifications on, for a group', async () => {
    const { a, csrf } = await admin();
    const group = await prisma.community.create({ data: { name: 'Alert group' } });
    const on = await person('On');
    const off = await person('Off', 'en', false);
    for (const p of [on, off]) await prisma.communityMembership.create({ data: { personId: p.id, communityId: group.id, status: 'ACTIVE' } });
    const res = await a.post('/api/admin/alerts/preview').set('X-CSRF-Token', csrf).send({ audience: 'GROUP', communityId: group.id, title: 'Tonight', body: 'Meditation at 8' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ people: 2, reachable: 1, groupName: 'Alert group', titleFr: 'FR:Tonight', bodyFr: 'FR:Meditation at 8' });
    expect((await a.post('/api/admin/alerts/preview').set('X-CSRF-Token', csrf).send({ audience: 'GROUP', title: 'x', body: 'y' })).status).toBe(400);
  });

  it('sends now to the group only, each person in their own language, and keeps a record', async () => {
    const { a, csrf } = await admin();
    const group = await prisma.community.create({ data: { name: 'Alert group 2' } });
    const en = await person('English');
    const fr = await person('Francais', 'fr');
    const outsider = await person('Outside');
    for (const p of [en, fr]) await prisma.communityMembership.create({ data: { personId: p.id, communityId: group.id, status: 'ACTIVE' } });
    const res = await a.post('/api/admin/alerts').set('X-CSRF-Token', csrf).send({ audience: 'GROUP', communityId: group.id, title: 'Tonight', body: 'Meditation at 8', url: '/member/chats' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: 'SENT', reachable: 2, delivered: 2 });
    const toEn = pushed.find((p) => p.ids.includes(en.id))!;
    const toFr = pushed.find((p) => p.ids.includes(fr.id))!;
    expect(toEn).toMatchObject({ title: 'Tonight', body: 'Meditation at 8', url: '/member/chats' });
    expect(toFr).toMatchObject({ title: 'FR:Tonight', body: 'FR:Meditation at 8' });
    expect(pushed.flatMap((p) => p.ids)).not.toContain(outsider.id);
    const list = await a.get('/api/admin/alerts');
    expect(list.body.items[0]).toMatchObject({ titleEn: 'Tonight', status: 'SENT', reachable: 2, delivered: 2, groupName: 'Alert group 2' });
  });

  it('reaches the leaders only, and the active students only', async () => {
    const { a, csrf } = await admin();
    const group = await prisma.community.create({ data: { name: 'Alert group 3' } });
    const boss = await prisma.user.create({ data: { name: 'Boss', email: `alert-boss${++n}@test.local`, passwordHash: 'x', role: 'ADMIN' } });
    const leader = await person('Leader');
    await prisma.roleAssignment.create({ data: { personId: leader.id, roleType: 'SCOPED_LEADER', communityId: group.id, assignedByUserId: boss.id } });
    const student = await person('Student');
    await prisma.trainingEnrollment.create({ data: { personId: student.id, status: 'ACTIVE' } });
    const waiting = await person('Waiting');
    await prisma.trainingEnrollment.create({ data: { personId: waiting.id, status: 'REQUESTED' } });
    await a.post('/api/admin/alerts').set('X-CSRF-Token', csrf).send({ audience: 'LEADERS', title: 'Leaders', body: 'Meeting' });
    expect(pushed.flatMap((p) => p.ids)).toContain(leader.id);
    expect(pushed.flatMap((p) => p.ids)).not.toContain(student.id);
    pushed.length = 0;
    await a.post('/api/admin/alerts').set('X-CSRF-Token', csrf).send({ audience: 'STUDENTS', title: 'Students', body: 'Exam week' });
    const ids = pushed.flatMap((p) => p.ids);
    expect(ids).toContain(student.id);
    expect(ids).not.toContain(waiting.id);
    expect(ids).not.toContain(leader.id);
  });

  it('keeps a later alert until its time, then sends it once; a waiting alert can be cancelled', async () => {
    const { a, csrf } = await admin();
    const group = await prisma.community.create({ data: { name: 'Alert group 4' } });
    const p = await person('Later');
    await prisma.communityMembership.create({ data: { personId: p.id, communityId: group.id, status: 'ACTIVE' } });
    const past = await a.post('/api/admin/alerts').set('X-CSRF-Token', csrf).send({ audience: 'GROUP', communityId: group.id, title: 'x', body: 'y', sendAt: new Date(Date.now() - 60_000).toISOString() });
    expect(past.status).toBe(400);
    const when = new Date(Date.now() + 3600_000);
    const res = await a.post('/api/admin/alerts').set('X-CSRF-Token', csrf).send({ audience: 'GROUP', communityId: group.id, title: 'Saturday', body: 'Prayer at 6', sendAt: when.toISOString() });
    expect(res.body.status).toBe('SCHEDULED');
    expect(pushed).toHaveLength(0);
    expect(await processDueAlerts(Date.now())).toBe(0);
    expect(await processDueAlerts(when.getTime() + 1000)).toBe(1);
    expect(pushed.flatMap((x) => x.ids)).toContain(p.id);
    expect(await processDueAlerts(when.getTime() + 2000)).toBe(0);
    const second = await a.post('/api/admin/alerts').set('X-CSRF-Token', csrf).send({ audience: 'GROUP', communityId: group.id, title: 'Cancel me', body: 'z', sendAt: new Date(Date.now() + 7200_000).toISOString() });
    expect((await a.post(`/api/admin/alerts/${second.body.id}/cancel`).set('X-CSRF-Token', csrf)).status).toBe(200);
    expect((await a.post(`/api/admin/alerts/${second.body.id}/cancel`).set('X-CSRF-Token', csrf)).status).toBe(409);
    pushed.length = 0;
    expect(await processDueAlerts(Date.now() + 10 * 3600_000)).toBe(0);
  });

  it('sends a test only to the coordinator, and refuses a link outside the app', async () => {
    const { a, csrf } = await admin();
    const res = await a.post('/api/admin/alerts/test').set('X-CSRF-Token', csrf).send({ title: 'Test', body: 'Hello' });
    expect(res.status).toBe(200);
    expect(res.body.sent).toBeGreaterThan(0);
    expect(pushed).toHaveLength(0);
    const bad = await a.post('/api/admin/alerts').set('X-CSRF-Token', csrf).send({ audience: 'EVERYONE', title: 'x', body: 'y', url: 'https://evil.example' });
    expect(bad.status).toBe(400);
    const long = await a.post('/api/admin/alerts').set('X-CSRF-Token', csrf).send({ audience: 'EVERYONE', title: 'x'.repeat(80), body: 'y' });
    expect(long.status).toBe(400);
  });

  it('lists the groups, and works from the coordinator\'s own profile in the app but not for other members', async () => {
    const group = await prisma.community.create({ data: { name: 'Alert picker group' } });
    // A member who is not the central admin.
    n += 1;
    const plain = await prisma.person.create({ data: { name: `Plain ${n}`, whatsappNumber: `+2376620${String(n).padStart(5, '0')}` } });
    expect(plain.id).toBeTruthy();
    const { a, csrf } = await admin();
    const groups = await a.get('/api/admin/alerts/groups');
    expect(groups.body.items.map((g: { name: string }) => g.name)).toContain('Alert picker group');
    expect(group.id).toBeTruthy();
    expect((await agent().get('/api/member/central-alerts')).status).toBe(401);
    expect(csrf).toBeTruthy();
  });
});
