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

describe('the public support page', () => {
  it('shows how to give and the representatives (online first), each with a WhatsApp link already written; nothing to fill in', async () => {
    const { rep, noGifts } = await setup();
    await prisma.settings.upsert({ where: { id: 'singleton' }, update: { givingInstructionsEn: 'MTN MoMo 677 00 00 00', givingInstructionsFr: 'MTN MoMo 677 00 00 00 (fr)' }, create: { id: 'singleton', givingInstructionsEn: 'MTN MoMo 677 00 00 00', givingInstructionsFr: 'MTN MoMo 677 00 00 00 (fr)' } as any });
    const v = await visitor();
    const list = await v.c.get('/api/give/representatives?lang=fr');
    expect(list.status).toBe(200);
    expect(list.body.instructions).toBe('MTN MoMo 677 00 00 00 (fr)');
    expect(list.body.representatives.map((r: any) => r.name)).toEqual(['Rita Representative', 'Otto Offline']);
    expect(list.body.representatives.map((r: any) => r.name)).not.toContain(noGifts.person.name);
    const url = list.body.representatives[0].whatsappUrl as string;
    expect(url).toContain(`https://wa.me/${rep.person.whatsappNumber!.replace('+', '')}?text=`);
    expect(decodeURIComponent(url)).toContain("j'ai donné pour soutenir The God Nation");
    expect((await v.c.post('/api/give/orders').send({})).status).not.toBe(201);
  });
});

describe('a representative records support from WhatsApp', () => {
  it('records it at once as received, in the giving totals; only a representative can', async () => {
    const { rep, admin } = await setup();
    const stranger = await member('Some Member');
    expect((await stranger.c.post('/api/member/gift-orders/record').set('X-CSRF-Token', stranger.csrf).send({ name: 'Victor Visitor', amount: 5000 })).status).toBe(403);
    expect((await rep.c.post('/api/member/gift-orders/record').set('X-CSRF-Token', rep.csrf).send({ name: 'Victor Visitor', amount: 50 })).status).toBe(400);
    const done = await rep.c.post('/api/member/gift-orders/record').set('X-CSRF-Token', rep.csrf).send({ name: 'Victor Visitor', phone: '+237690112233', amount: 7500, kind: 'TITHE', reference: 'MP99887766' });
    expect(done.status).toBe(201);
    const gift = await prisma.gift.findFirstOrThrow({ where: { reference: 'MP99887766' } });
    expect(gift).toMatchObject({ status: 'CONFIRMED', amount: 7500, personId: null, kind: 'TITHE', payerPhone: '+237690112233' });
    const desk = await rep.c.get('/api/member/gift-orders/desk');
    expect(desk.body).toMatchObject({ isDesk: true, canRecord: true, allRepresentatives: false });
    expect(desk.body.recent.map((o: any) => [o.giverName, o.amountReceived])).toEqual([['Victor Visitor', 7500]]);
    // The central admin is the first representative: they can always record support received on WhatsApp too.
    expect((await admin.c.get('/api/member/gift-orders/desk')).body).toMatchObject({ isDesk: true, allRepresentatives: true, canRecord: true });
    expect((await admin.c.post('/api/member/gift-orders/record').set('X-CSRF-Token', admin.csrf).send({ name: 'Wendy WhatsApp', amount: 2000 })).status).toBe(201);
    expect(await prisma.paymentAgent.findUnique({ where: { personId: admin.person.id } })).toMatchObject({ active: true, gifts: true });
  });
});

describe('a member giving from the app', () => {
  it('chats with the representative, who confirms; the member is thanked and the gift counts as theirs', async () => {
    const { rep, repAgent } = await setup();
    vi.spyOn(EmailService, 'sendReminder').mockResolvedValue({ ok: true });
    const giver = await member('Grace Giver');
    const list = await giver.c.get('/api/member/gift-orders/representatives');
    expect(list.body.representatives.map((r: any) => r.name)).toContain('Rita Representative');
    const started = await giver.c.post('/api/member/gift-orders').set('X-CSRF-Token', giver.csrf).send({ agentId: repAgent.id });
    expect(started.status).toBe(201);
    // Tapping the same representative again opens the same chat.
    expect((await giver.c.post('/api/member/gift-orders').set('X-CSRF-Token', giver.csrf).send({ agentId: repAgent.id })).body.id).toBe(started.body.id);
    await vi.waitFor(async () => expect(await prisma.notification.count({ where: { type: 'GIFT_ORDER_NEW', recipientPersonId: rep.person.id } })).toBe(1));
    expect((await rep.c.post('/api/member/gift-orders').set('X-CSRF-Token', rep.csrf).send({ agentId: repAgent.id })).status).toBe(400);

    const msg = await giver.c.post(`/api/member/gift-orders/${started.body.id}/messages`).set('X-CSRF-Token', giver.csrf).send({ body: 'Hello, how do I give?' });
    expect(msg.body.messages.map((m: any) => [m.mine, m.body])).toEqual([[true, 'Hello, how do I give?']]);
    await vi.waitFor(async () => expect(await prisma.notification.count({ where: { type: 'GIFT_ORDER_MESSAGE', recipientPersonId: rep.person.id } })).toBe(1));
    await rep.c.post(`/api/member/gift-orders/${started.body.id}/messages`).set('X-CSRF-Token', rep.csrf).send({ body: 'Send it to 6xx xx xx xx, then tell me.' });

    await rep.c.post(`/api/member/gift-orders/${started.body.id}/received`).set('X-CSRF-Token', rep.csrf).send({ amount: 10000, kind: 'TITHE' });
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
    const giver = await member('Grace Giver');
    expect((await giver.c.post('/api/member/gift-orders').set('X-CSRF-Token', giver.csrf).send({ agentId: repAgent.id })).status).toBe(404);
  });
});
