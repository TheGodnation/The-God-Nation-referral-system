import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { EmailService } from '../lib/email';
import { bookFilename, currentClinicBook, moveBookChatsToAdminProfile, processClinicAutoSend, refreshSentFrenchCopies, setClinicAutoSend } from '../lib/clinic';
import { createAdmin, createLeader } from './helpers';
import { bootstrap } from './testUtils';

// Storage is off in tests, except where a test switches it on to see the book attached to the message.
const storage = vi.hoisted(() => ({ on: false, copies: [] as { sourceKey: string; destKey: string }[] }));
vi.mock('../lib/storage', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/storage')>();
  return {
    ...real,
    isStorageConfigured: () => storage.on || real.isStorageConfigured(),
    copyObject: async (p: { sourceKey: string; destKey: string }) => {
      storage.copies.push(p);
    },
  };
});

// Dominion Clinic: the monthly book is SENT to members — by their leader in one
// tap, by the central admin to everyone, or automatically after two days — and
// only a member it was sent to can open it. A teaching can point at the part of
// the book it is taught from.
const app = createApp();
const HOUR = 60 * 60 * 1000;

let ip = 0;
function agentWithUniqueIp() {
  ip += 1;
  const raw = request.agent(app);
  const methods = ['get', 'post', 'patch', 'put', 'delete'] as const;
  const wrapped = {} as Record<(typeof methods)[number], (path: string) => request.Test>;
  for (const m of methods) wrapped[m] = (path: string) => raw[m](path).set('X-Forwarded-For', `10.156.0.${ip}`);
  return wrapped;
}
let n = 0;
async function memberSignIn(personId: string) {
  n += 1;
  const email = `clinic${n}@example.com`;
  await prisma.memberAccount.create({ data: { personId, email } });
  const spy = vi.spyOn(EmailService, 'sendMemberLoginLink').mockResolvedValue({ ok: true });
  const agent = agentWithUniqueIp();
  const { csrf } = await bootstrap(agent as any);
  await agent.post('/api/member/auth/request-code').set('X-CSRF-Token', csrf).send({ email });
  const code = spy.mock.calls[0][0].code as string;
  spy.mockRestore();
  await agent.post('/api/member/auth/verify-code').set('X-CSRF-Token', csrf).send({ email, code });
  return { agent, csrf };
}
const person = (name: string, language: 'en' | 'fr' = 'en') => {
  n += 1;
  return prisma.person.create({ data: { name, whatsappNumber: `+2376660${String(n).padStart(5, '0')}`, preferredLanguage: language, profileCompletedAt: new Date() } });
};

// The letter ready to go with a book is the one of December 2026: the tests about it use a December book, whatever today is.
const DECEMBER = new Date('2026-12-01T00:00:00Z');
async function world(startedHoursAgo = 1, startDate = new Date(Date.now() - startedHoursAgo * HOUR)) {
  const admin = await createAdmin('clinic-admin@test.local', 'AdminPass123!');
  const hq = await prisma.community.create({ data: { name: 'Assembly' } });
  const devotional = await prisma.monthlyDevotional.create({
    data: { titleEn: 'Kingdom Secrets', titleFr: 'Secrets du Royaume', contentEn: 'x', status: 'PUBLISHED', startDate, endDate: new Date(Date.now() + 20 * 24 * HOUR) },
  });
  const book = await prisma.libraryBook.create({ data: { kind: 'DEVOTIONAL', titleEn: 'Kingdom Secrets', titleFr: 'Secrets du Royaume', devotionalId: devotional.id, storageKey: 'books/k.pdf', byteSize: 10, pageCount: 40 } });
  const member = async (name: string, language: 'en' | 'fr' = 'en') => {
    const p = await person(name, language);
    await prisma.communityMembership.create({ data: { personId: p.id, communityId: hq.id, status: 'ACTIVE' } });
    return p;
  };
  const leader = async (name: string) => {
    const { user } = await createLeader(name, `${name.toLowerCase().replace(/\W/g, '')}@test.local`, `CL${n}${name.slice(0, 3).toUpperCase()}`);
    const p = await member(name);
    await prisma.user.update({ where: { id: user.id }, data: { personId: p.id } });
    await prisma.roleAssignment.create({ data: { personId: p.id, roleType: 'SCOPED_LEADER', communityId: hq.id, assignedByUserId: admin.id } });
    return { user, p, email: `${name.toLowerCase().replace(/\W/g, '')}@test.local` };
  };
  const follow = (leaderId: string, personId: string) =>
    prisma.followUpAssignment.create({ data: { followerId: leaderId, followedPersonId: personId, contextType: 'COMMUNITY', contextId: hq.id, assignedByUserId: admin.id } });
  return { admin, hq, devotional, book, member, leader, follow };
}
async function login(email: string, password: string) {
  const agent = agentWithUniqueIp();
  const { csrf } = await bootstrap(agent as any);
  await agent.post('/api/auth/login').set('X-CSRF-Token', csrf).send({ email, password });
  return { agent, csrf };
}

