import crypto from 'crypto';
import { describe, it, expect, vi, afterEach } from 'vitest';
import request from 'supertest';

vi.mock('../lib/storage', () => ({
  isStorageConfigured: vi.fn(() => true),
  createUploadUrl: vi.fn(async ({ storageKey }: { storageKey: string }) => ({ url: `https://mock-r2.example/upload/${storageKey}`, expiresAt: new Date(Date.now() + 5 * 60 * 1000) })),
  createDownloadUrl: vi.fn(async ({ storageKey }: { storageKey: string }) => ({ url: `https://mock-r2.example/download/${storageKey}`, expiresAt: new Date(Date.now() + 5 * 60 * 1000) })),
  headObject: vi.fn(async () => null),
}));
// The phone alerts that go out are captured: who they go to and what they say.
const alerts: { to: string[]; payload: any }[] = [];
vi.mock('../lib/push', async (importActual) => ({
  ...(await importActual<typeof import('../lib/push')>()),
  pushToPersons: vi.fn(async (to: string[], payload: unknown) => {
    alerts.push({ to, payload });
    return { devices: to.length, sent: to.length, expired: 0, failed: 0 };
  }),
  pushToPerson: vi.fn(async (to: string, payload: unknown) => {
    alerts.push({ to: [to], payload });
    const phones = await prisma.pushSubscription.count({ where: { personId: to } });
    return { devices: phones, sent: phones, expired: 0, failed: 0 };
  }),
}));

import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { EmailService } from '../lib/email';
import * as storage from '../lib/storage';
import { bootstrap } from './testUtils';

// The ordinary alert for a message in a group or assembly: every other active member's phone is told, whoever sends it (a member,
// or the central admin), and for a text, a voice note or a photo alike.
const app = createApp();
let n = 0;
let ipCounter = 0;
afterEach(() => {
  alerts.length = 0;
});

async function person(name: string) {
  n += 1;
  return prisma.person.create({ data: { name: `${name} ${n}`, whatsappNumber: `+2377500${String(n).padStart(5, '0')}`, profileCompletedAt: new Date(), preferredLanguage: 'en' } });
}
async function group(memberIds: string[], opts: { removed?: string[] } = {}) {
  n += 1;
  const g = await prisma.community.create({ data: { name: `Assembly Alert ${n}` } });
  for (const personId of memberIds) await prisma.communityMembership.create({ data: { personId, communityId: g.id, status: 'ACTIVE' } });
  for (const personId of opts.removed ?? []) await prisma.communityMembership.create({ data: { personId, communityId: g.id, status: 'INACTIVE' } });
  return g;
}
async function signedIn(personId: string, email: string, admin = false) {
  ipCounter += 1;
  const ip = `10.151.${Math.floor(ipCounter / 256) % 256}.${ipCounter % 256}`;
  await prisma.memberAccount.create({ data: { personId, email } });
  if (admin) await prisma.user.create({ data: { name: 'Central Admin', email: `alert-admin-${n}@test.local`, passwordHash: 'x', role: 'ADMIN', personId } });
  const raw = request.agent(app);
  const { csrf } = await bootstrap(raw as any);
  const spy = vi.spyOn(EmailService, 'sendMemberLoginLink').mockResolvedValue({ ok: true });
  await raw.post('/api/member/auth/request-code').set('X-Forwarded-For', ip).set('X-CSRF-Token', csrf).send({ email });
  const code = spy.mock.calls[0][0].code as string;
  spy.mockRestore();
  await raw.post('/api/member/auth/verify-code').set('X-Forwarded-For', ip).set('X-CSRF-Token', csrf).send({ email, code });
  return { post: (path: string, body: object) => raw.post(path).set('X-Forwarded-For', ip).set('X-CSRF-Token', csrf).send(body), get: (path: string) => raw.get(path).set('X-Forwarded-For', ip) };
}
async function listOf(personEmailAgent: { get: (p: string) => any }, communityId: string) {
  return (await personEmailAgent.get(`/api/communities/${communityId}/conversation/messages`)).body;
}
const settle = () => new Promise((r) => setTimeout(r, 300));
const voice = (communityId: string) => ({ storageKey: `communities/${communityId}/attachments/${crypto.randomUUID()}`, originalFilename: 'voice-note.m4a', mimeType: 'audio/mp4', byteSize: 48_000, durationMs: 9_000 });

