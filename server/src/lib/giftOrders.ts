import crypto from 'crypto';
import { prisma } from './prisma';
import { isOnline } from './presence';
import { profilePhotoPath } from './profilePhoto';
import { centralAdminPerson } from './trainingWelcome';
import { isCentralAdminPerson } from './centralAdmin';
import { EmailService } from './email';
import { CLIENT_URL } from './env';
import { MAX_GIFT, MIN_GIFT, type GiftKindName } from './giving';
import { notifyGiftDecision, notifyGiftOrderMessage, notifyGiftOrderNew } from './notifications';

// Giving through a representative (see GiftOrder in the schema). Anyone, member or visitor, chooses one of the ministry's online
// representatives; the representative tells them how to give (WhatsApp, or the app's chat for a member) and taps "Gift received"
// once the money has reached the ministry. That records a confirmed gift in the giving totals and thanks the giver.

export class GiftOrderError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

const personSelect = { id: true, name: true, whatsappNumber: true, lastSeenAt: true, photoStorageKey: true, photoUpdatedAt: true, erasedAt: true } as const;

/** The digits WhatsApp wants in a wa.me link (country code, no "+"). Null when there is no usable number. */
export function waDigits(phone: string | null | undefined): string | null {
  const d = String(phone ?? '').replace(/[^\d]/g, '');
  return d.length >= 8 ? d : null;
}

export function waLink(phone: string | null | undefined, text: string): string | null {
  const d = waDigits(phone);
  return d ? `https://wa.me/${d}?text=${encodeURIComponent(text)}` : null;
}

const firstName = (name: string) => name.split(/\s+/)[0] || name;

/** What the giver sends the representative on WhatsApp, in their language. */
export function giverWhatsAppText(lang: 'en' | 'fr', agentName: string, code: string, giverName: string | null): string {
  return lang === 'fr'
    ? `Bonjour ${firstName(agentName)}, je souhaite faire un don à The God Nation. Mon numéro de don est ${code}.${giverName ? ` (${giverName})` : ''}`
    : `Hello ${firstName(agentName)}, I would like to give to The God Nation. My gift number is ${code}.${giverName ? ` (${giverName})` : ''}`;
}

/** What the representative sends a visitor on WhatsApp to start. */
export function agentWhatsAppText(lang: 'en' | 'fr', giverName: string, agentName: string, code: string): string {
  return lang === 'fr'
    ? `Bonjour ${firstName(giverName)}, je suis ${agentName}, de The God Nation, au sujet de votre don ${code}. Merci ! Voici comment donner :`
    : `Hello ${firstName(giverName)}, I am ${agentName} from The God Nation, about your gift ${code}. Thank you! Here is how to give:`;
}

/** The representatives who look after gifts: online ones first. Their WhatsApp number is shown so the giver can write to them. */
export async function giftRepresentatives(excludePersonId?: string | null) {
  const agents = await prisma.paymentAgent.findMany({
    where: { active: true, gifts: true, person: { erasedAt: null }, ...(excludePersonId ? { personId: { not: excludePersonId } } : {}) },
    include: { person: { select: personSelect } },
  });
  const now = Date.now();
  const items = agents.map((a) => ({
    id: a.id,
    name: a.person.name,
    label: a.label,
    photoUrl: profilePhotoPath(a.person),
    online: isOnline(a.person.lastSeenAt, now),
    hasWhatsApp: Boolean(waDigits(a.person.whatsappNumber)),
  }));
  items.sort((x, y) => Number(y.online) - Number(x.online) || x.name.localeCompare(y.name));
  return items;
}