describe('this month\'s book', () => {
  it('is the newest published monthly book that is running now and has a file', async () => {
    const w = await world();
    expect((await currentClinicBook())?.bookId).toBe(w.book.id);
    await prisma.monthlyDevotional.update({ where: { id: w.devotional.id }, data: { status: 'DRAFT' } });
    expect(await currentClinicBook()).toBeNull();
  });
});

describe('only the central admin sends the book', () => {
  it('a leader sees how many of their people have it, but cannot send it: nobody can open it until the central admin sends it', async () => {
    const w = await world();
    const lead = await w.leader('Leader Lea');
    const en = await w.member('English Eve');
    const had = await w.member('Had It');
    for (const p of [en, had]) await w.follow(lead.p.id, p.id);
    await prisma.bookDelivery.create({ data: { personId: had.id, bookId: w.book.id, via: 'ADMIN' } });
    const { agent, csrf } = await login(lead.email, 'password123');
    expect((await agent.get('/api/leader/clinic')).body).toMatchObject({ people: 2, sent: 1, waiting: 1, book: { id: w.book.id } });
    const res = await agent.post('/api/leader/clinic/send').set('X-CSRF-Token', csrf).send({});
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/Only the central admin/);
    expect(await prisma.bookDelivery.count({ where: { personId: en.id } })).toBe(0);
  });
});

describe('only a member the book was sent to can open it', () => {
  it('refuses the book until it is sent, then opens; the central admin always can; the member list says which are sent', async () => {
    const w = await world();
    const a = await w.member('Not sent');
    const b = await w.member('Sent');
    await prisma.bookDelivery.create({ data: { personId: b.id, bookId: w.book.id, via: 'LEADER' } });
    const ma = await memberSignIn(a.id);
    const mb = await memberSignIn(b.id);
    expect((await ma.agent.get(`/api/member/library/books/${w.book.id}`)).status).toBe(404);
    expect((await mb.agent.get(`/api/member/library/books/${w.book.id}`)).status).toBe(200);

    const worldA = (await ma.agent.get('/api/member/exam-world')).body;
    expect(worldA.devotionals[0]).toMatchObject({ bookId: w.book.id, bookSent: false });
    expect((await mb.agent.get('/api/member/exam-world')).body.devotionals[0].bookSent).toBe(true);

    // The central admin's own profile can always read it.
    const owner = await w.member('Owner');
    await prisma.user.update({ where: { id: w.admin.id }, data: { personId: owner.id } });
    const mo = await memberSignIn(owner.id);
    expect((await mo.agent.get(`/api/member/library/books/${w.book.id}`)).status).toBe(200);
  });
});

