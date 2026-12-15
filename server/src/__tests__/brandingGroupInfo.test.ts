import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';

vi.mock('../lib/storage', () => ({
  isStorageConfigured: vi.fn(() => true),
  createUploadUrl: vi.fn(async ({ storageKey }: { storageKey: string }) => ({
    url: `https://mock-r2.example/upload/${storageKey}`,
    expiresAt: new Date(Date.now() + 5 * 60 * 1000),
  })),
  createDownloadUrl: vi.fn(async ({ storageKey }: { storageKey: string }) => ({
    url: `https://mock-r2.example/download/${storageKey}`,
    expiresAt: new Date(Date.now() + 4 * 60 * 60 * 1000),
  })),
  headObject: vi.fn(async () => null),
}));

import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { EmailService } from '../lib/email';
import * as storage from '../lib/storage';
import { createAdmin } from './helpers';
import { bootstrap } from './testUtils';

// Updates banner (picture + Mission / Vision / Purpose), group picture and
// purpose, chat-list last message, and the group info page's member list.
const app = createApp();

let ipCounter = 0;
function agentWithUniqueIp() {
  ipCounter += 1;
  const ip = `10.131.${Math.floor(ipCounter / 256) % 256}.${ipCounter % 256}`;
  const raw = request.agent(app);
  const methods = ['get', 'post', 'patch', 'put', 'delete'] as const;
  const wrapped = {} as Record<(typeof methods)[number], (path: string) => request.Test>;
  for (const m of methods) {
    wrapped[m] = (path: string) => raw[m](path).set('X-Forwarded-For', ip);
  }
  return wrapped;
}

let n = 0;
async function member(name: string, communityId?: string) {
  n += 1;
  const email = `bg${n}@example.com`;
  const person = await prisma.person.create({
    data: { name: `${name} ${n}`, whatsappNumber: `+2376553${String(n).padStart(5, '0')}`, profileCompletedAt: new Date() },
  });
  await prisma.memberAccount.create({ data: { personId: person.id, email } });
  if (communityId) await prisma.communityMembership.create({ data: { personId: person.id, communityId, status: 'ACTIVE' } });
  const spy = vi.spyOn(EmailService, 'sendMemberLoginLink').mockResolvedValue({ ok: true });
  const agent = agentWithUniqueIp();
  const { csrf } = await bootstrap(agent as any);
  await agent.post('/api/member/auth/request-code').set('X-CSRF-Token', csrf).send({ email });
  const code = spy.mock.calls[0][0].code as string;
  spy.mockRestore();
  await agent.post('/api/member/auth/verify-code').set('X-CSRF-Token', csrf).send({ email, code });
  return { agent, csrf, person };
}

let adminN = 0;
async function admin() {
  adminN += 1;
  const email = `branding-admin${adminN}@test.local`;
  await createAdmin(email, 'AdminPass123!');
  const agent = agentWithUniqueIp();
  const { csrf } = await bootstrap(agent as any);
  await agent.post('/api/auth/login').set('X-CSRF-Token', csrf).send({ email, password: 'AdminPass123!' });
  return { agent, csrf };
}

const JPEG = { mimeType: 'image/jpeg', byteSize: 150_000 };

describe('Site text', () => {
  it('admin sets the footer texts; the public settings show them', async () => {
    const a = await admin();
    const texts = await a.agent
      .patch('/api/admin/settings')
      .set('X-CSRF-Token', a.csrf)
      .send({ content: { footerEn: 'Raising kingdom leaders', contactInfoEn: 'To train leaders.', footerFr: 'Une nation pour Dieu.' } });
    expect(texts.status).toBe(200);

    const pub = await request(app).get('/api/settings/public');
    expect(pub.body.content).toMatchObject({ footerEn: 'Raising kingdom leaders', contactInfoEn: 'To train leaders.', footerFr: 'Une nation pour Dieu.' });
  });
});