describe('Phone alert for a message in a group or assembly', () => {
  it('tells every other active member when a member writes, and not the writer or someone who was removed', async () => {
    const writer = await person('Writer');
    const a = await person('Alpha');
    const b = await person('Beta');
    const gone = await person('Gone');
    const g = await group([writer.id, a.id, b.id], { removed: [gone.id] });
    const w = await signedIn(writer.id, `alert-writer-${n}@example.com`);
    expect((await w.post(`/api/communities/${g.id}/conversation/messages`, { body: 'Good morning family' })).status).toBe(201);
    await settle();
    expect(alerts).toHaveLength(1);
    expect(alerts[0].to.sort()).toEqual([a.id, b.id].sort());
    expect(alerts[0].payload.title).toContain(writer.name);
    expect(alerts[0].payload.body).toBe('Good morning family');
    expect(alerts[0].payload.url).toBe(`/member/chats/group/${g.id}`);
  });

  it('does the same when the central admin writes, and for a voice note that is not part of a teaching', async () => {
    const admin = await person('Admin');
    const a = await person('Alpha');
    const b = await person('Beta');
    const g = await group([admin.id, a.id, b.id]);
    const ad = await signedIn(admin.id, `alert-admin-${n}@example.com`, true);
    vi.mocked(storage.headObject).mockResolvedValue({ contentLength: 48_000, contentType: 'audio/mp4' } as any);
    expect((await ad.post(`/api/communities/${g.id}/conversation/messages`, { body: 'Welcome everyone' })).status).toBe(201);
    await settle();
    expect(alerts).toHaveLength(1);
    expect(alerts[0].to.sort()).toEqual([a.id, b.id].sort());
    expect((await ad.post(`/api/communities/${g.id}/conversation/messages`, { attachments: [voice(g.id)] })).status).toBe(201);
    await settle();
    expect(alerts).toHaveLength(2);
    expect(alerts[1].to.sort()).toEqual([a.id, b.id].sort());
    expect(alerts[1].payload.body).toContain('Voice message');
    vi.mocked(storage.headObject).mockResolvedValue(null);
  });
});

describe('A voice note stays in the chat after it is sent', () => {
  it('is still there, with its length, when the chat is opened again, for the sender and for the others', async () => {
    const sender = await person('Sender');
    const other = await person('Other');
    const g = await group([sender.id, other.id]);
    const s = await signedIn(sender.id, `keep-sender-${n}@example.com`);
    const o = await signedIn(other.id, `keep-other-${n}@example.com`);
    vi.mocked(storage.headObject).mockResolvedValue({ contentLength: 48_000, contentType: 'audio/mp4' } as any);
    expect((await s.post(`/api/communities/${g.id}/conversation/messages`, { body: 'Hello' })).status).toBe(201);
    const sent = await s.post(`/api/communities/${g.id}/conversation/messages`, { attachments: [voice(g.id)] });
    expect(sent.status).toBe(201);
    for (const who of [s, o]) {
      const list = await listOf(who, g.id);
      const note = list.items.find((m: any) => m.id === sent.body.id);
      expect(note, 'the voice note is in the list').toBeTruthy();
      expect(note.deleted).toBe(false);
      expect(note.attachments).toHaveLength(1);
      expect(note.attachments[0]).toMatchObject({ mimeType: 'audio/mp4', byteSize: 48_000, durationMs: 9_000 });
      expect(list.items.some((m: any) => m.body === 'Hello')).toBe(true);
    }
    vi.mocked(storage.headObject).mockResolvedValue(null);
  });
});

describe('Who has notifications on in a group, and a test alert', () => {
  it('shows the administrator how many members have notifications on and who has not yet, and lets them send a test alert to one member', async () => {
    const admin = await person('Admin');
    const on = await person('With Phone');
    const off = await person('No Phone');
    const outsider = await person('Outsider');
    const g = await group([admin.id, on.id, off.id]);
    await prisma.pushSubscription.create({ data: { personId: on.id, endpoint: `https://push.example/${crypto.randomUUID()}`, p256dh: 'p', auth: 'a' } });
    const ad = await signedIn(admin.id, `notif-admin-${n}@example.com`, true);
    const member = await signedIn(off.id, `notif-member-${n}@example.com`);

    const list = await ad.get(`/api/communities/${g.id}/conversation/notifications`);
    expect(list.status).toBe(200);
    expect(list.body).toMatchObject({ total: 3, on: 1 });
    expect(list.body.members.map((m: any) => [m.name, m.on])).toEqual([[admin.name, false], [off.name, false], [on.name, true]]); // those without first
    // An ordinary member cannot see it, nor send test alerts.
    expect((await member.get(`/api/communities/${g.id}/conversation/notifications`)).status).toBe(403);
    expect((await member.post(`/api/communities/${g.id}/conversation/notifications/test`, { personId: on.id })).status).toBe(403);

    const sent = await ad.post(`/api/communities/${g.id}/conversation/notifications/test`, { personId: on.id });
    expect(sent.status).toBe(200);
    expect(sent.body).toMatchObject({ devices: 1, sent: 1 });
    expect(alerts.at(-1)!.payload.title).toContain(`Test alert from ${admin.name}`);
    expect((await ad.post(`/api/communities/${g.id}/conversation/notifications/test`, { personId: off.id })).body).toMatchObject({ devices: 0 });
    expect((await ad.post(`/api/communities/${g.id}/conversation/notifications/test`, { personId: outsider.id })).status).toBe(404);
  });

  it('lets anyone send a test alert to their own phones, and says how many phones it went to', async () => {
    const me = await person('Self Test');
    await prisma.pushSubscription.create({ data: { personId: me.id, endpoint: `https://push.example/${crypto.randomUUID()}`, p256dh: 'p', auth: 'a' } });
    const agent = await signedIn(me.id, `self-test-${n}@example.com`);
    const res = await agent.post('/api/notifications/push/test', {});
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ devices: 1, sent: 1, appDevices: 0 });
    expect(alerts.at(-1)).toMatchObject({ to: [me.id] });
  });
});
