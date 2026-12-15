import { prisma } from './prisma';
import { CLIENT_URL } from './env';
import { waLink } from './giftOrders';
import { centralAdminPerson } from './trainingWelcome';
import { isBlockedEitherWay } from './social';
import { getOrCreatePrivateConversation } from './privateMessaging';
import { isFrench, sendPrivateNotice } from './privateNotice';

// "Contact The God Nation leadership team". A member opens a private chat with the founder (the central admin); a visitor
// fills a short form (name, WhatsApp number, what it is about, message) that lands in the founder's app, where each message
// has a WhatsApp button (a greeting already written), a "Send the sign-up link" button for people who want to join, and
// "Answered" once replied to.

export type ContactTopicName = 'SUPPORT' | 'ACADEMY' | 'JOINING' | 'OTHER';

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

/** The first words the leadership sends back on WhatsApp, in the visitor's language. */
export function contactGreeting(lang: 'en' | 'fr', name: string): string {
  return lang === 'fr'
    ? `Bonjour ${firstName(name)}, ici l'équipe de direction de The God Nation. Merci pour votre message. `
    : `Hello ${firstName(name)}, this is The God Nation leadership team. Thank you for your message. `;
}

/** The sign-up link sent on WhatsApp to someone who wants to join. */
export function signupInvitation(lang: 'en' | 'fr', name: string): string {
  const url = `${CLIENT_URL.replace(/\/+$/, '')}/member/join${lang === 'fr' ? '?lang=fr' : ''}`;
  return lang === 'fr'
    ? `Bonjour ${firstName(name)}, bienvenue ! Voici le lien pour rejoindre The God Nation : ${url}\nInscrivez-vous, puis nous vous accompagnerons pas à pas. Que Dieu vous bénisse.`
    : `Hello ${firstName(name)}, welcome! Here is the link to join The God Nation: ${url}\nSign up, and we will walk with you step by step. God bless you.`;
}

/** A member's private chat with the leadership team (the central admin): reopened when it exists, created otherwise. */
export async function openLeadershipChat(personId: string): Promise<{ conversationId: string } | { error: 'NO_LEADER' | 'SELF' | 'BLOCKED' }> {
  const admin = await centralAdminPerson();
  if (!admin) return { error: 'NO_LEADER' };
  if (admin.id === personId) return { error: 'SELF' };
  if (await isBlockedEitherWay(personId, admin.id)) return { error: 'BLOCKED' };
  const existing = await prisma.privateConversation.findFirst({
    where: { OR: [{ memberPersonId: admin.id, initiatorPersonId: personId }, { memberPersonId: personId, initiatorPersonId: admin.id }] },
    select: { id: true },
  });
  if (existing) return { conversationId: existing.id };
  const conversation = await getOrCreatePrivateConversation(admin.id, { type: 'PERSON', personId });
  return { conversationId: conversation.id };
}

/** The founder's first words in a chat that would otherwise open blank: "What can I do for you today?" */
export function leadershipGreeting(french: boolean, name: string, signature: string): string {
  const first = firstName(name);
  return french
    ? `La paix soit avec vous, ${first} ! 🙏\nQue puis-je faire pour vous aujourd’hui ? Écrivez-moi ici, je vous réponds.\n${signature}`
    : `Peace be with you, ${first}! 🙏\nWhat can I do for you today? Write to me here, and I will answer you.\n${signature}`;
}

/** If the chat has no message at all yet, the founder's profile opens it with a greeting (once: afterwards it is not empty). Never throws. */
export async function greetLeadershipChatIfEmpty(personId: string, conversationId: string): Promise<boolean> {
  try {
    if ((await prisma.privateMessage.count({ where: { conversationId } })) > 0) return false;
    const admin = await centralAdminPerson();
    const who = await prisma.person.findUnique({ where: { id: personId }, select: { name: true, preferredLanguage: true, erasedAt: true, isTestData: true } });
    if (!admin || !who || who.erasedAt) return false;
    return await sendPrivateNotice(admin.id, personId, leadershipGreeting(isFrench(who.preferredLanguage), who.name, `— ${admin.name}`));
  } catch {
    return false;
  }
}

/** The visitors' messages, waiting first (newest first), then the latest answered ones. */
export async function contactMessagesList() {
  const [waiting, answered] = await Promise.all([
    prisma.contactMessage.findMany({ where: { answeredAt: null }, orderBy: { createdAt: 'desc' }, take: 200 }),
    prisma.contactMessage.findMany({ where: { answeredAt: { not: null } }, orderBy: { answeredAt: 'desc' }, take: 50 }),
  ]);
  const row = (m: (typeof waiting)[number]) => {
    const lang = m.language === 'fr' ? 'fr' : 'en';
    return {
      id: m.id,
      name: m.name,
      email: m.email,
      whatsapp: m.whatsapp,
      topic: m.topic,
      message: m.message,
      language: lang,
      createdAt: m.createdAt,
      answeredAt: m.answeredAt,
      whatsappUrl: waLink(m.whatsapp, contactGreeting(lang, m.name)),
      signupUrl: m.topic === 'JOINING' ? waLink(m.whatsapp, signupInvitation(lang, m.name)) : null,
    };
  };
  return { waiting: waiting.map(row), answered: answered.map(row) };
}

export async function markContactAnswered(id: string, personId: string, answered = true): Promise<boolean> {
  const found = await prisma.contactMessage.findUnique({ where: { id }, select: { id: true } });
  if (!found) return false;
  await prisma.contactMessage.update({ where: { id }, data: answered ? { answeredAt: new Date(), answeredByPersonId: personId } : { answeredAt: null, answeredByPersonId: null } });
  return true;
}