async function newCode(): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const code = `G-${crypto.randomInt(1000, 100000)}`;
    if (!(await prisma.giftOrder.findUnique({ where: { code }, select: { id: true } }))) return code;
  }
  return `G-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
}

async function openCampaignId(campaignId: string | null | undefined): Promise<string | null> {
  if (!campaignId) return null;
  const c = await prisma.giftCampaign.findUnique({ where: { id: campaignId }, select: { id: true, status: true } });
  if (!c || c.status !== 'OPEN') throw new GiftOrderError('This campaign is not open for gifts.', 400);
  return c.id;
}

function checkPlanned(amount: number | null | undefined): number | null {
  if (amount === null || amount === undefined) return null;
  if (!Number.isInteger(amount) || amount < MIN_GIFT || amount > MAX_GIFT) throw new GiftOrderError(`The amount must be from ${MIN_GIFT} to ${MAX_GIFT.toLocaleString('en-US')} FCFA.`, 400);
  return amount;
}

export interface NewGiftInput {
  agentId: string;
  kind?: GiftKindName;
  campaignId?: string | null;
  amount?: number | null;
  anonymous?: boolean;
  language: 'en' | 'fr';
}

/** A gift started from the public page by someone without an account: their name and WhatsApp number are enough. */
export async function startVisitorGift(input: NewGiftInput & { name: string; phone: string }) {
  if (!waDigits(input.phone)) throw new GiftOrderError('Please give a WhatsApp number with the country code.', 400);
  return startGift({ ...input, visitor: { name: input.name.trim(), phone: input.phone.trim() } });
}

/** A gift started by a member from the app. */
export async function startMemberGift(personId: string, input: NewGiftInput) {
  return startGift({ ...input, personId });
}

async function startGift(input: NewGiftInput & { personId?: string; visitor?: { name: string; phone: string } }) {
  const agent = await prisma.paymentAgent.findUnique({ where: { id: input.agentId }, include: { person: { select: personSelect } } });
  if (!agent || !agent.active || !agent.gifts || agent.person.erasedAt) throw new GiftOrderError('This representative is not available. Please choose another.', 404);
  if (input.personId && agent.personId === input.personId) throw new GiftOrderError('Please choose another representative.', 400);
  const campaignId = await openCampaignId(input.kind === 'CAMPAIGN' ? input.campaignId : null);
  const kind: GiftKindName = campaignId ? 'CAMPAIGN' : input.kind && input.kind !== 'CAMPAIGN' ? input.kind : 'FREE_WILL';
  const amountPlanned = checkPlanned(input.amount);
  const visitorToken = input.visitor ? crypto.randomBytes(24).toString('base64url') : null;
  const order = await prisma.giftOrder.create({
    data: {
      code: await newCode(),
      agentId: agent.id,
      personId: input.personId ?? null,
      visitorName: input.visitor?.name ?? null,
      visitorPhone: input.visitor?.phone ?? null,
      visitorToken,
      language: input.language,
      kind,
      campaignId,
      anonymous: campaignId ? Boolean(input.anonymous) : false,
      amountPlanned,
    },
  });
  const giverName = input.visitor?.name ?? (input.personId ? (await prisma.person.findUnique({ where: { id: input.personId }, select: { name: true } }))?.name ?? '' : '');
  void alertNewGift(order.id).catch(() => {});
  return {
    id: order.id,
    code: order.code,
    visitorToken,
    agentName: agent.person.name,
    whatsappUrl: waLink(agent.person.whatsappNumber, giverWhatsAppText(input.language, agent.person.name, order.code, giverName || null)),
  };
}

/** The representative and the central admin are told at once: in the bell, as a phone alert, and by email (phone alerts can arrive late). */
async function alertNewGift(orderId: string) {
  const order = await prisma.giftOrder.findUnique({
    where: { id: orderId },
    include: { agent: { include: { person: { select: { id: true, name: true, memberAccount: { select: { email: true } } } } } }, person: { select: { name: true } } },
  });
  if (!order) return;
  const giver = order.person?.name ?? order.visitorName ?? '';
  const admin = await centralAdminPerson();
  const recipients = [order.agent.person.id, ...(admin && admin.id !== order.agent.person.id ? [admin.id] : [])];
  for (const personId of recipients) await notifyGiftOrderNew({ id: order.id, code: order.code }, personId, giver).catch(() => {});

  const emails = new Set<string>();
  if (order.agent.person.memberAccount?.email) emails.add(order.agent.person.memberAccount.email);
  if (admin) {
    const acc = await prisma.memberAccount.findUnique({ where: { personId: admin.id }, select: { email: true } });
    const user = await prisma.user.findUnique({ where: { personId: admin.id }, select: { email: true } });
    if (acc?.email) emails.add(acc.email);
    else if (user?.email) emails.add(user.email);
  }
  const url = `${CLIENT_URL}/member/gift-orders/${order.id}`;
  const planned = order.amountPlanned ? ` (${order.amountPlanned.toLocaleString('fr-FR')} FCFA planned)` : '';
  for (const to of emails) {
    await EmailService.sendReminder({
      to,
      subject: `New gift ${order.code} from ${giver}`,
      paragraphs: [
        `${giver}${order.visitorPhone ? ` (WhatsApp ${order.visitorPhone})` : ''} wants to give to The God Nation${planned}.`,
        `Representative: ${order.agent.person.name}. Please contact them, tell them how to give, and tap "Gift received" once the money has reached the ministry.`,
      ],
      buttonLabel: 'Open the gift',
      buttonUrl: url,
      footer: 'The God Nation: giving through our online representatives.',
    }).catch(() => {});
  }
}

async function canHandle(personId: string, order: { agent: { personId: string } }) {
  return order.agent.personId === personId || (await isCentralAdminPerson(personId));
}

function view(order: Awaited<ReturnType<typeof loadOrder>>, viewerPersonId: string, isAgentSide: boolean) {
  const giverName = order.person?.name ?? order.visitorName ?? '';
  const giverPhone = order.person?.whatsappNumber ?? order.visitorPhone;
  const lang = order.language === 'fr' ? 'fr' : 'en';
  return {
    id: order.id,
    code: order.code,
    status: order.status,
    kind: order.kind,
    campaignId: order.campaignId,
    amountPlanned: order.amountPlanned,
    amountReceived: order.gift?.amount ?? null,
    createdAt: order.createdAt,
    decidedAt: order.decidedAt,
    visitor: !order.personId,
    giver: { name: giverName, phone: isAgentSide ? giverPhone : null },
    agent: { name: order.agent.person.name, photoUrl: profilePhotoPath(order.agent.person), online: isOnline(order.agent.person.lastSeenAt) },
    youAreAgent: isAgentSide,
    whatsappUrl: isAgentSide
      ? waLink(giverPhone, agentWhatsAppText(lang, giverName, order.agent.person.name, order.code))
      : waLink(order.agent.person.whatsappNumber, giverWhatsAppText(lang, order.agent.person.name, order.code, giverName || null)),
    messages: order.messages.map((m) => ({ id: m.id, mine: m.senderPersonId === viewerPersonId, senderName: m.sender.name, body: m.body, createdAt: m.createdAt })),
  };
}

async function loadOrder(id: string) {
  const order = await prisma.giftOrder.findUnique({
    where: { id },
    include: {
      agent: { include: { person: { select: personSelect } } },
      person: { select: { id: true, name: true, whatsappNumber: true } },
      messages: { orderBy: { createdAt: 'asc' }, take: 300, include: { sender: { select: { name: true } } } },
    },
  });
  if (!order) throw new GiftOrderError('Gift not found.', 404);
  const gift = order.giftId ? await prisma.gift.findUnique({ where: { id: order.giftId }, select: { amount: true } }) : null;
  return { ...order, gift };
}

/** One gift, for the member who gives or the representative (or the central admin) who looks after it. */
export async function giftOrderFor(personId: string, id: string) {
  const order = await loadOrder(id);
  const isAgentSide = await canHandle(personId, order);
  if (!isAgentSide && order.personId !== personId) throw new GiftOrderError('Gift not found.', 404);
  return view(order, personId, isAgentSide);
}

export async function postGiftMessage(personId: string, id: string, body: string) {
  const order = await loadOrder(id);
  const isAgentSide = await canHandle(personId, order);
  if (!isAgentSide && order.personId !== personId) throw new GiftOrderError('Gift not found.', 404);
  if (order.status !== 'OPEN') throw new GiftOrderError('This gift is closed.', 409);
  const text = body.trim();
  if (!text) throw new GiftOrderError('Write a message.', 400);
  const sender = await prisma.person.findUnique({ where: { id: personId }, select: { name: true } });
  await prisma.giftOrderMessage.create({ data: { orderId: order.id, senderPersonId: personId, body: text.slice(0, 2000) } });
  await prisma.giftOrder.update({ where: { id: order.id }, data: { updatedAt: new Date() } });
  const other = isAgentSide ? order.personId : order.agent.personId;
  if (other && other !== personId) await notifyGiftOrderMessage({ id: order.id, code: order.code }, other, sender?.name ?? '').catch(() => {});
  return giftOrderFor(personId, id);
}

/** "Gift received": the money has reached the ministry. Records the confirmed gift (amount as received) and thanks the giver. */
export async function markGiftReceived(personId: string, id: string, amount: number, reference?: string | null) {
  const order = await loadOrder(id);
  if (!(await canHandle(personId, order))) throw new GiftOrderError('Only the representative can do this.', 403);
  if (!Number.isInteger(amount) || amount < MIN_GIFT || amount > MAX_GIFT) throw new GiftOrderError(`The amount must be from ${MIN_GIFT} to ${MAX_GIFT.toLocaleString('en-US')} FCFA.`, 400);
  const claimed = await prisma.giftOrder.updateMany({ where: { id: order.id, status: 'OPEN' }, data: { status: 'RECEIVED', decidedAt: new Date() } });
  if (claimed.count === 0) throw new GiftOrderError('This gift is already closed.', 409);
  const membership = order.personId
    ? await prisma.communityMembership.findFirst({ where: { personId: order.personId, status: 'ACTIVE' }, select: { communityId: true }, orderBy: { joinedAt: 'asc' } })
    : null;
  const gift = await prisma.gift.create({
    data: {
      personId: order.personId,
      communityId: membership?.communityId ?? null,
      kind: order.kind,
      campaignId: order.campaignId,
      amount,
      reference: (reference?.trim() || order.code).slice(0, 100),
      payerPhone: order.visitorPhone,
      anonymous: order.anonymous,
      status: 'CONFIRMED',
      decidedAt: new Date(),
      note: `${order.code} via ${order.agent.person.name}${order.visitorName ? `, from ${order.visitorName} (visitor)` : ''}`,
    },
  });
  await prisma.giftOrder.update({ where: { id: order.id }, data: { giftId: gift.id } });
  if (order.personId) await notifyGiftDecision({ id: gift.id, personId: order.personId, amount }, true).catch(() => {});
  return giftOrderFor(personId, id);
}

export async function cancelGift(personId: string, id: string) {
  const order = await loadOrder(id);
  const isAgentSide = await canHandle(personId, order);
  if (!isAgentSide && order.personId !== personId) throw new GiftOrderError('Gift not found.', 404);
  await prisma.giftOrder.updateMany({ where: { id: order.id, status: 'OPEN' }, data: { status: 'CANCELLED', decidedAt: new Date() } });
  return giftOrderFor(personId, id);
}

/** The representative's gifts (the central admin sees everyone's): open ones first, then the latest closed ones. */
export async function giftDesk(personId: string) {
  const admin = await isCentralAdminPerson(personId);
  const agent = await prisma.paymentAgent.findUnique({ where: { personId }, select: { id: true, active: true } });
  if (!admin && !agent) return { isDesk: false, open: [], recent: [] };
  const where = admin ? {} : { agentId: agent!.id };
  const include = { agent: { include: { person: { select: { name: true } } } }, person: { select: { name: true } } } as const;
  const [open, recent] = await Promise.all([
    prisma.giftOrder.findMany({ where: { ...where, status: 'OPEN' }, orderBy: { createdAt: 'desc' }, take: 100, include }),
    prisma.giftOrder.findMany({ where: { ...where, status: { not: 'OPEN' } }, orderBy: { decidedAt: 'desc' }, take: 30, include }),
  ]);
  const giftIds = recent.map((o) => o.giftId).filter((g): g is string => Boolean(g));
  const amounts = new Map((await prisma.gift.findMany({ where: { id: { in: giftIds } }, select: { id: true, amount: true } })).map((g) => [g.id, g.amount]));
  const row = (o: (typeof open)[number]) => ({
    id: o.id,
    code: o.code,
    status: o.status,
    giverName: o.person?.name ?? o.visitorName ?? '',
    visitor: !o.personId,
    agentName: o.agent.person.name,
    amountPlanned: o.amountPlanned,
    amountReceived: o.giftId ? amounts.get(o.giftId) ?? null : null,
    createdAt: o.createdAt,
    decidedAt: o.decidedAt,
  });
  return { isDesk: true, allRepresentatives: admin, open: open.map(row), recent: recent.map(row) };
}

/** How many gifts are waiting for this representative (for the card on their page). */
export async function giftsWaiting(personId: string): Promise<number> {
  const agent = await prisma.paymentAgent.findUnique({ where: { personId }, select: { id: true, active: true, gifts: true } });
  if (!agent || !agent.active || !agent.gifts) return 0;
  return prisma.giftOrder.count({ where: { agentId: agent.id, status: 'OPEN' } });
}

/** A visitor's own gift, by the key kept in their browser: what became of it. */
export async function visitorGift(token: string) {
  const order = await prisma.giftOrder.findUnique({ where: { visitorToken: token }, include: { agent: { include: { person: { select: personSelect } } } } });
  if (!order) return null;
  const gift = order.giftId ? await prisma.gift.findUnique({ where: { id: order.giftId }, select: { amount: true } }) : null;
  const lang = order.language === 'fr' ? 'fr' : 'en';
  return {
    code: order.code,
    status: order.status,
    agentName: order.agent.person.name,
    amountReceived: gift?.amount ?? null,
    whatsappUrl: waLink(order.agent.person.whatsappNumber, giverWhatsAppText(lang, order.agent.person.name, order.code, order.visitorName)),
  };
}

/** The member's own gifts given through a representative. */
export async function myGiftOrders(personId: string) {
  const rows = await prisma.giftOrder.findMany({ where: { personId }, orderBy: { createdAt: 'desc' }, take: 20, include: { agent: { include: { person: { select: { name: true } } } } } });
  return rows.map((o) => ({ id: o.id, code: o.code, status: o.status, agentName: o.agent.person.name, createdAt: o.createdAt }));
}
