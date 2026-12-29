import crypto from 'crypto';
import { prisma } from './prisma';
import { pushToPersonsLocalized } from './pushLocalized';
import { isTranslationConfigured, translateName } from './translation';

// The alerts on members' phones about a live: "Live now" when it starts and, for those who did not join, "You missed our live" when it ends.
// Each reader gets them in their own language, the program name included (only that name goes to Google's translator).

/** Both alerts carry the same marks, so the second takes the place of the first: on the screen (tag) and, for a phone that was off, while
 * it is still waiting to be delivered (topic). */
const alertMarks = (communityId: string) => ({ tag: `live-${communityId}`, topic: crypto.createHash('sha256').update(`live:${communityId}`).digest('base64url').slice(0, 32) });

/** A live that was given no name of its own (the page then sends one of these). */
const hasName = (title: string) => !['live event', 'direct', ''].includes(title.trim().toLowerCase());

/** The alert is not held back longer than this for the translator: the name then stays as it was typed. */
const TRANSLATE_WAIT_MS = Number(process.env.LIVE_TITLE_WAIT_MS ?? 6000);

interface Names { en: string; fr: string }

/** The program name in both languages, whichever of the two it was typed in; null when it cannot be translated now. */
export async function liveNames(title: string, waitMs = TRANSLATE_WAIT_MS): Promise<Names | null> {
  const typed = title.trim();
  if (!hasName(typed) || !isTranslationConfigured()) return null;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((r) => { timer = setTimeout(() => r(null), waitMs); });
  const result = await Promise.race([translateName(typed, { timeoutMs: waitMs }).catch(() => null), late]);
  clearTimeout(timer);
  // One line, without the quotation marks or full stop a translator may add around a name.
  const other = result?.translatedBody.replace(/\s+/g, ' ').trim().replace(/^["«“]\s*|\s*["»”]$/g, '').replace(/\.$/, '').slice(0, 120);
  if (!result || !other) return null;
  return result.detectedLanguage === 'fr' ? { fr: typed, en: other } : { en: typed, fr: other };
}

export function liveNowText(french: boolean, groupName: string, name: string): { title: string; body: string } {
  const what = hasName(name) ? name.trim() : french ? 'Direct' : 'Live event';
  return french
    ? { title: `🔴 En direct · ${groupName}`, body: `${what}. Touchez pour rejoindre et écouter.` }
    : { title: `🔴 Live now · ${groupName}`, body: `${what}. Tap to join and listen.` };
}

const DAYS = [['Sunday', 'dimanche'], ['Monday', 'lundi'], ['Tuesday', 'mardi'], ['Wednesday', 'mercredi'], ['Thursday', 'jeudi'], ['Friday', 'vendredi'], ['Saturday', 'samedi']] as const;

/** The words of "You missed our live", in Cameroon time (UTC+1 all year). A live that was given no name of its own is not named. */
export function missedLiveText(french: boolean, groupName: string, name: string, startedAt: Date): { title: string; body: string } {
  const local = new Date(startedAt.getTime() + 60 * 60 * 1000);
  const day = DAYS[local.getUTCDay()][french ? 1 : 0];
  const h = local.getUTCHours();
  const min = String(local.getUTCMinutes()).padStart(2, '0');
  const when = french ? `${day} à ${h} h ${min}` : `${day} at ${((h + 11) % 12) + 1}:${min} ${h < 12 ? 'am' : 'pm'}`;
  const what = hasName(name) ? `${name.trim()}, ${when}` : when.charAt(0).toUpperCase() + when.slice(1);
  return french
    ? { title: `🙏 Vous avez manqué notre direct · ${groupName}`, body: `${what}. Rejoignez-nous la prochaine fois.` }
    : { title: `🙏 You missed our live · ${groupName}`, body: `${what}. Please join us next time.` };
}

const load = (eventId: string) => prisma.liveEvent.findUnique({ where: { id: eventId }, include: { community: { select: { name: true } } } });

async function membersExcept(communityId: string, leftOut: string[]): Promise<string[]> {
  const rows = await prisma.communityMembership.findMany({ where: { communityId, status: 'ACTIVE', personId: { notIn: leftOut } }, select: { personId: true } });
  return rows.map((r) => r.personId);
}

export async function tellLiveNow(eventId: string): Promise<void> {
  const before = await load(eventId);
  if (!before) return;
  const names = await liveNames(before.title);
  if (names) await prisma.liveEvent.update({ where: { id: eventId }, data: { titleEn: names.en, titleFr: names.fr } }).catch(() => {});
  // Ended while the name was being translated: "Live now" must not arrive after "You missed our live".
  const ev = await load(eventId);
  if (!ev || ev.status !== 'LIVE') return;
  await pushToPersonsLocalized(await membersExcept(ev.communityId, [ev.hostPersonId]), (french) => ({
    ...liveNowText(french, ev.community.name, (french ? names?.fr : names?.en) ?? ev.title),
    ...alertMarks(ev.communityId),
    url: `/member/chats/group/${ev.communityId}`,
  }));
}

export async function tellWhoMissed(eventId: string): Promise<void> {
  const ev = await load(eventId);
  if (!ev) return;
  const names = ev.titleEn && ev.titleFr ? { en: ev.titleEn, fr: ev.titleFr } : await liveNames(ev.title);
  await pushToPersonsLocalized(await membersExcept(ev.communityId, [ev.hostPersonId, ...ev.joinedIds]), (french) => ({
    ...missedLiveText(french, ev.community.name, (french ? names?.fr : names?.en) ?? ev.title, ev.startedAt),
    ...alertMarks(ev.communityId),
    url: `/member/chats/group/${ev.communityId}`,
  }));
}
