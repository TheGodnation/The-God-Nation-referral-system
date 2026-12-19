import { prisma } from './prisma';
import { pushToPersons } from './push';
import { isTranslationConfigured, translateText } from './translation';

// Phone alerts (push notifications) written by the National Coordinator. Who gets one is decided here; the text is kept in
// English and French and each person gets theirs. A scheduled alert is sent by the minute loop (processDueAlerts).

export type AlertAudience = 'EVERYONE' | 'LEADERS' | 'GROUP' | 'STUDENTS';

export const ALERT_TITLE_MAX = 60;
export const ALERT_BODY_MAX = 180;
export const DEFAULT_ALERT_URL = '/member/chats';

/** The people an alert is meant for (people who deleted their data are never included). */
export async function audiencePersonIds(audience: AlertAudience, communityId?: string | null): Promise<string[]> {
  const alive = { erasedAt: null } as const;
  if (audience === 'EVERYONE') {
    const rows = await prisma.person.findMany({ where: alive, select: { id: true } });
    return rows.map((r) => r.id);
  }
  if (audience === 'LEADERS') {
    const rows = await prisma.roleAssignment.findMany({ where: { roleType: 'SCOPED_LEADER', status: 'ACTIVE', person: alive }, select: { personId: true }, distinct: ['personId'] });
    return rows.map((r) => r.personId);
  }
  if (audience === 'GROUP') {
    if (!communityId) return [];
    const rows = await prisma.communityMembership.findMany({ where: { communityId, status: 'ACTIVE', person: alive }, select: { personId: true } });
    return rows.map((r) => r.personId);
  }
  const rows = await prisma.trainingEnrollment.findMany({ where: { status: 'ACTIVE', person: alive }, select: { personId: true } });
  return rows.map((r) => r.personId);
}

/** How many people the alert is for, and how many of them have notifications on (the only ones it can reach). */
export async function countAudience(audience: AlertAudience, communityId?: string | null): Promise<{ people: number; reachable: number; reachableIds: string[] }> {
  const ids = await audiencePersonIds(audience, communityId);
  if (ids.length === 0) return { people: 0, reachable: 0, reachableIds: [] };
  const subs = await prisma.pushSubscription.findMany({ where: { personId: { in: ids } }, select: { personId: true }, distinct: ['personId'] });
  const reachableIds = subs.map((s) => s.personId as string);
  return { people: ids.length, reachable: reachableIds.length, reachableIds };
}

export interface Bilingual { en: string; fr: string; translated: boolean }

/** The same text in English and in French. Written in either language; if it cannot be translated now, both are the text as written. */
export async function bilingual(text: string): Promise<Bilingual> {
  const clean = text.trim();
  if (!clean || !isTranslationConfigured()) return { en: clean, fr: clean, translated: false };
  const r = await translateText(clean).catch(() => null);
  if (!r) return { en: clean, fr: clean, translated: false };
  return r.detectedLanguage === 'fr' ? { en: r.translatedBody, fr: clean, translated: true } : { en: clean, fr: r.translatedBody, translated: true };
}

export interface AlertSendResult { reachable: number; delivered: number }

/** Sends the alert to the people in its audience who have notifications on, each in their own language. */
export async function deliverAlert(alert: { id: string; titleEn: string; titleFr: string; bodyEn: string; bodyFr: string; url: string | null; audience: AlertAudience; communityId: string | null }): Promise<AlertSendResult> {
  const { reachableIds } = await countAudience(alert.audience, alert.communityId);
  if (reachableIds.length === 0) return { reachable: 0, delivered: 0 };
  const people = await prisma.person.findMany({ where: { id: { in: reachableIds } }, select: { id: true, preferredLanguage: true } });
  const fr = people.filter((p) => String(p.preferredLanguage ?? '').toLowerCase().startsWith('fr')).map((p) => p.id);
  const frSet = new Set(fr);
  const en = reachableIds.filter((id) => !frSet.has(id));
  const url = alert.url || DEFAULT_ALERT_URL;
  let delivered = 0;
  if (en.length) delivered += (await pushToPersons(en, { title: alert.titleEn, body: alert.bodyEn, url, tag: `alert-${alert.id}` })).sent;
  if (fr.length) delivered += (await pushToPersons(fr, { title: alert.titleFr, body: alert.bodyFr, url, tag: `alert-${alert.id}` })).sent;
  return { reachable: reachableIds.length, delivered };
}

/** Sends one alert that is waiting (once only: it is claimed first, so a slow send is never repeated by the next minute). */
export async function sendAlertNow(id: string): Promise<AlertSendResult | null> {
  const claimed = await prisma.adminAlert.updateMany({ where: { id, status: 'SCHEDULED' }, data: { status: 'SENDING' } });
  if (claimed.count === 0) return null;
  const alert = await prisma.adminAlert.findUniqueOrThrow({ where: { id } });
  try {
    const result = await deliverAlert(alert);
    await prisma.adminAlert.update({ where: { id }, data: { status: 'SENT', sentAt: new Date(), reachable: result.reachable, delivered: result.delivered } });
    return result;
  } catch (err) {
    await prisma.adminAlert.update({ where: { id }, data: { status: 'SENT', sentAt: new Date() } }).catch(() => {});
    throw err;
  }
}

/** The minute loop: sends every scheduled alert whose time has come. */
export async function processDueAlerts(now = Date.now()): Promise<number> {
  const due = await prisma.adminAlert.findMany({ where: { status: 'SCHEDULED', scheduledFor: { lte: new Date(now) } }, select: { id: true }, orderBy: { scheduledFor: 'asc' }, take: 20 });
  let sent = 0;
  for (const a of due) {
    try {
      if (await sendAlertNow(a.id)) sent += 1;
    } catch (err) {
      console.error('[alerts] could not send a scheduled alert', { id: a.id, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return sent;
}
