import { describe, it, expect, vi, afterEach } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { EmailService } from '../lib/email';
import { bootstrap } from './testUtils';

// Brother or sister: chosen by the member, or set by the central admin for the people from before.
const app = createApp();
const PASSWORD = 'GoodPass123!';
let n = 0;
const at = (iso: string) => new Date(iso);
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

function agentWithIp() {
  n += 1;
  const raw = request.agent(app);
  const ip = `10.157.${Math.floor(n / 256) % 256}.${n % 256}`;
  const methods = ['get', 'post', 'patch', 'put', 'delete'] as const;
  const w = {} as Record<(typeof methods)[number], (p: string) => request.Test>;
  for (const m of methods) w[m] = (p: string) => raw[m](p).set('X-Forwarded-For', ip);
  return w;
}
type Who = Awaited<ReturnType<typeof signedIn>>;
async function signedIn(name: string, kind: 'member' | 'admin' = 'member') {
  n += 1;
  const email = `sx${n}@example.com`;
  const person = await prisma.person.create({ data: { name: `${name} ${n}`, whatsappNumber: `+2377000${String(n).padStart(5, '0')}`, profileCompletedAt: new Date() } });
  await prisma.memberAccount.create({ data: { personId: person.id, email, passwordHash: await bcrypt.hash(PASSWORD, 4) } });
  if (kind === 'admin') await prisma.user.create({ data: { name: 'Central Admin', email: `sx-admin-${n}@test.local`, passwordHash: 'x', role: 'ADMIN', personId: person.id } });
  const agent = agentWithIp();
  const { csrf } = await bootstrap(agent as any);
  const res = await agent.post('/api/member/auth/login').set('X-CSRF-Token', csrf).send({ email, password: PASSWORD });
  if (res.body.codeRequired) {
    const spy = vi.spyOn(EmailService, 'sendMemberLoginLink').mockResolvedValue({ ok: true });
    await agent.post('/api/member/auth/login').set('X-CSRF-Token', csrf).send({ email, password: PASSWORD });
    const code = spy.mock.calls[spy.mock.calls.length - 1][0].code as string;
    await agent.post('/api/member/auth/verify-code').set('X-CSRF-Token', csrf).send({ email, code });
    spy.mockRestore();
  }
  return { person, agent, csrf };
}
const send = (w: Who, method: 'post' | 'put', path: string, body: unknown) => w.agent[method](path).set('X-CSRF-Token', w.csrf).send(body as object);

afterEach(() => vi.restoreAllMocks());

describe('Brother or sister', () => {
  it('the member chooses it on the profile, and /me tells the app', async () => {
    const me = await signedIn('Grace');
    expect((await me.agent.get('/api/member/auth/me')).body.member.sex).toBeNull();
    const res = await me.agent.patch('/api/member/me/profile').set('X-CSRF-Token', me.csrf).send({ sex: 'FEMALE' });
    expect(res.status).toBe(200);
    expect((await me.agent.get('/api/member/auth/me')).body.member.sex).toBe('FEMALE');
    const bad = await me.agent.patch('/api/member/me/profile').set('X-CSRF-Token', me.csrf).send({ sex: 'OTHER' });
    expect(bad.status).toBe(400);
  });

  it('any member can ask which people are brothers and sisters (only the known ones come back)', async () => {
    const me = await signedIn('Paul');
    const a = await prisma.person.create({ data: { name: 'A', whatsappNumber: `+23769${++n}111`, sex: 'MALE' } });
    const b = await prisma.person.create({ data: { name: 'B', whatsappNumber: `+23769${++n}222` } });
    const res = await me.agent.get(`/api/member/people-sex?ids=${a.id},${b.id},bad id`);
    expect(res.status).toBe(200);
    expect(res.body.sexes).toEqual({ [a.id]: 'MALE' });
  });

  it('only the central admin sets it for others, from the list of people not set yet', async () => {
    const admin = await signedIn('Founder', 'admin');
    const member = await signedIn('Ruth');
    expect((await member.agent.get('/api/member/central-people-sex')).status).toBe(403);
    const list = await admin.agent.get(`/api/member/central-people-sex?q=${encodeURIComponent(member.person.name)}`);
    expect(list.status).toBe(200);
    expect(list.body.items.map((i: { personId: string }) => i.personId)).toContain(member.person.id);
    const set = await admin.agent.patch(`/api/member/central-people-sex/${member.person.id}`).set('X-CSRF-Token', admin.csrf).send({ sex: 'FEMALE' });
    expect(set.status).toBe(200);
    expect((await prisma.person.findUnique({ where: { id: member.person.id } }))?.sex).toBe('FEMALE');
    // Set: no longer in the "not set" list.
    const again = await admin.agent.get(`/api/member/central-people-sex?q=${encodeURIComponent(member.person.name)}`);
    expect(again.body.items.map((i: { personId: string }) => i.personId)).not.toContain(member.person.id);
    expect(await prisma.auditLog.count({ where: { action: 'PERSON_SEX_SET', targetId: member.person.id } })).toBe(1);
  });

  it('the Learn page can show who the founder is (name and photo)', async () => {
    const me = await signedIn('Reader');
    const res = await me.agent.get('/api/member/contact/founder');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('founder');
  });
});