describe('the central admin sends it to everyone, and the fallback sends it after two days', () => {
  it('send-all reaches everyone who does not have it, as a message from the central administration', async () => {
    const w = await world();
    const people = [await w.member('One'), await w.member('Two')];
    await prisma.bookDelivery.create({ data: { personId: people[0].id, bookId: w.book.id, via: 'LEADER' } });
    const { agent, csrf } = await login('clinic-admin@test.local', 'AdminPass123!');
    expect((await agent.get('/api/admin/cells/clinic')).body).toMatchObject({ members: 2, sent: 1, waiting: 1 });
    const res = await agent.post('/api/admin/cells/clinic/send-all').set('X-CSRF-Token', csrf).send({});
    expect(res.body).toEqual({ sent: 1, alreadyHad: 1 });
    expect(await prisma.bookDelivery.count({ where: { personId: people[1].id, via: 'ADMIN' } })).toBe(1);
    const chat = await prisma.privateConversation.findFirstOrThrow({ where: { memberPersonId: people[1].id, initiatorUserId: w.admin.id }, include: { messages: true } });
    expect(chat.messages[0].senderUserId).toBe(w.admin.id);
  });

  it('sends nothing by itself until the central admin switches automatic sending on', async () => {
    const w = await world(60);
    await w.leader('Leader Off');
    await w.member('Member Off');
    await setClinicAutoSend(false);
    expect(await processClinicAutoSend()).toBe(0);
    expect(await prisma.bookDelivery.count({ where: { bookId: w.book.id } })).toBe(0);
  });

  it('the fallback waits two days (leaders get it at once), then sends to the rest, once', async () => {
    await setClinicAutoSend(true);
    const w = await world(1); // the book opened an hour ago
    const lead = await w.leader('Leader Lea');
    const member = await w.member('Waiting Wendy');
    expect(await processClinicAutoSend()).toBe(1); // only the leader
    expect(await prisma.bookDelivery.count({ where: { personId: lead.p.id, via: 'AUTO' } })).toBe(1);
    expect(await prisma.bookDelivery.count({ where: { personId: member.id } })).toBe(0);

    expect(await processClinicAutoSend(new Date(Date.now() + 50 * HOUR))).toBe(1);
    expect(await prisma.bookDelivery.count({ where: { personId: member.id, via: 'AUTO' } })).toBe(1);
    expect(await processClinicAutoSend(new Date(Date.now() + 60 * HOUR))).toBe(0);
  });

  it('a member who joins later waits two days from joining, not from the start of the month', async () => {
    await setClinicAutoSend(true);
    const w = await world(10 * 24); // opened ten days ago
    const late = await w.member('Late Joiner');
    expect(await processClinicAutoSend()).toBe(0); // joined just now
    expect(await processClinicAutoSend(new Date(Date.now() + 49 * HOUR))).toBe(1);
    void late;
    await setClinicAutoSend(false);
  });

  it('the central admin chooses: one assembly, or the members they pick; the message opens the book; and they switch automatic sending', async () => {
    const w = await world();
    const a = await w.member('Picked Paula');
    const b = await w.member('Picked Peter');
    const { agent, csrf } = await login('clinic-admin@test.local', 'AdminPass123!');
    const found = await agent.get('/api/admin/cells/clinic/people?search=picked');
    expect(found.body.items.map((x: any) => x.name).sort()).toEqual(['Picked Paula', 'Picked Peter']);
    expect((await agent.post('/api/admin/cells/clinic/send').set('X-CSRF-Token', csrf).send({})).status).toBe(400);
    const sent = await agent.post('/api/admin/cells/clinic/send').set('X-CSRF-Token', csrf).send({ personIds: [a.id] });
    expect(sent.body).toEqual({ sent: 1, alreadyHad: 0 });
    // The private message carries the link that opens the book.
    expect(await prisma.privateMessage.count({ where: { body: { contains: `/member/read/${w.book.id}` } } })).toBe(1);
    expect((await agent.get('/api/admin/cells/clinic/people?search=picked')).body.items.find((x: any) => x.name === 'Picked Paula').hasBook).toBe(true);
    const groups = await agent.get('/api/admin/cells/clinic/communities');
    expect(groups.body.items.length).toBeGreaterThan(0);
    const community = await prisma.communityMembership.findFirstOrThrow({ where: { personId: b.id, status: 'ACTIVE' } });
    const viaGroup = await agent.post('/api/admin/cells/clinic/send').set('X-CSRF-Token', csrf).send({ communityId: community.communityId });
    expect(viaGroup.body.sent).toBeGreaterThanOrEqual(1);
    expect(await prisma.bookDelivery.count({ where: { personId: b.id } })).toBe(1);
    expect((await agent.get('/api/admin/cells/clinic')).body.autoSend).toBe(false);
    expect((await agent.put('/api/admin/cells/clinic/auto-send').set('X-CSRF-Token', csrf).send({ on: true })).body).toEqual({ autoSend: true });
    expect((await agent.get('/api/admin/cells/clinic')).body.autoSend).toBe(true);
    await setClinicAutoSend(false);
  });
});

