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

// The Chats list's group card: member count, a few faces (only people with a photo, leaders first), and the agreement flag.
const app = createApp();

let ipCounter = 0;
function agentWithUniqueIp() {
  ipCounter += 1;
  const ip = `10.137.${Math.floor(ipCounter / 256) % 256}.${ipCounter % 256}`;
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
  const email = `gf${n}@example.com`;
  const person = await prisma.person.create({
    data: { name: `${name} ${n}`, whatsappNumber: `+2376554${String(n).padStart(5, '0')}`, profileCompletedAt: new Date() },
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


describe('Group card faces', () => {
  it('counts leaders and members once, shows only people with a photo, leaders first, at most five', async () => {
    const g = await prisma.community.create({ data: { name: 'Faces Group' } });
    const ada = await member('Ada', g.id);
    const people = [] as Awaited<ReturnType<typeof member>>[];
    for (let i = 0; i < 6; i += 1) people.push(await member(`Photo${i}`, g.id));
    for (const [i, p] of people.entries()) {
      await prisma.person.update({ where: { id: p.person.id }, data: { photoStorageKey: `people/${p.person.id}/photo/x`, photoUpdatedAt: new Date(), lastSeenAt: new Date(Date.now() - i * 60_000) } });
    }
    const a = await createAdmin('faces-admin@test.local', 'AdminPass123!');
    // A leader who is not a member: counted once, face first.
    const lead = await prisma.person.create({ data: { name: 'Pastor Lead', whatsappNumber: '+237655499999', photoStorageKey: 'people/lead/photo/x', photoUpdatedAt: new Date(), profileCompletedAt: new Date() } });
    await prisma.roleAssignment.create({ data: { personId: lead.id, roleType: 'SCOPED_LEADER', assignedByUserId: a.id, communityId: g.id } });

    const meta = await ada.agent.get(`/api/communities/${g.id}/conversation`);
    expect(meta.status).toBe(200);
    // Ada + 6 members + the leader.
    expect(meta.body.memberCount).toBe(8);
    expect(meta.body.faces).toHaveLength(5);
    expect(meta.body.faces[0]).toMatchObject({ personId: lead.id, name: 'Pastor Lead' });
    expect(meta.body.faces.every((f: any) => typeof f.photoUrl === 'string' && f.photoUrl.length > 0)).toBe(true);
    // Ada has no photo, so she is never in the row; the most recently seen come next.
    expect(meta.body.faces.map((f: any) => f.personId)).not.toContain(ada.person.id);
    expect(meta.body.faces[1].personId).toBe(people[0].person.id);
    expect(meta.body.agreementRequired).toBe(false);
    // People seen in the last minute or so count as online now (the first photo member was just seen).
    expect(meta.body.onlineCount).toBeGreaterThanOrEqual(1);
    expect(meta.body.onlineCount).toBeLessThanOrEqual(8);
  });
});
