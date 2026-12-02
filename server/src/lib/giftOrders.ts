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

/** What the giver sends the representative on WhatsApp once they have given, in their language. */
export function giverWhatsAppText(lang: 'en' | 'fr', agentName: string): string {
  return lang === 'fr'
    ? `Bonjour ${firstName(agentName)}, j'ai donné pour soutenir The God Nation.`
    : `Hello ${firstName(agentName)}, I have given to support The God Nation.`;
}

/** What the representative sends a member on WhatsApp. */
export function agentWhatsAppText(lang: 'en' | 'fr', giverName: string, agentName: string): string {
  return lang === 'fr'
    ? `Bonjour ${firstName(giverName)}, je suis ${agentName}, de The God Nation, au sujet de votre soutien.`
    : `Hello ${firstName(giverName)}, I am ${agentName} from The God Nation, about your support.`;
}

/**
 * The representatives who look after support: online ones first. For visitors (a language given), each comes with the link that
 * opens WhatsApp with them, a message already written, so the giver can tell them they have given.
 */
export async function giftRepresentatives(excludePersonId?: string | null, visitorLanguage?: 'en' | 'fr') {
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
    ...(visitorLanguage ? { whatsappUrl: waLink(a.person.whatsappNumber, giverWhatsAppText(visitorLanguage, a.person.name)) } : {}),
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

/** A member opens a chat with a representative to tell them they have given (the same chat again if one is still open). */
export async function startMemberGift(personId: string, input: NewGiftInput) {
  const open = await prisma.giftOrder.findFirst({ where: { personId, agentId: input.agentId, status: 'OPEN' }, select: { id: true, code: true } });
  if (open) return { id: open.id, code: open.code, visitorToken: null, agentName: '', whatsappUrl: null };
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
  void alertNewGift(order.id).catch(() => {});
  return {
    id: order.id,
    code: order.code,
    visitorToken,
    agentName: agent.person.name,
    whatsappUrl: waLink(agent.person.whatsappNumber, giverWhatsAppText(input.language, agent.person.name)),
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
      subject: `${giver} has written about their support`,
      paragraphs: [
        `${giver} wrote to say they have given to support The God Nation${planned}.`,
        `Representative: ${order.agent.person.name}. Please answer them, and tap "Received" with the amount once it has reached the ministry.`,
      ],
      buttonLabel: 'Open the chat',
      buttonUrl: url,
      footer: 'The God Nation: support confirmed by our online representatives.',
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
      ? waLink(giverPhone, agentWhatsAppText(lang, giverName, order.agent.person.name))
      : waLink(order.agent.person.whatsappNumber, giverWhatsAppText(lang, order.agent.person.name)),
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
export async function markGiftReceived(personId: string, id: string, amount: number, reference?: string | null, what?: { kind?: GiftKindName; campaignId?: string | null }) {
  const order = await loadOrder(id);
  if (!(await canHandle(personId, order))) throw new GiftOrderError('Only the representative can do this.', 403);
  if (!Number.isInteger(amount) || amount < MIN_GIFT || amount > MAX_GIFT) throw new GiftOrderError(`The amount must be from ${MIN_GIFT} to ${MAX_GIFT.toLocaleString('en-US')} FCFA.`, 400);
  // The representative says what it was for when confirming (the giver said so in the chat).
  if (what?.kind) {
    const campaignId = what.kind === 'CAMPAIGN' ? await openCampaignId(what.campaignId) : null;
    await prisma.giftOrder.update({ where: { id: order.id }, data: { kind: campaignId ? 'CAMPAIGN' : what.kind === 'CAMPAIGN' ? 'FREE_WILL' : what.kind, campaignId } });
    order.kind = campaignId ? 'CAMPAIGN' : what.kind === 'CAMPAIGN' ? 'FREE_WILL' : what.kind;
    order.campaignId = campaignId;
  }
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
/**
 * The central admin is the first support representative: make sure they have a representative entry (shown on the Support
 * page, with WhatsApp, and able to record support received on WhatsApp). Only creates one when missing — a switch the
 * central admin changed on their own entry is kept.
 */
export async function ensureCentralAdminRepresentative(personId?: string): Promise<void> {
  const adminId = personId ?? (await centralAdminPerson())?.id;
  if (!adminId) return;
  const existing = await prisma.paymentAgent.findUnique({ where: { personId: adminId }, select: { id: true } });
  if (existing) return;
  await prisma.paymentAgent.create({ data: { personId: adminId, gifts: true } });
  console.log('[support] central admin set up as the first support representative');
}

export async function giftDesk(personId: string) {
  const admin = await isCentralAdminPerson(personId);
  if (admin) await ensureCentralAdminRepresentative(personId).catch(() => {});
  const agent = await prisma.paymentAgent.findUnique({ where: { personId }, select: { id: true, active: true } });
  if (!admin && !agent) return { isDesk: false, canRecord: false, open: [], recent: [] };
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
  return { isDesk: true, allRepresentatives: admin, canRecord: Boolean(agent?.active), open: open.map(row), recent: recent.map(row) };
}

/** How many gifts are waiting for this representative (for the card on their page). */
export async function giftsWaiting(personId: string): Promise<number> {
  const agent = await prisma.paymentAgent.findUnique({ where: { personId }, select: { id: true, active: true, gifts: true } });
  if (!agent || !agent.active || !agent.gifts) return 0;
  return prisma.giftOrder.count({ where: { agentId: agent.id, status: 'OPEN' } });
}

/** The member's own gifts given through a representative. */
export async function myGiftOrders(personId: string) {
  const rows = await prisma.giftOrder.findMany({ where: { personId }, orderBy: { createdAt: 'desc' }, take: 20, include: { agent: { include: { person: { select: { name: true } } } } } });
  return rows.map((o) => ({ id: o.id, code: o.code, status: o.status, agentName: o.agent.person.name, createdAt: o.createdAt }));
}

/**
 * A representative records support that a visitor told them about on WhatsApp (name, number, amount, what for): it is recorded
 * at once as received, in the giving totals.
 */
export async function recordSupport(personId: string, input: { name: string; phone?: string | null; amount: number; kind?: GiftKindName; campaignId?: string | null; reference?: string | null }) {
  if (await isCentralAdminPerson(personId)) await ensureCentralAdminRepresentative(personId).catch(() => {});
  const agent = await prisma.paymentAgent.findUnique({ where: { personId }, include: { person: { select: { name: true } } } });
  if (!agent || !agent.active) throw new GiftOrderError('Only a representative can record support.', 403);
  if (!Number.isInteger(input.amount) || input.amount < MIN_GIFT || input.amount > MAX_GIFT) throw new GiftOrderError(`The amount must be from ${MIN_GIFT} to ${MAX_GIFT.toLocaleString('en-US')} FCFA.`, 400);
  const campaignId = input.kind === 'CAMPAIGN' ? await openCampaignId(input.campaignId) : null;
  const kind: GiftKindName = campaignId ? 'CAMPAIGN' : input.kind && input.kind !== 'CAMPAIGN' ? input.kind : 'FREE_WILL';
  const code = await newCode();
  const gift = await prisma.gift.create({
    data: {
      personId: null,
      kind,
      campaignId,
      amount: input.amount,
      reference: (input.reference?.trim() || code).slice(0, 100),
      payerPhone: input.phone?.trim() || null,
      status: 'CONFIRMED',
      decidedAt: new Date(),
      note: `${code} via ${agent.person.name}, from ${input.name.trim()} (visitor, on WhatsApp)`,
    },
  });
  await prisma.giftOrder.create({
    data: { code, agentId: agent.id, visitorName: input.name.trim(), visitorPhone: input.phone?.trim() || null, kind, campaignId, status: 'RECEIVED', decidedAt: new Date(), giftId: gift.id },
  });
  return { ok: true as const };
}