describe('the central admin\'s message goes with the book', () => {
  it('goes with the book in each member\'s language (the one ready for December 2026), with the link; a leader keeps the short line', async () => {
    const w = await world(1, DECEMBER);
    const en = await w.member('English Reader');
    const fr = await w.member('Lecteur Français', 'fr');
    const { agent, csrf } = await login('clinic-admin@test.local', 'AdminPass123!');
    const status = (await agent.get('/api/admin/cells/clinic')).body;
    expect(status.message).toMatchObject({ saved: false });
    expect(status.message.en).toMatch(/^Shalom, Kingdom Citizen!/);
    expect(status.message.fr).toMatch(/^Shalom, citoyen du Royaume !/);
    await agent.post('/api/admin/cells/clinic/send-all').set('X-CSRF-Token', csrf).send({});
    const bodyOf = async (personId: string) => (await prisma.privateConversation.findFirstOrThrow({ where: { memberPersonId: personId, initiatorUserId: w.admin.id }, include: { messages: true } })).messages[0].body;
    const enBody = await bodyOf(en.id);
    expect(enBody).toContain('What if every morning began with a word from God');
    expect(enBody).toContain(`Open the book:* `);
    expect(enBody).toContain(`/member/read/${w.book.id}`);
    expect(await bodyOf(fr.id)).toContain('Et si chaque matin commençait');
    expect((await prisma.bookDelivery.findFirstOrThrow({ where: { personId: en.id } })).announcedAt).not.toBeNull();
    expect((await agent.get('/api/admin/cells/clinic')).body.messageWaiting).toBe(0);
  });

  it('sends a test to the central admin only (English then French), records no delivery and reaches nobody else', async () => {
    const w = await world(1, DECEMBER);
    const other = await w.member('Other Member');
    const adminPerson = await person('Founder Person');
    await prisma.user.update({ where: { id: w.admin.id }, data: { personId: adminPerson.id } });
    const { agent, csrf } = await login('clinic-admin@test.local', 'AdminPass123!');
    const res = await agent.post('/api/admin/cells/clinic/message/test').set('X-CSRF-Token', csrf).send({});
    expect(res.body).toEqual({ sent: 2 });
    const chat = await prisma.privateConversation.findFirstOrThrow({ where: { memberPersonId: adminPerson.id, initiatorUserId: w.admin.id }, include: { messages: { orderBy: { createdAt: 'asc' } } } });
    expect(chat.messages.map((m) => m.body.slice(0, 40))).toEqual([expect.stringContaining('Shalom, Kingdom Citizen'), expect.stringContaining('Shalom, citoyen du Royaume')]);
    expect(chat.messages[1].body).toContain(`/member/read/${w.book.id}`);
    expect(await prisma.bookDelivery.count()).toBe(0);
    expect(await prisma.privateConversation.count({ where: { memberPersonId: other.id } })).toBe(0);
  });

  it('attaches the book itself (a copy of the PDF in each private chat) instead of a link, when storage is on', async () => {
    storage.on = true;
    storage.copies.length = 0;
    try {
      const w = await world(1, DECEMBER);
      const reader = await w.member('Book Reader');
      const { agent, csrf } = await login('clinic-admin@test.local', 'AdminPass123!');
      await agent.post('/api/admin/cells/clinic/send-all').set('X-CSRF-Token', csrf).send({});
      const chat = await prisma.privateConversation.findFirstOrThrow({ where: { memberPersonId: reader.id, initiatorUserId: w.admin.id }, include: { messages: { include: { attachments: true }, orderBy: { createdAt: 'asc' } } } });
      // The book first, on its own; then the message just below it, pointing to "the PDF above".
      expect(chat.messages).toHaveLength(2);
      const m = chat.messages[0];
      expect(m.body).toBe('');
      expect(chat.messages[1].body).toContain('The PDF above is your copy');
      expect(chat.messages[1].body).not.toContain('/member/read/');
      expect(chat.messages[1].attachments).toHaveLength(0);
      expect(m.attachments).toHaveLength(1);
      expect(m.attachments[0]).toMatchObject({ mimeType: 'application/pdf', originalFilename: 'Kingdom_Secrets.pdf', byteSize: 10, pageCount: 40 });
      expect(m.attachments[0].storageKey).toMatch(new RegExp(`^private-conversations/${chat.id}/attachments/`));
      expect(storage.copies).toEqual([{ sourceKey: 'books/k.pdf', destKey: m.attachments[0].storageKey }]);
    } finally {
      storage.on = false;
    }
  });

  it('the central admin edits it, and sends it once to those who had the book without it', async () => {
    const w = await world();
    const early = await w.member('Early Reader');
    const fresh = await w.member('Fresh Reader');
    // The book reached this member before the message existed (or from their leader).
    await prisma.bookDelivery.create({ data: { personId: early.id, bookId: w.book.id, via: 'LEADER' } });
    const { agent, csrf } = await login('clinic-admin@test.local', 'AdminPass123!');
    const saved = await agent.put('/api/admin/cells/clinic/message').set('X-CSRF-Token', csrf).send({ en: '*Hello family*', fr: '*Bonjour la famille*' });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ message: { en: '*Hello family*', fr: '*Bonjour la famille*', saved: true }, messageWaiting: 1 });
    await agent.post('/api/admin/cells/clinic/send-all').set('X-CSRF-Token', csrf).send({});
    const freshChat = await prisma.privateConversation.findFirstOrThrow({ where: { memberPersonId: fresh.id, initiatorUserId: w.admin.id }, include: { messages: true } });
    expect(freshChat.messages[0].body).toMatch(/^\*Hello family\*\n\n📖 \*Open the book:\* /);
    const sent = await agent.post('/api/admin/cells/clinic/message/send').set('X-CSRF-Token', csrf).send({});
    expect(sent.body).toEqual({ sent: 1 });
    const earlyChat = await prisma.privateConversation.findFirstOrThrow({ where: { memberPersonId: early.id, initiatorUserId: w.admin.id }, include: { messages: true } });
    expect(earlyChat.messages).toHaveLength(1);
    expect(earlyChat.messages[0].body).toContain('*Hello family*');
    // Never twice.
    expect((await agent.post('/api/admin/cells/clinic/message/send').set('X-CSRF-Token', csrf).send({})).body).toEqual({ sent: 0 });
  });
});