describe('Group picture, purpose and chat list', () => {
  it('admin sets a picture and purpose; members see them with the last message', async () => {
    const g = await prisma.community.create({ data: { name: 'Buea Group' } });
    const a = await admin();
    const base = `/api/admin/communities/${g.id}`;

    const auth = await a.agent.post(`${base}/photo/authorize`).set('X-CSRF-Token', a.csrf).send(JPEG);
    expect(auth.body.storageKey).toMatch(new RegExp(`^communities/${g.id}/photo/`));
    vi.mocked(storage.headObject).mockResolvedValueOnce({ contentLength: JPEG.byteSize, contentType: JPEG.mimeType } as any);
    expect((await a.agent.post(`${base}/photo`).set('X-CSRF-Token', a.csrf).send({ storageKey: auth.body.storageKey, ...JPEG })).status).toBe(200);
    await a.agent.patch(`${base}/about`).set('X-CSRF-Token', a.csrf).send({ aboutEn: 'We pray for Buea.', aboutFr: 'Nous prions pour Buea.' });

    const ada = await member('Ada', g.id);
    await ada.agent.post(`/api/communities/${g.id}/conversation/messages`).set('X-CSRF-Token', ada.csrf).send({ body: 'Amen 🙏' });

    const meta = await ada.agent.get(`/api/communities/${g.id}/conversation`);
    expect(meta.body).toMatchObject({ name: 'Buea Group', aboutEn: 'We pray for Buea.', aboutFr: 'Nous prions pour Buea.' });
    expect(meta.body.photoUrl).toContain(`/api/group-photos/${g.id}`);
    expect(meta.body.lastMessage).toMatchObject({ body: 'Amen 🙏', isOwn: true, deleted: false });

    const pic = await ada.agent.get(`/api/group-photos/${g.id}`);
    expect(pic.status).toBe(302);
  });

  it("a group key from another group is refused, and members can't edit groups", async () => {
    const g1 = await prisma.community.create({ data: { name: 'G1' } });
    const g2 = await prisma.community.create({ data: { name: 'G2' } });
    const a = await admin();
    vi.mocked(storage.headObject).mockResolvedValueOnce({ contentLength: JPEG.byteSize, contentType: JPEG.mimeType } as any);
    const wrongKey = `communities/${g2.id}/photo/11111111-1111-4111-8111-111111111111`;
    const res = await a.agent.post(`/api/admin/communities/${g1.id}/photo`).set('X-CSRF-Token', a.csrf).send({ storageKey: wrongKey, ...JPEG });
    expect(res.status).toBe(400);

    const m = await member('Cy', g1.id);
    const edit = await m.agent.patch(`/api/admin/communities/${g1.id}/about`).set('X-CSRF-Token', m.csrf).send({ aboutEn: 'hack' });
    expect([401, 403]).toContain(edit.status);
  });
});

