import { prisma } from './prisma';
import { recordAudit } from './audit';
import { notifyReadRequested } from './notifications';
import { sendPrivateNotice, isFrench } from './privateNotice';
import { centralAdminPerson, sendTrainingWelcome } from './trainingWelcome';
import { openLeadershipChat } from './contactLeadership';
import { DEFAULT_BOOKS_TOTAL } from './trainingTotal';

// "Begin your training" (The God Nation Media & Leadership Academy).
//  1. The person taps "Begin your training": a private chat with the founder opens, and the conditions arrive in it at once.
//  2. The person taps "Yes, I agree" in that chat: the first book opens AT ONCE, even if the founder is offline, and he carries on the
//     talk later. In the Google Play app (no prices, nothing opened on trust) the agreement goes to the founder, who approves it.
// Nothing here is a leader's to do: only the founder's own profile sends the conditions and the welcome.

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

export interface ConditionsInput {
  french: boolean;
  name: string;
  signature: string;
  /** Price of one book in FCFA; null in the Play Store app (no prices there). */
  price: number | null;
  books: number;
  /** The "how the studies go" list written by the founder in the dashboard, when there is one. */
  custom?: string | null;
}

function defaultBody(french: boolean, price: number | null, books: number): string[] {
  const lines = french
    ? [
        `1. ${books} livres, l’un après l’autre, à votre rythme, sur votre téléphone.`,
        '2. Chaque livre se termine par un examen. La note de réussite est de 70 %. Quand vous réussissez, le livre suivant s’ouvre.',
        price !== null ? `3. Chaque livre coûte ${price.toLocaleString('fr-FR')} FCFA. Vous lisez d’abord, puis vous payez quand vous avez fini le livre, avant l’ouverture du suivant.` : '',
        `${price !== null ? '4' : '3'}. Je suivrai votre progression ici et je marcherai avec vous.`,
      ]
    : [
        `1. ${books} books, one after another, at your own pace, on your phone.`,
        '2. Each book ends with an exam. The pass mark is 70%. When you pass, the next book opens.',
        price !== null ? `3. Each book costs ${price.toLocaleString('en-GB')} FCFA. You read first, then you pay when you finish the book, before the next one opens.` : '',
        `${price !== null ? '4' : '3'}. I will follow your progress here, and I will walk with you.`,
      ];
  return lines.filter(Boolean);
}

/** The conditions message sent in the person's chat. Pure: the same words in a test and in the app. */
export function conditionsText(i: ConditionsInput): string {
  const price = i.price;
  const custom = (i.custom ?? '').trim();
  const body = custom
    ? custom
        .split('\n')
        // The Play Store app shows no prices: a line of the founder's own text that names the price is left out there.
        .filter((line) => price !== null || !line.includes('{{price}}'))
        .map((line) => line.split('{{price}}').join(price !== null ? price.toLocaleString(i.french ? 'fr-FR' : 'en-GB') : '').split('{{books}}').join(String(i.books)))
    : defaultBody(i.french, price, i.books);
  const first = firstName(i.name);
  return i.french
    ? [
        'Bienvenue à The God Nation Media & Leadership Academy 🙏',
        `Salutations, ${first}. Avant l’ouverture de votre premier livre, voici comment se déroulent les études :`,
        ...body,
        '',
        'Si vous acceptez ces conditions, touchez « Oui, j’accepte » ci-dessous. Le Livre 1 s’ouvrira aussitôt pour vous. Si vous avez une question, écrivez-la ici.',
        i.signature,
      ].join('\n')
    : [
        'Welcome to The God Nation Media & Leadership Academy 🙏',
        `Greetings, ${first}. Before your first book opens, here is how the studies go:`,
        ...body,
        '',
        'If you agree with these conditions, tap "Yes, I agree" below. Book 1 will open for you at once. If you have a question, write it here.',
        i.signature,
      ].join('\n');
}

/** What the person sees as their own message when they agree (the founder reads it in the same chat). */
export const agreedText = (french: boolean): string =>
  french ? '✅ Oui, j’accepte les conditions de l’Académie de leadership.' : '✅ Yes, I agree with the conditions of the Leadership Academy.';

async function settingsForConditions() {
  const s = await prisma.settings.findUnique({ where: { id: 'singleton' }, select: { trainingBookPrice: true, trainingBooksTotal: true, content: true } });
  return {
    price: s?.trainingBookPrice ?? 1200,
    books: s?.trainingBooksTotal ?? DEFAULT_BOOKS_TOTAL,
    content: (s?.content as Record<string, string> | null) ?? {},
  };
}

export type BeginResult = { enrollment: 'REQUESTED' | 'ACTIVE' | 'REVOKED'; conversationId: string | null; agreed: boolean } | { error: 'NO_LEADER' | 'SELF' | 'BLOCKED' };