describe('the book comes from the central admin\'s member profile, so replies reach their Chats', () => {
  it('send-all goes from the admin\'s member profile when the account has one; a member\'s reply reaches that profile', async () => {
    const w = await world(1, DECEMBER);
    const reader = await w.member('Profile Reader');
    const adminPerson = await person('Founder Person');
    await prisma.user.update({ where: { id: w.admin.id }, data: { personId: adminPerson.id } });
    const { agent, csrf } = await login('clinic-admin@test.local', 'AdminPass123!');
    expect((await agent.post('/api/admin/cells/clinic/send-all').set('X-CSRF-Token', csrf).send({})).body).toEqual({ sent: 1, alreadyHad: 0 });
    expect(await prisma.privateConversation.count({ where: { memberPersonId: reader.id, initiatorUserId: w.admin.id } })).toBe(0);
    const chat = await prisma.privateConversation.findFirstOrThrow({ where: { memberPersonId: reader.id, initiatorPersonId: adminPerson.id }, include: { messages: true } });
    expect(chat.messages).toHaveLength(1);
    expect(chat.messages[0]).toMatchObject({ senderPersonId: adminPerson.id, senderUserId: null });
    expect(chat.messages[0].body).toMatch(/^Shalom, Kingdom Citizen!/);
    const m = await memberSignIn(reader.id);
    const reply = await m.agent.post(`/api/private-messages/conversations/${chat.id}/messages`).set('X-CSRF-Token', m.csrf).send({ body: 'Thank you, Evangelist!' });
    expect(reply.status).toBe(201);
    expect(await prisma.notification.count({ where: { recipientPersonId: adminPerson.id, type: 'PRIVATE_MESSAGE_RECEIVED', targetId: chat.id } })).toBe(1);
  });

  it('moves the book sent from the admin dashboard on 3 December, and the replies after it, into the chat with the admin\'s profile', async () => {
    const w = await world();
    const reader = await w.member('Moved Reader');
    const adminPerson = await person('Founder Person');
    await prisma.user.update({ where: { id: w.admin.id }, data: { personId: adminPerson.id } });
    const at = (iso: string) => new Date(iso);
    const old = await prisma.privateConversation.create({ data: { memberPersonId: reader.id, initiatorUserId: w.admin.id } });
    const earlier = await prisma.privateMessage.create({ data: { conversationId: old.id, senderUserId: w.admin.id, body: 'An earlier note', createdAt: at('2026-11-20T10:00:00Z') } });
    const pdf = await prisma.privateMessage.create({
      data: { conversationId: old.id, senderUserId: w.admin.id, body: '', createdAt: at('2026-12-03T09:05:08Z'), attachments: { create: [{ storageKey: `private-conversations/${old.id}/attachments/abc`, originalFilename: 'Dominion_Clinic_Month_1.pdf', mimeType: 'application/pdf', byteSize: 10 }] } },
    });
    const text = await prisma.privateMessage.create({ data: { conversationId: old.id, senderUserId: w.admin.id, body: 'Shalom, Kingdom Citizen!\n\nThe PDF above…', createdAt: at('2026-12-03T09:05:08.001Z') } });
    const reply = await prisma.privateMessage.create({ data: { conversationId: old.id, senderPersonId: reader.id, body: 'Amen, received!', createdAt: at('2026-12-03T09:20:00Z'), replyToMessageId: text.id } });
    const quoteOfOld = await prisma.privateMessage.create({ data: { conversationId: old.id, senderPersonId: reader.id, body: 'About your note', createdAt: at('2026-12-03T09:21:00Z'), replyToMessageId: earlier.id } });
    await prisma.privateConversationRead.create({ data: { personId: reader.id, conversationId: old.id, lastReadAt: at('2026-12-03T09:30:00Z') } });

    expect(await moveBookChatsToAdminProfile()).toEqual({ moved: 1 });
    const chat = await prisma.privateConversation.findFirstOrThrow({ where: { memberPersonId: reader.id, initiatorPersonId: adminPerson.id }, include: { messages: { orderBy: { createdAt: 'asc' }, include: { attachments: true } } } });
    expect(chat.messages.map((m) => m.id)).toEqual([pdf.id, text.id, reply.id, quoteOfOld.id]);
    expect(chat.messages[0]).toMatchObject({ senderPersonId: adminPerson.id, senderUserId: null });
    expect(chat.messages[0].attachments).toHaveLength(1);
    expect(chat.messages[1]).toMatchObject({ senderPersonId: adminPerson.id, senderUserId: null });
    expect(chat.messages[2]).toMatchObject({ senderPersonId: reader.id, replyToMessageId: text.id });
    expect(chat.messages[3].replyToMessageId).toBeNull();
    // The earlier note stays in the admin dashboard chat; the member keeps what they had read.
    expect((await prisma.privateMessage.findUniqueOrThrow({ where: { id: earlier.id } })).conversationId).toBe(old.id);
    expect((await prisma.privateConversationRead.findFirstOrThrow({ where: { personId: reader.id, conversationId: chat.id } })).lastReadAt).toEqual(at('2026-12-03T09:30:00Z'));
    // Run again: nothing more to move.
    expect(await moveBookChatsToAdminProfile()).toEqual({ moved: 0 });
  });

  it('removes an admin dashboard chat left empty by the move', async () => {
    const w = await world();
    const reader = await w.member('Empty Reader');
    const adminPerson = await person('Founder Person');
    await prisma.user.update({ where: { id: w.admin.id }, data: { personId: adminPerson.id } });
    const old = await prisma.privateConversation.create({ data: { memberPersonId: reader.id, initiatorUserId: w.admin.id } });
    await prisma.privateMessage.create({ data: { conversationId: old.id, senderUserId: w.admin.id, body: 'Shalom, citoyen du Royaume !', createdAt: new Date('2026-12-03T09:05:08Z') } });
    expect(await moveBookChatsToAdminProfile()).toEqual({ moved: 1 });
    expect(await prisma.privateConversation.findUnique({ where: { id: old.id } })).toBeNull();
  });
});

