import { describe, it, expect, vi, beforeEach } from 'vitest';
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

// "Moments from our family": the photo strip on the member Chats page and how the central admin manages it.
const app = createApp();

let ipCounter = 0;
function agentWithUniqueIp() {
  ipCounter += 1;
  const ip = `10.138.${Math.floor(ipCounter / 256) % 256}.${ipCounter % 256}`;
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
  const email = `mo${n}@example.com`;
  const person = await prisma.person.create({
    data: { name: `${name} ${n}`, whatsappNumber: `+2376556${String(n).padStart(5, '0')}`, profileCompletedAt: new Date() },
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
  const email = `moments-admin${adminN}@test.local`;
  await createAdmin(email, 'AdminPass123!');
  const agent = agentWithUniqueIp();
  const { csrf } = await bootstrap(agent as any);
  await agent.post('/api/auth/login').set('X-CSRF-Token', csrf).send({ email, password: 'AdminPass123!' });
  return { agent, csrf };
}


const JPEG = { mimeType: 'image/jpeg', byteSize: 150_000 };

// The tables are emptied between tests, so each test starts with the same six photos the migrations load in production.
const SEED = [
  ['moment-prayer', '/site/moments/prayer.jpg', 'Together in prayer', 'Ensemble dans la prière'],
  ['moment-online', '/site/moments/online.jpg', 'Together, even online', 'Ensemble, même en ligne'],
  ['moment-skills', '/site/moments/skills.jpg', 'Growing our skills', 'Développer nos compétences'],
  ['moment-leadership', '/site/moments/leadership.jpg', 'Learning to lead', 'Apprendre à diriger'],
  ['moment-community', '/site/moments/community.jpg', 'Every community has a place', 'Chaque communauté a sa place'],
  ['moment-role', '/site/moments/role.jpg', 'Everyone has a role', 'Chacun a un rôle'],
] as const;

beforeEach(async () => {
  await prisma.momentPhoto.createMany({ data: SEED.map(([id, staticPath, captionEn, captionFr], sortOrder) => ({ id, staticPath, captionEn, captionFr, sortOrder })) });
});

describe('Moments from our family', () => {
  it('starts with the six photos the founder chose, in his order, with captions in the reader\'s language', async () => {
    const m = await member('Ada');
    const en = await m.agent.get('/api/moments');
    expect(en.status).toBe(200);
    expect(en.body.items.map((i: any) => i.url)).toEqual([
      '/site/moments/prayer.jpg',
      '/site/moments/online.jpg',
      '/site/moments/skills.jpg',
      '/site/moments/leadership.jpg',
      '/site/moments/community.jpg',
      '/site/moments/role.jpg',
    ]);
    expect(en.body.items[0].caption).toBe('Together in prayer');
    const fr = await m.agent.get('/api/moments').set('X-App-Language', 'fr');
    expect(fr.body.items[0].caption).toBe('Ensemble dans la prière');
  });

  it('is only for signed-in people', async () => {
    expect((await request(app).get('/api/moments')).status).toBe(401);
  });

  it('members cannot change it; the admin can write captions, reorder, add an upload and remove a photo', async () => {
    const m = await member('Cy');
    const denied = await m.agent.patch('/api/admin/moments/moment-prayer').set('X-CSRF-Token', m.csrf).send({ captionEn: 'hack' });
    expect([401, 403]).toContain(denied.status);

    const a = await admin();
    const edit = await a.agent.patch('/api/admin/moments/moment-prayer').set('X-CSRF-Token', a.csrf).send({ captionEn: 'Praying together', captionFr: 'Prier ensemble' });
    expect(edit.status).toBe(200);
    const tooLong = await a.agent.patch('/api/admin/moments/moment-prayer').set('X-CSRF-Token', a.csrf).send({ captionEn: 'x'.repeat(61) });
    expect(tooLong.status).toBe(400);

    // Move the first photo one place later.
    expect((await a.agent.post('/api/admin/moments/moment-prayer/move').set('X-CSRF-Token', a.csrf).send({ direction: 'later' })).status).toBe(200);
    let list = await a.agent.get('/api/admin/moments');
    expect(list.body.items.slice(0, 2).map((i: any) => i.id)).toEqual(['moment-online', 'moment-prayer']);
    expect(list.body.items[1]).toMatchObject({ captionEn: 'Praying together', captionFr: 'Prier ensemble' });

    // Upload a new one: it goes last.
    const auth = await a.agent.post('/api/admin/moments/photo/authorize').set('X-CSRF-Token', a.csrf).send(JPEG);
    expect(auth.body.storageKey).toMatch(/^settings\/moments\//);
    vi.mocked(storage.headObject).mockResolvedValueOnce({ contentLength: JPEG.byteSize, contentType: JPEG.mimeType } as any);
    const added = await a.agent.post('/api/admin/moments/photo').set('X-CSRF-Token', a.csrf).send({ storageKey: auth.body.storageKey, ...JPEG });
    expect(added.status).toBe(200);
    list = await a.agent.get('/api/admin/moments');
    expect(list.body.items).toHaveLength(7);
    expect(list.body.items[6].url).toContain(`/api/moment-photos/${added.body.id}`);
    const pic = await m.agent.get(`/api/moment-photos/${added.body.id}`);
    expect(pic.status).toBe(302);

    // A key that is not a moments key is refused.
    vi.mocked(storage.headObject).mockResolvedValueOnce({ contentLength: JPEG.byteSize, contentType: JPEG.mimeType } as any);
    const wrong = await a.agent.post('/api/admin/moments/photo').set('X-CSRF-Token', a.csrf).send({ storageKey: 'communities/x/photo/11111111-1111-4111-8111-111111111111', ...JPEG });
    expect(wrong.status).toBe(400);

    // Remove one.
    expect((await a.agent.delete(`/api/admin/moments/${added.body.id}`).set('X-CSRF-Token', a.csrf)).status).toBe(200);
    expect((await a.agent.get('/api/admin/moments')).body.items).toHaveLength(6);
  });
});
