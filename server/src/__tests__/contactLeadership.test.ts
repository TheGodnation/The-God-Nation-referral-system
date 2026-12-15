import { describe, it, expect, vi, afterEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { EmailService } from '../lib/email';
import { bootstrap } from './testUtils';

// "Contact The God Nation leadership team": a visitor's message (name, WhatsApp, topic) lands in the founder's app with an
// alert; the founder answers on WhatsApp (greeting written), sends the sign-up link to someone who wants to join, and marks it
// answered. A member opens a private chat with the founder.
const app = createApp();

let ip = 0;
function client() {
  ip += 1;
  const raw = request.agent(app);
  const methods = ['get', 'post'] as const;
  const wrapped = {} as Record<(typeof methods)[number], (path: string) => request.Test>;
  for (const m of methods) wrapped[m] = (path: string) => raw[m](path).set('X-Forwarded-For', `10.188.${Math.floor(ip / 250)}.${ip % 250}`);
  return { raw, ...wrapped };
}
let n = 0;
async function member(name: string, opts: { admin?: boolean } = {}) {
  n += 1;
  const email = `contact${n}-${Date.now()}@example.com`;
  const person = await prisma.person.create({ data: { name, whatsappNumber: `+2376880${String(n).padStart(5, '0')}`, profileCompletedAt: new Date() } });
  await prisma.memberAccount.create({ data: { personId: person.id, email } });
  if (opts.admin) await prisma.user.create({ data: { name, email: `contact-admin-${n}-${Date.now()}@test.local`, passwordHash: 'x', role: 'ADMIN', personId: person.id, createdAt: new Date('2000-01-01') } });
  const c = client();
  const { csrf } = await bootstrap(c.raw as any);
  const spy = vi.spyOn(EmailService, 'sendMemberLoginLink').mockResolvedValue({ ok: true });
  await c.post('/api/member/auth/request-code').set('X-CSRF-Token', csrf).send({ email });
  const code = spy.mock.calls[spy.mock.calls.length - 1][0].code as string;
  spy.mockRestore();
  await c.post('/api/member/auth/verify-code').set('X-CSRF-Token', csrf).send({ email, code });
  return { c, csrf, person };
}

afterEach(() => vi.restoreAllMocks());

describe('a visitor writes to the leadership team', () => {
  it('needs a WhatsApp number or an email; lands in the founder\'s app with an alert, WhatsApp and sign-up buttons; then answered', async () => {
    await prisma.contactMessage.deleteMany();
    const founder = await member('Founding Leader', { admin: true });
    const v = client();
    const { csrf } = await bootstrap(v.raw as any);
    expect((await v.post('/api/contact').set('X-CSRF-Token', csrf).send({ name: 'Paul', message: 'Hi', language: 'en' })).status).toBe(400);
    const sent = await v.post('/api/contact').set('X-CSRF-Token', csrf).send({ name: 'Paul Visitor', whatsapp: '+237 690 11 22 33', topic: 'JOINING', message: 'How do I join?', language: 'fr' });
    expect(sent.status).toBe(201);
    await vi.waitFor(async () => expect(await prisma.notification.count({ where: { type: 'CONTACT_MESSAGE_NEW', recipientPersonId: founder.person.id } })).toBe(1));

    const stranger = await member('Some Member');
    expect((await stranger.c.get('/api/member/contact/messages')).status).toBe(403);

    const list = await founder.c.get('/api/member/contact/messages');
    expect(list.status).toBe(200);
    const m = list.body.waiting[0];
    expect(m).toMatchObject({ name: 'Paul Visitor', topic: 'JOINING', email: null, message: 'How do I join?' });
    expect(m.whatsappUrl).toContain('https://wa.me/237690112233?text=');
    expect(decodeURIComponent(m.whatsappUrl)).toContain("Bonjour Paul, ici l'équipe de direction de The God Nation");
    expect(decodeURIComponent(m.signupUrl)).toContain('/member/join?lang=fr');

    const done = await founder.c.post(`/api/member/contact/messages/${m.id}/answered`).set('X-CSRF-Token', founder.csrf).send({});
    expect(done.body.waiting).toHaveLength(0);
    expect(done.body.answered.map((a: any) => a.name)).toEqual(['Paul Visitor']);
  });
});

describe('a member writes to the leadership team', () => {
  it('opens a private chat with the founder, the same one each time', async () => {
    await member('Founding Leader Two', { admin: true });
    const m = await member('Mary Member');
    const first = await m.c.post('/api/member/contact/leadership-chat').set('X-CSRF-Token', m.csrf).send({});
    expect(first.status).toBe(200);
    const conv = await prisma.privateConversation.findUniqueOrThrow({ where: { id: first.body.conversationId } });
    expect([conv.memberPersonId, conv.initiatorPersonId]).toContain(m.person.id);
    expect((await m.c.post('/api/member/contact/leadership-chat').set('X-CSRF-Token', m.csrf).send({})).body.conversationId).toBe(first.body.conversationId);
  });

  it('opens a blank chat with the founder\'s greeting, once, and never talks over a chat that already has words', async () => {
    const admin = await member('Founding Leader Three', { admin: true });
    const m = await member('Greeted Member');
    const first = await m.c.post('/api/member/contact/leadership-chat').set('X-CSRF-Token', m.csrf).send({});
    const texts = async (id: string) => (await prisma.privateMessage.findMany({ where: { conversationId: id }, orderBy: { createdAt: 'asc' } })).map((x) => ({ by: x.senderPersonId, body: x.body }));
    let all = await texts(first.body.conversationId);
    expect(all).toHaveLength(1);
    expect(all[0].by).toBe(admin.person.id);
    expect(all[0].body).toMatch(/What can I do for you today\?/);
    // Tapping again does not greet again.
    await m.c.post('/api/member/contact/leadership-chat').set('X-CSRF-Token', m.csrf).send({});
    expect(await texts(first.body.conversationId)).toHaveLength(1);
  });

  it('greets in French a French speaker', async () => {
    await member('Founding Leader Four', { admin: true });
    const m = await member('Francophone Greeted');
    await prisma.person.update({ where: { id: m.person.id }, data: { preferredLanguage: 'fr' } });
    const r = await m.c.post('/api/member/contact/leadership-chat').set('X-CSRF-Token', m.csrf).send({});
    const [msg] = await prisma.privateMessage.findMany({ where: { conversationId: r.body.conversationId } });
    expect(msg.body).toMatch(/Que puis-je faire pour vous aujourd/);
  });
});