describe('the French copies already sent get a new French edition', () => {
  it('puts the current French PDF in place of each French copy sent, once; English copies are left alone', async () => {
    storage.on = true;
    storage.copies.length = 0;
    try {
      const w = await world(1, DECEMBER);
      await prisma.libraryBook.update({ where: { id: w.book.id }, data: { storageKeyFr: 'library/fr-new.pdf', byteSizeFr: 999, pageCountFr: 479 } });
      const fr = await w.member('Lecteur Français', 'fr');
      const en = await w.member('English Reader');
      const { agent, csrf } = await login('clinic-admin@test.local', 'AdminPass123!');
      // Sent before the new edition: the French copy is the older file.
      await prisma.libraryBook.update({ where: { id: w.book.id }, data: { byteSizeFr: 500, pageCountFr: 470 } });
      await agent.post('/api/admin/cells/clinic/send-all').set('X-CSRF-Token', csrf).send({});
      const frCopy = await prisma.privateMessageAttachment.findFirstOrThrow({ where: { message: { conversation: { memberPersonId: fr.id } } } });
      const enCopy = await prisma.privateMessageAttachment.findFirstOrThrow({ where: { message: { conversation: { memberPersonId: en.id } } } });
      expect(frCopy).toMatchObject({ originalFilename: bookFilename('Secrets du Royaume'), byteSize: 500 });
      await prisma.libraryBook.update({ where: { id: w.book.id }, data: { byteSizeFr: 999, pageCountFr: 479 } });
      storage.copies.length = 0;
      expect(await refreshSentFrenchCopies(w.book.id)).toEqual({ refreshed: 1 });
      expect(storage.copies).toEqual([{ sourceKey: 'library/fr-new.pdf', destKey: frCopy.storageKey }]);
      expect(await prisma.privateMessageAttachment.findUniqueOrThrow({ where: { id: frCopy.id } })).toMatchObject({ byteSize: 999, pageCount: 479, storageKey: frCopy.storageKey });
      expect((await prisma.privateMessageAttachment.findUniqueOrThrow({ where: { id: enCopy.id } })).byteSize).toBe(enCopy.byteSize);
      expect(await refreshSentFrenchCopies(w.book.id)).toEqual({ refreshed: 0 });
    } finally {
      storage.on = false;
    }
  });
});

