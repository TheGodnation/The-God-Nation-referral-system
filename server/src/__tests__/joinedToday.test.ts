import { describe, it, expect, vi, afterEach } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { EmailService } from '../lib/email';
import { bootstrap } from './testUtils';
import { cameroonDay } from '../lib/dailyReadings';

// "Joined today": the central admin sees who came in today or in the last 7 days, how, and who invited them, and can delete an
// account that is not genuine (only among those who joined in the last 7 days).
const app = createApp();
const PASSWORD = 'GoodPass123!';
let n = 0;
const DAY = 24 * 60 * 60 * 1000;

async function signedIn(name: string, kind: 'member' | 'admin' = 'member') {
  n += 1;
  const email = `jt${n}@example.com`;
  const person = await prisma.person.create({ data: { name: `${name} ${n}`, whatsappNumber: `+2377100${String(n).padStart(5, '0')}`, profileCompletedAt: new Date() } });
  await prisma.memberAccount.create({ data: { personId: person.id, email, passwordHash: await bcrypt.hash(PASSWORD, 4) } });
  if (kind === 'admin') await prisma.user.create({ data: { name: 'Central Admin', email: `jt-admin-${n}@test.local`, passwordHash: 'x', role: 'ADMIN', personId: person.id } });
  const ip = `10.158.${Math.floor(n / 256) % 256}.${n % 256}`;
  const raw = request.agent(app);
  const agent = { get: (p: string) => raw.get(p).set('X-Forwarded-For', ip), delete: (p: string) => raw.delete(p).set('X-Forwarded-For', ip), post: (p: string) => raw.post(p).set('X-Forwarded-For', ip) };
  const { csrf } = await bootstrap(raw as any);
  const res = await agent.post('/api/member/auth/login').set('X-CSRF-Token', csrf).send({ email, password: PASSWORD });
  if (res.body.codeRequired) {
    const spy = vi.spyOn(EmailService, 'sendMemberLoginLink').mockResolvedValue({ ok: true });
    await agent.post('/api/member/auth/login').set('X-CSRF-Token', csrf).send({ email, password: PASSWORD });
    const code = spy.mock.calls[spy.mock.calls.length - 1][0].code as string;
    await agent.post('/api/member/auth/verify-code').set('X-CSRF-Token', csrf).send({ email, code });
    spy.mockRestore();
  }
  return { person, email, agent, csrf };
}

/** A new member whose account was made `daysAgo` days ago (0 = a few minutes ago), how they joined, and who invited them. */
async function newcomer(name: string, daysAgo: number, via: string, invitedBy?: string) {
  n += 1;
  const email = `new${n}@example.com`;
  // "Today" is the Cameroon day: a few minutes ago, but never before that day began (the test also runs just after midnight there).
  const startOfToday = cameroonDay(new Date()).getTime() - 60 * 60 * 1000 + 1000;
  const when = new Date(daysAgo === 0 ? Math.max(Date.now() - 5 * 60 * 1000, startOfToday) : Date.now() - daysAgo * DAY);
  const person = await prisma.person.create({ data: { name, whatsappNumber: `+2377200${String(n).padStart(5, '0')}`, email, locationCity: 'Douala' } });
  const account = await prisma.memberAccount.create({ data: { personId: person.id, email, createdAt: when } });
  await prisma.auditLog.create({ data: { action: 'MEMBER_ACCOUNT_CREATED', targetType: 'MemberAccount', targetId: account.id, metadata: { via } } });
  if (invitedBy) await prisma.registration.create({ data: { visitorId: `v${n}`, normalizedWhatsApp: person.whatsappNumber, name, email, language: 'en', pathway: 'DISCOVER_GROW', personId: person.id, referredByPersonId: invitedBy } });
  return { person, account };
}

afterEach(() => vi.restoreAllMocks());