/**
 * "Begin your training": the person gets a private chat with the founder with the conditions in it. Safe to repeat (the conditions are
 * sent once). Someone whose training is already running, or was stopped by the founder, only gets the chat back.
 */
export async function beginTraining(personId: string, store: boolean): Promise<BeginResult> {
  const chat = await openLeadershipChat(personId);
  if ('error' in chat) return chat;
  const existing = await prisma.trainingEnrollment.findUnique({ where: { personId } });
  if (existing?.status === 'ACTIVE' || existing?.status === 'REVOKED') return { enrollment: existing.status, conversationId: chat.conversationId, agreed: true };
  const now = new Date();
  if (existing?.status === 'REQUESTED' && existing.conditionsSentAt) {
    return { enrollment: 'REQUESTED', conversationId: chat.conversationId, agreed: Boolean(existing.agreedAt) };
  }
  const from = await centralAdminPerson();
  const who = await prisma.person.findUnique({ where: { id: personId }, select: { name: true, preferredLanguage: true, erasedAt: true } });
  if (!from || !who || who.erasedAt) return { error: 'NO_LEADER' };
  const { price, books, content } = await settingsForConditions();
  const french = isFrench(who.preferredLanguage);
  const text = conditionsText({
    french,
    name: who.name,
    signature: `— ${from.name}`,
    price: store ? null : price,
    books,
    custom: french ? content.trainingConditionsFr || content.trainingConditionsEn : content.trainingConditionsEn,
  });
  const sent = await sendPrivateNotice(from.id, personId, text);
  await prisma.trainingEnrollment.upsert({
    where: { personId },
    create: { personId, status: 'REQUESTED', requestedAt: now, conditionsSentAt: sent ? now : null },
    update: { status: 'REQUESTED', requestedAt: existing?.requestedAt ?? now, conditionsSentAt: sent ? now : null },
  });
  await recordAudit({ action: 'TRAINING_BEGIN', targetType: 'Person', targetId: personId });
  return { enrollment: 'REQUESTED', conversationId: chat.conversationId, agreed: false };
}

export type AgreeResult = { enrollment: 'REQUESTED' | 'ACTIVE' | 'REVOKED'; opened: boolean } | { error: 'NOT_BEGUN' };

/**
 * "Yes, I agree": the first book opens at once (no waiting for the founder). In the Play Store app the agreement is recorded and the
 * founder is told to approve it, since nothing there opens on trust. The person's "yes" shows in the chat as their own message.
 */
export async function agreeTraining(personId: string, store: boolean): Promise<AgreeResult> {
  const existing = await prisma.trainingEnrollment.findUnique({ where: { personId } });
  if (!existing || (existing.status === 'REQUESTED' && !existing.conditionsSentAt)) return { error: 'NOT_BEGUN' };
  if (existing.status === 'ACTIVE' || existing.status === 'REVOKED') return { enrollment: existing.status, opened: false };
  if (existing.agreedAt) return { enrollment: 'REQUESTED', opened: false };
  const now = new Date();
  const who = await prisma.person.findUnique({ where: { id: personId }, select: { id: true, name: true, preferredLanguage: true } });
  const founder = await centralAdminPerson();
  if (founder && who) await sendPrivateNotice(personId, founder.id, agreedText(isFrench(who.preferredLanguage)));
  if (store) {
    await prisma.trainingEnrollment.update({ where: { personId }, data: { agreedAt: now } });
    await recordAudit({ action: 'TRAINING_AGREED', targetType: 'Person', targetId: personId });
    if (who) await notifyReadRequested({ id: who.id, name: who.name }).catch(() => {});
    return { enrollment: 'REQUESTED', opened: false };
  }
  await prisma.trainingEnrollment.update({ where: { personId }, data: { agreedAt: now, status: 'ACTIVE', activatedAt: now } });
  await recordAudit({ action: 'TRAINING_AGREED', targetType: 'Person', targetId: personId });
  await recordAudit({ action: 'TRAINING_STARTED', targetType: 'Person', targetId: personId });
  await sendTrainingWelcome(personId).catch(() => {});
  return { enrollment: 'ACTIVE', opened: true };
}

/** Whether this person has been sent the conditions and not yet answered, and the chat they are in. */
export async function pendingAgreement(personId: string): Promise<{ pending: boolean; conversationId: string | null }> {
  const e = await prisma.trainingEnrollment.findUnique({ where: { personId }, select: { status: true, conditionsSentAt: true, agreedAt: true } });
  if (!e || e.status !== 'REQUESTED' || !e.conditionsSentAt || e.agreedAt) return { pending: false, conversationId: null };
  const chat = await openLeadershipChat(personId);
  return { pending: 'conversationId' in chat, conversationId: 'conversationId' in chat ? chat.conversationId : null };
}