describe('a member can unsubscribe from the monthly book', () => {
  it('is not sent it by the admin, the fallback or a leader, and is not counted as waiting; subscribing again includes them', async () => {
    const w = await world(60); // opened 60 hours ago: the fallback is due
    const lead = await w.leader('Leader Lea');
    const keeps = await w.member('Stays Subscribed');
    const leaves = await w.member('Unsubscribes');
    await w.follow(lead.p.id, keeps.id);
    await w.follow(lead.p.id, leaves.id);
    await prisma.person.update({ where: { id: leaves.id }, data: { clinicBookUnsubscribedAt: new Date() } });

    const { agent, csrf } = await login('clinic-admin@test.local', 'AdminPass123!');
    expect((await agent.get('/api/admin/cells/clinic')).body).toMatchObject({ members: 2 }); // the leader and the subscribed member (not the one who unsubscribed)
    const lagent = await login(lead.email, 'password123');
    expect((await lagent.agent.get('/api/leader/clinic')).body).toMatchObject({ people: 1, waiting: 1 });
    expect(await prisma.bookDelivery.count({ where: { personId: leaves.id } })).toBe(0);

    const all = await agent.post('/api/admin/cells/clinic/send-all').set('X-CSRF-Token', csrf).send({});
    expect(all.status).toBe(200);
    await setClinicAutoSend(true);
    expect(await processClinicAutoSend(new Date(Date.now() + 60 * HOUR))).toBeGreaterThanOrEqual(0);
    await setClinicAutoSend(false);
    expect(await prisma.bookDelivery.count({ where: { personId: leaves.id } })).toBe(0);

    // They subscribe again and are included from then on.
    await prisma.person.update({ where: { id: leaves.id }, data: { clinicBookUnsubscribedAt: null } });
    expect((await agent.post('/api/admin/cells/clinic/send-all').set('X-CSRF-Token', csrf).send({})).body).toMatchObject({ sent: 1 });
    expect(await prisma.bookDelivery.count({ where: { personId: leaves.id } })).toBe(1);
  });

  it('the member sees whether they are subscribed, can unsubscribe and subscribe again, and keeps a book already sent', async () => {
    const w = await world();
    const me = await w.member('Reader Rita');
    await prisma.bookDelivery.create({ data: { personId: me.id, bookId: w.book.id, via: 'ADMIN' } });
    const s = await memberSignIn(me.id);
    expect((await s.agent.get('/api/member/clinic')).body.subscribed).toBe(true);
    const off = await s.agent.put('/api/member/clinic/subscription').set('X-CSRF-Token', s.csrf).send({ subscribed: false });
    expect(off.body).toEqual({ subscribed: false });
    expect((await s.agent.get('/api/member/clinic')).body.subscribed).toBe(false);
    expect((await prisma.person.findUniqueOrThrow({ where: { id: me.id } })).clinicBookUnsubscribedAt).not.toBeNull();
    // The book they already have stays theirs.
    expect(await prisma.bookDelivery.count({ where: { personId: me.id } })).toBe(1);
    expect((await s.agent.put('/api/member/clinic/subscription').set('X-CSRF-Token', s.csrf).send({ subscribed: true })).body).toEqual({ subscribed: true });
    expect((await s.agent.get('/api/member/clinic')).body.subscribed).toBe(true);
    expect((await s.agent.put('/api/member/clinic/subscription').set('X-CSRF-Token', s.csrf).send({ subscribed: 'yes' })).status).toBe(400);
  });
});

