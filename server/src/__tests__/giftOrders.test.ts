import { describe, it, expect, vi, afterEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { EmailService } from '../lib/email';
import { bootstrap } from './testUtils';

// Giving through a representative: anyone (a visitor with a name and a WhatsApp number, or a member) chooses one of the online
// representatives; the representative and the central admin are alerted (bell, phone, email); the representative tells the giver
// how to give and taps "Gift received" with the amount, which records a confirmed gift in the giving totals.
const app = createApp();

let ip = 0;
function client() {
  ip += 1;
  const raw = request.agent(app);
  const methods = ['get', 'post', 'patch'] as const;
  const wrapped = {} as Record<(typeof methods)[number], (path: string) => request.Test>;
  for (const m of methods) wrapped[m] = (path: string) => raw[m](path).set('X-Forwarded-For', `10.177.${Math.floor(ip / 250)}.${ip % 250}`);
  return { raw, ...wrapped };
}
let n = 0;
async function member(name: string, opts: { admin?: boolean; online?: boolean } = {}) {
  n += 1;
  const email = `gift${n}-${Date.now()}@example.com`;
  const person = await prisma.person.create({
    data: { name, whatsappNumber: `+2376770${String(n).padStart(5, '0')}`, profileCompletedAt: new Date(), lastSeenAt: opts.online ? new Date() : null },
  });
  await prisma.memberAccount.create({ data: { personId: person.id, email } });
  if (opts.admin) await prisma.user.create({ data: { name, email: `gift-admin-${n}-${Date.now()}@test.local`, passwordHash: 'x', role: 'ADMIN', personId: person.id } });
  const c = client();
  const { csrf } = await bootstrap(c.raw as any);
  const spy = vi.spyOn(EmailService, 'sendMemberLoginLink').mockResolvedValue({ ok: true });
  await c.post('/api/member/auth/request-code').set('X-CSRF-Token', csrf).send({ email });
  const code = spy.mock.calls[spy.mock.calls.length - 1][0].code as string;
  spy.mockRestore();
  await c.post('/api/member/auth/verify-code').set('X-CSRF-Token', csrf).send({ email, code });
  return { c, csrf, person, email };
}
async function visitor() {
  const c = client();
  const { csrf } = await bootstrap(c.raw as any);
  return { c, csrf };
}

afterEach(() => vi.restoreAllMocks());

async function setup() {
  await prisma.giftOrderMessage.deleteMany();
  await prisma.giftOrder.deleteMany();
  const admin = await member('Central Founder', { admin: true });
  const rep = await member('Rita Representative', { online: true });
  const offline = await member('Otto Offline');
  const noGifts = await member('Bea Booksonly', { online: true });
  const repAgent = await prisma.paymentAgent.create({ data: { personId: rep.person.id, label: 'Douala' } });
  await prisma.paymentAgent.create({ data: { personId: offline.person.id } });
  await prisma.paymentAgent.create({ data: { personId: noGifts.person.id, gifts: false } });
  return { admin, rep, repAgent, offline, noGifts };
}

describe('the public giving page', () => {
  it('lists the representatives who look after gifts (online first), and a visitor starts a gift with a name and a WhatsApp number', async () => {
    const { rep, repAgent, noGifts } = await setup();
    const emails = vi.spyOn(EmailService, 'sendReminder').mockResolvedValue({ ok: true });
    const v = await visitor();
    const list = await v.c.get('/api/give/representatives');
    expect(list.status).toBe(200);
    expect(list.body.representatives.map((r: any) => r.name)).toEqual(['Rita Representative', 'Otto Offline']);
    expect(list.body.representatives[0]).toMatchObject({ online: true, label: 'Douala', hasWhatsApp: true });
    expect(JSON.stringify(list.body)).not.toContain(rep.person.whatsappNumber!.slice(1));
    expect(list.body.representatives.map((r: any) => r.name)).not.toContain(noGifts.person.name);

    expect((await v.c.post('/api/give/orders').set('X-CSRF-Token', v.csrf).send({ agentId: repAgent.id, name: 'Victor Visitor', phone: 'abc' })).status).toBe(400);
    const bot = await v.c.post('/api/give/orders').set('X-CSRF-Token', v.csrf).send({ agentId: repAgent.id, name: 'Spam Bot', phone: '+237600000000', website: 'x' });
    expect(bot.status).toBe(201);
    expect(await prisma.giftOrder.count()).toBe(0);

    const started = await v.c.post('/api/give/orders').set('X-CSRF-Token', v.csrf).send({ agentId: repAgent.id, name: 'Victor Visitor', phone: '+237 690 11 22 33', amount: 5000, language: 'fr' });
    expect(started.status).toBe(201);
    expect(started.body.code).toMatch(/^G-\d+$/);
    expect(started.body.whatsappUrl).toContain(`https://wa.me/${rep.person.whatsappNumber!.replace('+', '')}?text=`);
    expect(decodeURIComponent(started.body.whatsappUrl)).toContain(`Mon numéro de don est ${started.body.code}`);

    const status = await v.c.get(`/api/give/orders/${started.body.token}`);
    expect(status.body).toMatchObject({ code: started.body.code, status: 'OPEN', agentName: 'Rita Representative' });

    // The representative and the central admin are alerted in the bell (with a phone alert) and by email.
    await vi.waitFor(async () => expect(await prisma.notification.count({ where: { type: 'GIFT_ORDER_NEW' } })).toBe(2));
    await vi.waitFor(() => expect(emails).toHaveBeenCalledTimes(2));
    expect(emails.mock.calls[0][0].subject).toContain(started.body.code);
  });

  it('refuses a representative who does not look after gifts', async () => {
    const { noGifts } = await setup();
    const v = await visitor();
    const agent = await prisma.paymentAgent.findUniqueOrThrow({ where: { personId: noGifts.person.id } });
    expect((await v.c.post('/api/give/orders').set('X-CSRF-Token', v.csrf).send({ agentId: agent.id, name: 'Victor Visitor', phone: '+237690112233' })).status).toBe(404);
  });
});

describe('the representative\'s gift desk', () => {
  it('shows the visitor\'s gift with their WhatsApp, and "Gift received" records a confirmed gift in the totals', async () => {
    const { rep, repAgent, admin } = await setup();
    vi.spyOn(EmailService, 'sendReminder').mockResolvedValue({ ok: true });
    const v = await visitor();
    const started = await v.c.post('/api/give/orders').set('X-CSRF-Token', v.csrf).send({ agentId: repAgent.id, name: 'Victor Visitor', phone: '+237690112233' });
    const order = await prisma.giftOrder.findUniqueOrThrow({ where: { code: started.body.code } });

    const desk = await rep.c.get('/api/member/gift-orders/desk');
    expect(desk.body).toMatchObject({ isDesk: true, allRepresentatives: false });
    expect(desk.body.open.map((o: any) => [o.code, o.giverName, o.visitor])).toEqual([[order.code, 'Victor Visitor', true]]);
    const one = await rep.c.get(`/api/member/gift-orders/${order.id}`);
    expect(one.body).toMatchObject({ youAreAgent: true, giver: { name: 'Victor Visitor', phone: '+237690112233' } });
    expect(one.body.whatsappUrl).toContain('https://wa.me/237690112233?text=');

    const stranger = await member('Some Member');
    expect((await stranger.c.get(`/api/member/gift-orders/${order.id}`)).status).toBe(404);
    expect((await stranger.c.post(`/api/member/gift-orders/${order.id}/received`).set('X-CSRF-Token', stranger.csrf).send({ amount: 5000 })).status).toBe(403);

    expect((await admin.c.get('/api/member/gift-orders/desk')).body).toMatchObject({ isDesk: true, allRepresentatives: true });

    expect((await rep.c.post(`/api/member/gift-orders/${order.id}/received`).set('X-CSRF-Token', rep.csrf).send({ amount: 50 })).status).toBe(400);
    const done = await rep.c.post(`/api/member/gift-orders/${order.id}/received`).set('X-CSRF-Token', rep.csrf).send({ amount: 7500, reference: 'MP99887766' });
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ status: 'RECEIVED', amountReceived: 7500 });
    const gift = await prisma.gift.findFirstOrThrow({ where: { id: (await prisma.giftOrder.findUniqueOrThrow({ where: { id: order.id } })).giftId! } });
    expect(gift).toMatchObject({ status: 'CONFIRMED', amount: 7500, personId: null, kind: 'FREE_WILL', reference: 'MP99887766', payerPhone: '+237690112233' });
    expect((await rep.c.post(`/api/member/gift-orders/${order.id}/received`).set('X-CSRF-Token', rep.csrf).send({ amount: 7500 })).status).toBe(409);
    expect((await v.c.get(`/api/give/orders/${started.body.token}`)).body).toMatchObject({ status: 'RECEIVED', amountReceived: 7500 });
  });
});