describe('Group picture from inside the member app (National Coordinator only)', () => {
  it('the National Coordinator changes and removes a group picture; an ordinary member cannot', async () => {
    const g = await prisma.community.create({ data: { name: 'Photo Group' } });
    const founder = await member('Founder', g.id);
    adminN += 1;
    const email = `coordinator-admin${adminN}@test.local`;
    await createAdmin(email, 'AdminPass123!');
    await prisma.user.update({ where: { email }, data: { personId: founder.person.id } });
    const base = `/api/member/communities/${g.id}/photo`;

    const auth = await founder.agent.post(`${base}/authorize`).set('X-CSRF-Token', founder.csrf).send(JPEG);
    expect(auth.status).toBe(200);
    expect(auth.body.storageKey).toMatch(new RegExp(`^communities/${g.id}/photo/`));
    vi.mocked(storage.headObject).mockResolvedValueOnce({ contentLength: JPEG.byteSize, contentType: JPEG.mimeType } as any);
    const done = await founder.agent.post(base).set('X-CSRF-Token', founder.csrf).send({ storageKey: auth.body.storageKey, ...JPEG });
    expect(done.status).toBe(200);
    expect(done.body.photoUrl).toContain(`/api/group-photos/${g.id}`);
    expect((await prisma.community.findUnique({ where: { id: g.id } }))?.photoStorageKey).toBe(auth.body.storageKey);
    expect(await prisma.auditLog.count({ where: { action: 'GROUP_PHOTO_UPDATED', targetId: g.id } })).toBeGreaterThan(0);

    // A key that belongs to another group is refused here too.
    vi.mocked(storage.headObject).mockResolvedValueOnce({ contentLength: JPEG.byteSize, contentType: JPEG.mimeType } as any);
    const other = await prisma.community.create({ data: { name: 'Other Group' } });
    const wrong = await founder.agent.post(base).set('X-CSRF-Token', founder.csrf).send({ storageKey: `communities/${other.id}/photo/11111111-1111-4111-8111-111111111111`, ...JPEG });
    expect(wrong.status).toBe(400);

    const removed = await founder.agent.delete(base).set('X-CSRF-Token', founder.csrf);
    expect(removed.body).toEqual({ photoUrl: null });
    expect((await prisma.community.findUnique({ where: { id: g.id } }))?.photoStorageKey).toBeNull();

    const plain = await member('Plain', g.id);
    expect((await plain.agent.post(`${base}/authorize`).set('X-CSRF-Token', plain.csrf).send(JPEG)).status).toBe(403);
    expect((await plain.agent.delete(base).set('X-CSRF-Token', plain.csrf)).status).toBe(403);
    const anon = agentWithUniqueIp();
    expect((await anon.post(`${base}/authorize`).send(JPEG)).status).toBeGreaterThanOrEqual(401);
  });
});

describe('Group info page members', () => {
  it('leaders first, then who is online, with "you" marked', async () => {
    const g = await prisma.community.create({ data: { name: 'Info Group' } });
    const ada = await member('Ada', g.id);
    const ben = await member('Ben', g.id);
    const cy = await member('Cy', g.id);
    const a = await createAdmin('roles-admin@test.local', 'AdminPass123!');
    await prisma.roleAssignment.create({ data: { personId: cy.person.id, roleType: 'SCOPED_LEADER', assignedByUserId: a.id, communityId: g.id } });
    await prisma.person.update({ where: { id: ben.person.id }, data: { lastSeenAt: new Date() } });

    const res = await ada.agent.get(`/api/communities/${g.id}/conversation/members`);
    expect(res.status).toBe(200);
    expect(res.body.memberCount).toBe(3);
    expect(res.body.members[0]).toMatchObject({ personId: cy.person.id, isLeader: true });
    const me = res.body.members.find((m: any) => m.personId === ada.person.id);
    expect(me).toMatchObject({ isYou: true, online: true });
    expect(res.body.members.find((m: any) => m.personId === ben.person.id).online).toBe(true);

    const outsider = await member('Dee');
    expect((await outsider.agent.get(`/api/communities/${g.id}/conversation/members`)).status).toBe(403);
  });

  it('a leader\'s messages are marked senderLeader, a member\'s are not; nobody is the founder here', async () => {
    const g = await prisma.community.create({ data: { name: 'Leader Mark Group' } });
    const ada = await member('Ada', g.id);
    const cy = await member('Cy', g.id);
    const a = await createAdmin('roles-admin2@test.local', 'AdminPass123!');
    await prisma.roleAssignment.create({ data: { personId: cy.person.id, roleType: 'SCOPED_LEADER', assignedByUserId: a.id, communityId: g.id } });
    for (const [who, body] of [[cy, 'From the leader'], [ada, 'From a member']] as const) {
      const sent = await who.agent.post(`/api/communities/${g.id}/conversation/messages`).set('X-CSRF-Token', who.csrf).send({ body });
      expect(sent.status).toBe(201);
    }
    const list = await ada.agent.get(`/api/communities/${g.id}/conversation/messages`);
    expect(list.status).toBe(200);
    const byBody = (b: string) => list.body.items.find((m: any) => m.body === b);
    expect(byBody('From the leader').senderLeader).toBe(true);
    expect(byBody('From a member').senderLeader).toBe(false);
    const people = await ada.agent.get(`/api/communities/${g.id}/conversation/members`);
    expect(people.body.members.every((m: any) => m.isFounder === false)).toBe(true);
  });
});