describe('a teaching points at the part of the book', () => {
  it('the central admin maps the portion; a member who was sent the book can open it, another sees it cannot yet', async () => {
    const w = await world();
    const owner = await w.member('Owner');
    await prisma.user.update({ where: { id: w.admin.id }, data: { personId: owner.id } });
    const conv = await prisma.conversation.create({ data: { communityId: w.hq.id } });
    const message = await prisma.message.create({ data: { conversationId: conv.id, senderPersonId: owner.id, body: 'Teaching' } });
    const assessment = await prisma.assessment.create({ data: { titleEn: 'Quiz', passMark: 70, status: 'PUBLISHED' } });
    const teaching = await prisma.teaching.create({ data: { communityId: w.hq.id, messageId: message.id, assessmentId: assessment.id, authorPersonId: owner.id, title: 'Authority', text: 'x', closesAt: new Date(Date.now() + 7 * 24 * HOUR) } });
    const got = await w.member('Got it');
    const lacks = await w.member('Lacks it');
    await prisma.bookDelivery.create({ data: { personId: got.id, bookId: w.book.id, via: 'LEADER' } });

    const mo = await memberSignIn(owner.id);
    const put = await mo.agent.put(`/api/teachings/${teaching.id}/portion`).set('X-CSRF-Token', mo.csrf).send({ portion: { bookId: w.book.id, page: 12, label: 'Chapter 3: Authority' } });
    expect(put.status).toBe(200);

    const mg = await memberSignIn(got.id);
    const ml = await memberSignIn(lacks.id);
    expect((await mg.agent.get(`/api/teachings/${teaching.id}`)).body.portion).toEqual({ bookId: w.book.id, page: 12, label: 'Chapter 3: Authority', canOpen: true });
    expect((await ml.agent.get(`/api/teachings/${teaching.id}`)).body.portion.canOpen).toBe(false);
    // Only the central admin can map it.
    expect((await mg.agent.put(`/api/teachings/${teaching.id}/portion`).set('X-CSRF-Token', mg.csrf).send({ portion: null })).status).toBe(403);
    // And clear it.
    await mo.agent.put(`/api/teachings/${teaching.id}/portion`).set('X-CSRF-Token', mo.csrf).send({ portion: null });
    expect((await mg.agent.get(`/api/teachings/${teaching.id}`)).body.portion).toBeNull();
  });
});
