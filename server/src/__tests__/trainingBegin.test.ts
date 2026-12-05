import { describe, it, expect, vi, afterEach } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { EmailService } from '../lib/email';
import { bootstrap } from './testUtils';
import { conditionsText, agreedText } from '../lib/trainingBegin';

// "Begin your training": the conditions arrive in a private chat with the founder; "Yes, I agree" opens Book 1 at once
// (the Play Store app sends it to the founder to approve instead, and shows no price).
const app = createApp();
const PASSWORD = 'GoodPass123!';
let n = 0;

function agentWithIp() {
  n += 1;
  const raw = request.agent(app);
  const ip = `10.192.${Math.floor(n / 256) % 256}.${n % 256}`;
  const methods = ['get', 'post', 'patch', 'put', 'delete'] as const;
  const w = {} as Record<(typeof methods)[number], (p: string) => request.Test>;
  for (const m of methods) w[m] = (p: string) => raw[m](p).set('X-Forwarded-For', ip);
  return w;
}
async function member(name: string, lang: 'en' | 'fr' = 'en') {
  n += 1;
  const person = await prisma.person.create({ data: { name: `${name} ${n}`, whatsappNumber: `+2378300${String(n).padStart(5, '0')}`, preferredLanguage: lang, profileCompletedAt: new Date() } });
  const email = `tb${n}@example.com`;
  await prisma.memberAccount.create({ data: { personId: person.id, email, passwordHash: await bcrypt.hash(PASSWORD, 4) } });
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
  return { person, email, agent, csrf };
}
/** The central admin's own member profile and an admin dashboard session. */
async function founder() {
  n += 1;
  const person = await prisma.person.create({ data: { name: `Evangelist Founder ${n}`, whatsappNumber: `+2378400${String(n).padStart(5, '0')}`, profileCompletedAt: new Date() } });
  const email = `tb-admin-${n}@test.local`;
  await prisma.user.create({ data: { name: 'Founder', email, passwordHash: await bcrypt.hash(PASSWORD, 4), role: 'ADMIN', personId: person.id } });
  const agent = agentWithIp();
  const { csrf } = await bootstrap(agent as any);
  const login = await agent.post('/api/auth/login').set('X-CSRF-Token', csrf).send({ email, password: PASSWORD });
  expect(login.status).toBe(200);
  return { person, agent, csrf };
}
const chatFrom = (fromId: string, toId: string) =>
  prisma.privateMessage.findMany({
    where: { senderPersonId: fromId, conversation: { OR: [{ memberPersonId: toId, initiatorPersonId: fromId }, { memberPersonId: fromId, initiatorPersonId: toId }] } },
    orderBy: { createdAt: 'asc' },
  });

afterEach(() => vi.restoreAllMocks());

const post = (who: { agent: ReturnType<typeof agentWithIp>; csrf: string }, path: string, body: Record<string, unknown> = {}) => who.agent.post(path).set('X-CSRF-Token', who.csrf).send(body);
const textsFrom = async (fromId: string, toId: string) => (await chatFrom(fromId, toId)).map((m) => m.body ?? '');