describe('a member giving from the app', () => {
  it('chats with the representative, who confirms; the member is thanked and the gift counts as theirs', async () => {
    const { rep, repAgent } = await setup();
    vi.spyOn(EmailService, 'sendReminder').mockResolvedValue({ ok: true });
    const giver = await member('Grace Giver');
    const list = await giver.c.get('/api/member/gift-orders/representatives');
    expect(list.body.representatives.map((r: any) => r.name)).toContain('Rita Representative');
    const started = await giver.c.post('/api/member/gift-orders').set('X-CSRF-Token', giver.csrf).send({ agentId: repAgent.id, kind: 'TITHE' });
    expect(started.status).toBe(201);
    expect((await rep.c.post('/api/member/gift-orders').set('X-CSRF-Token', rep.csrf).send({ agentId: repAgent.id })).status).toBe(400);

    const msg = await giver.c.post(`/api/member/gift-orders/${started.body.id}/messages`).set('X-CSRF-Token', giver.csrf).send({ body: 'Hello, how do I give?' });
    expect(msg.body.messages.map((m: any) => [m.mine, m.body])).toEqual([[true, 'Hello, how do I give?']]);
    await vi.waitFor(async () => expect(await prisma.notification.count({ where: { type: 'GIFT_ORDER_MESSAGE', recipientPersonId: rep.person.id } })).toBe(1));
    await rep.c.post(`/api/member/gift-orders/${started.body.id}/messages`).set('X-CSRF-Token', rep.csrf).send({ body: 'Send it to 6xx xx xx xx, then tell me.' });

    await rep.c.post(`/api/member/gift-orders/${started.body.id}/received`).set('X-CSRF-Token', rep.csrf).send({ amount: 10000 });
    const gift = await prisma.gift.findFirstOrThrow({ where: { personId: giver.person.id } });
    expect(gift).toMatchObject({ kind: 'TITHE', amount: 10000, status: 'CONFIRMED' });
    expect(await prisma.notification.count({ where: { type: 'GIFT_CONFIRMED', recipientPersonId: giver.person.id } })).toBe(1);
    const mine = await giver.c.get('/api/member/gift-orders/representatives');
    expect(mine.body.mine.map((o: any) => o.status)).toEqual(['RECEIVED']);
  });
});

describe('the central admin\'s switch', () => {
  it('turns gifts off for one representative', async () => {
    const { repAgent } = await setup();
    await prisma.paymentAgent.update({ where: { id: repAgent.id }, data: { gifts: false } });
    const v = await visitor();
    expect((await v.c.get('/api/give/representatives')).body.representatives.map((r: any) => r.name)).toEqual(['Otto Offline']);
  });
});