describe('Joined today', () => {
  it('is for the central admin only', async () => {
    const plain = await signedIn('Plain');
    expect((await plain.agent.get('/api/member/central-joined-today')).status).toBe(403);
  });

  it('lists who joined today or in the last 7 days, how, who invited them, and counts both', async () => {
    const admin = await signedIn('Boss', 'admin');
    const today = await newcomer('Today Tina', 0, 'open', admin.person.id);
    await newcomer('Google Gina', 0, 'google');
    await newcomer('Midweek Max', 3, 'signup');
    await newcomer('Old Olga', 10, 'signup');

    const day = (await admin.agent.get('/api/member/central-joined-today')).body;
    expect(day.today).toBeGreaterThanOrEqual(2);
    const names = (b: any) => b.items.map((i: any) => i.name);
    expect(names(day)).toEqual(expect.arrayContaining(['Today Tina', 'Google Gina']));
    expect(names(day)).not.toContain('Midweek Max');
    const tina = day.items.find((i: any) => i.name === 'Today Tina');
    expect(tina).toMatchObject({ personId: today.person.id, via: 'open', place: 'Douala', detailsDone: true });
    expect(tina.invitedBy).toContain('Boss');
    expect(day.items.find((i: any) => i.name === 'Google Gina').via).toBe('google');

    const week = (await admin.agent.get('/api/member/central-joined-today?days=7')).body;
    expect(names(week)).toEqual(expect.arrayContaining(['Today Tina', 'Google Gina', 'Midweek Max']));
    expect(names(week)).not.toContain('Old Olga');
    expect(week.week).toBeGreaterThan(week.today);
    expect((await admin.agent.get('/api/member/central-joined-today?days=30')).status).toBe(400);
    // Someone who has not given their name yet shows with no name (their email is the placeholder).
    const blank = await prisma.person.create({ data: { name: 'blank@example.com', whatsappNumber: '+237720999999', email: 'blank@example.com' } });
    await prisma.memberAccount.create({ data: { personId: blank.id, email: 'blank@example.com' } });
    const again = (await admin.agent.get('/api/member/central-joined-today')).body;
    expect(again.items.find((i: any) => i.personId === blank.id)).toMatchObject({ name: null, detailsDone: false });
  });

  it('also opens on the website admin', async () => {
    // Not signed in: refused.
    expect((await request(app).get('/api/admin/joined-today')).status).toBe(401);
  });

  it('deletes a newcomer (free to join again), keeps the number out when asked, and refuses anyone else', async () => {
    const admin = await signedIn('Boss', 'admin');
    const del = (id: string, body: object = {}) => admin.agent.delete(`/api/member/central-joined-today/${id}`).set('X-CSRF-Token', admin.csrf).send(body);

    const fake = await newcomer('Fake Fred', 0, 'open');
    expect((await del(fake.person.id)).status).toBe(204);
    expect(await prisma.person.findUnique({ where: { id: fake.person.id } })).toBeNull();
    expect(await prisma.memberAccount.findUnique({ where: { email: fake.account.email } })).toBeNull();
    expect((await prisma.auditLog.findFirst({ where: { action: 'PERSON_DELETED', targetId: fake.person.id } }))?.metadata).toMatchObject({ mode: 'FREE', via: 'joined-today' });

    const never = await newcomer('Never Nick', 1, 'signup');
    expect((await del(never.person.id, { mode: 'NEVER', note: 'false account' })).status).toBe(204);
    expect(await prisma.contactBlock.count({ where: { value: never.account.email } })).toBeGreaterThan(0);

    // Joined more than 7 days ago, a leader or the central admin, or nobody: refused.
    const old = await newcomer('Old Ola', 10, 'signup');
    expect((await del(old.person.id)).status).toBe(409);
    expect(await prisma.person.findUnique({ where: { id: old.person.id } })).not.toBeNull();
    expect((await del(admin.person.id)).status).toBe(409);
    expect((await del('00000000-0000-0000-0000-000000000000')).status).toBe(404);
    expect((await del(old.person.id, { mode: 'WHATEVER' })).status).toBe(400);
  });
});