describe('The conditions text', () => {
  const base = { name: 'Grace Mbah', signature: '— The Founder', books: 16 };
  it('names the price in the web app, and nothing about price in the Play Store app', () => {
    const web = conditionsText({ ...base, french: false, price: 1200 });
    expect(web).toMatch(/Greetings, Grace/);
    expect(web).toMatch(/1,200 FCFA/);
    expect(web).toMatch(/16 books/);
    expect(web).toMatch(/Yes, I agree/);
    const store = conditionsText({ ...base, french: false, price: null });
    expect(store).not.toMatch(/FCFA|pay|price/i);
    const fr = conditionsText({ ...base, french: true, price: 1200 });
    expect(fr).toMatch(/Salutations, Grace/);
    expect(fr).toMatch(/FCFA/);
    expect(fr).toMatch(/Oui, j’accepte/);
    expect(conditionsText({ ...base, french: true, price: null })).not.toMatch(/FCFA|paie|prix/i);
  });
  it('uses the founder’s own list when he wrote one, and leaves out its price line in the Play Store app', () => {
    const custom = 'Read each book slowly.\nEach book is {{price}} FCFA.\nPass the exam.';
    const web = conditionsText({ ...base, french: false, price: 1200, custom });
    expect(web).toContain('Each book is 1,200 FCFA.');
    expect(web).not.toContain('1. 16 books');
    const store = conditionsText({ ...base, french: false, price: null, custom });
    expect(store).toContain('Read each book slowly.');
    expect(store).toContain('Pass the exam.');
    expect(store).not.toMatch(/FCFA|\{\{/);
  });
});

describe('Begin your training, then "Yes, I agree"', () => {
  it('begin sends the conditions once and opens nothing; agree opens Book 1 at once and the founder carries on in the same chat', async () => {
    const f = await founder();
    const m = await member('Trainee');
    expect((await m.agent.get('/api/member/training/agreement')).body).toMatchObject({ pending: false });

    const begin = await post(m, '/api/member/training/begin');
    expect(begin.status).toBe(200);
    expect(begin.body).toMatchObject({ enrollment: 'REQUESTED', agreed: false });
    expect(begin.body.conversationId).toEqual(expect.any(String));
    let sent = await textsFrom(f.person.id, m.person.id);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatch(/Welcome to The God Nation Leadership Academy/);
    expect(sent[0]).toMatch(/1,200 FCFA/);
    // Nothing is open yet, and the person is waiting to answer.
    expect((await m.agent.get('/api/member/exam-world')).body.training.enrollment).toBe('REQUESTED');
    expect((await m.agent.get('/api/member/training/agreement')).body).toEqual({ pending: true, conversationId: begin.body.conversationId });

    // Tapping again does not send the conditions twice and gives the same chat.
    const again = await post(m, '/api/member/training/begin');
    expect(again.body.conversationId).toBe(begin.body.conversationId);
    expect(await textsFrom(f.person.id, m.person.id)).toHaveLength(1);
    expect(await prisma.privateConversation.count({ where: { OR: [{ memberPersonId: m.person.id }, { initiatorPersonId: m.person.id }] } })).toBe(1);

    // "Yes, I agree": the book opens now, with the founder offline.
    const agree = await post(m, '/api/member/training/agree');
    expect(agree.body).toMatchObject({ enrollment: 'ACTIVE', opened: true });
    expect((await m.agent.get('/api/member/exam-world')).body.training.enrollment).toBe('ACTIVE');
    expect((await m.agent.get('/api/member/training/agreement')).body).toMatchObject({ pending: false });
    const enrollment = await prisma.trainingEnrollment.findUnique({ where: { personId: m.person.id } });
    expect(enrollment?.agreedAt).not.toBeNull();
    expect(enrollment?.activatedAt).not.toBeNull();
    // His chat shows the person’s "yes", then the founder's welcome saying Book 1 is open.
    expect(await textsFrom(m.person.id, f.person.id)).toEqual([agreedText(false)]);
    sent = await textsFrom(f.person.id, m.person.id);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatch(/Book 1 is open/);
    // The founder is told by the ordinary private-message notification.
    expect(await prisma.notification.count({ where: { type: 'PRIVATE_MESSAGE_RECEIVED', recipientPersonId: f.person.id } })).toBeGreaterThan(0);

    // Agreeing twice changes nothing.
    expect((await post(m, '/api/member/training/agree')).body).toMatchObject({ enrollment: 'ACTIVE', opened: false });
    expect(await textsFrom(m.person.id, f.person.id)).toHaveLength(1);
  });

  it('cannot agree before beginning', async () => {
    await founder();
    const m = await member('Early');
    const r = await post(m, '/api/member/training/agree');
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('NOT_BEGUN');
    expect(await prisma.trainingEnrollment.findUnique({ where: { personId: m.person.id } })).toBeNull();
  });

  it('writes in French to a French speaker, and uses the founder’s own conditions text from the dashboard', async () => {
    const f = await founder();
    await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', content: { trainingConditionsFr: 'Lisez chaque livre.\nChaque livre : {{price}} FCFA.' } }, update: { content: { trainingConditionsFr: 'Lisez chaque livre.\nChaque livre : {{price}} FCFA.' } } });
    try {
      const m = await member('Francophone', 'fr');
      await post(m, '/api/member/training/begin');
      const [text] = await textsFrom(f.person.id, m.person.id);
      expect(text).toMatch(/Bienvenue à l’Académie de leadership de The God Nation/);
      expect(text).toContain('Lisez chaque livre.');
      expect(text).toContain('Chaque livre : 1');
      await post(m, '/api/member/training/agree');
      expect(await textsFrom(m.person.id, f.person.id)).toEqual([agreedText(true)]);
    } finally {
      await prisma.settings.update({ where: { id: 'singleton' }, data: { content: {} } });
    }
  });

  it('the Play Store app: no price anywhere, nothing opens on "Yes", the founder approves and the person is then in', async () => {
    const f = await founder();
    const m = await member('Store');
    const begin = await post(m, '/api/member/training/begin', { approval: true });
    expect(begin.body.enrollment).toBe('REQUESTED');
    expect((await textsFrom(f.person.id, m.person.id))[0]).not.toMatch(/FCFA|pay/i);

    const agree = await post(m, '/api/member/training/agree', { approval: true });
    expect(agree.body).toMatchObject({ enrollment: 'REQUESTED', opened: false });
    expect((await m.agent.get('/api/member/exam-world')).body.training.enrollment).toBe('REQUESTED');
    expect((await m.agent.get('/api/member/training/agreement')).body).toMatchObject({ pending: false });
    expect(await prisma.notification.count({ where: { type: 'READ_REQUESTED', targetId: m.person.id } })).toBeGreaterThan(0);
    // The founder's approval opens it, as before.
    expect((await post(f, '/api/admin/library/trainees', { personId: m.person.id })).body.status).toBe('ACTIVE');
    expect((await m.agent.get('/api/member/exam-world')).body.training.enrollment).toBe('ACTIVE');
  });

  it('a training the founder stopped stays stopped; the founder cannot begin one with himself', async () => {
    const f = await founder();
    const m = await member('Stopped');
    await prisma.trainingEnrollment.create({ data: { personId: m.person.id, status: 'REVOKED' } });
    expect((await post(m, '/api/member/training/begin')).body.enrollment).toBe('REVOKED');
    expect(await textsFrom(f.person.id, m.person.id)).toHaveLength(0);
    expect((await post(m, '/api/member/training/agree')).body.enrollment).toBe('REVOKED');

    const self = await post({ agent: f.agent, csrf: f.csrf }, '/api/member/training/begin');
    expect([400, 401, 403]).toContain(self.status);
  });

  it('the founder\'s Students list shows when each student agreed and how far they have gone', async () => {
    const f = await founder();
    const m = await member('Listed');
    await post(m, '/api/member/training/begin');
    await post(m, '/api/member/training/agree');
    const list = await f.agent.get('/api/admin/library/trainees?status=ACTIVE');
    const row = list.body.items.find((i: { personId: string }) => i.personId === m.person.id);
    expect(row).toBeTruthy();
    expect(row.agreedAt).toEqual(expect.any(String));
    expect(row.lastProgressReminderAt).toBeNull();
    expect(row.whatsappNumber).toBe(m.person.whatsappNumber);
    expect(row.progress).toMatchObject({ personId: m.person.id, booksPassed: 0, readiness: expect.any(String) });
  });
});
