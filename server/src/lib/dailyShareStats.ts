import { prisma } from './prisma';
import { sourceOf } from './growthReport';
import { referrerHostOf } from '../routes/referrals';

// What visitors do on a shared day's page (decided by the founder on 4 December 2026): opened it, reached the end of the
// teaching, tapped Join, tapped a Share button, and whether they then joined. Anonymous: only the browser's visitor id, never a
// name. Each action is counted once per visitor per day, with where the visitor came from (the share button's app, a website, an
// ad). WhatsApp does not tell a website who sent the visitor, so each Share button marks its own link ("utm_source=whatsapp").

export type ShareEventKind = 'OPENED' | 'READ_END' | 'JOIN_TAP' | 'SHARED' | 'QUESTION_TAP' | 'WHATSAPP_TAP';

export interface ShareEventInput {
  kind: ShareEventKind;
  utmSource?: string;
  fbclid?: string;
  ttclid?: string;
  gclid?: string;
  referrer?: string;
}

/** Notes one action of one visitor on one day (the day by its id or its date). Counted once; later repeats change nothing. */
export async function recordShareEvent(readingId: string, visitorId: string, input: ShareEventInput, ownHost?: string): Promise<boolean> {
  const where = /^\d{4}-\d{2}-\d{2}$/.test(readingId) ? { date: new Date(`${readingId}T00:00:00.000Z`) } : { id: readingId };
  const reading = await prisma.dailyReading.findUnique({ where, select: { id: true } });
  if (!reading) return false;
  const source = sourceOf({
    utmSource: input.utmSource?.slice(0, 40) || null,
    utmCampaign: null,
    fbclid: input.fbclid || null,
    ttclid: input.ttclid || null,
    gclid: input.gclid || null,
    referrerHost: referrerHostOf(input.referrer, ownHost),
    referralCodeId: null,
  });
  await prisma.dailyShareEvent.createMany({ data: [{ readingId: reading.id, visitorId, kind: input.kind, source }], skipDuplicates: true });
  return true;
}

export interface VisitorCounts {
  opened: number;
  readToEnd: number;
  tappedQuestion: number;
  tappedWhatsapp: number;
  tappedJoin: number;
  shared: number;
  joined: number;
}

const empty = (): VisitorCounts => ({ opened: 0, readToEnd: 0, tappedQuestion: 0, tappedWhatsapp: 0, tappedJoin: 0, shared: 0, joined: 0 });

/**
 * For each day: how many visitors opened it, read to the end, tapped Join, shared, and joined afterwards (a sign-up from a
 * visitor who had opened that day's page), overall and by where they came from. A visitor's place is where they first opened.
 */
export async function visitorStats(readingIds: string[]): Promise<Map<string, { total: VisitorCounts; bySource: { source: string; counts: VisitorCounts }[] }>> {
  const out = new Map<string, { total: VisitorCounts; bySource: { source: string; counts: VisitorCounts }[] }>();
  if (readingIds.length === 0) return out;
  const events = await prisma.dailyShareEvent.findMany({ where: { readingId: { in: readingIds } }, select: { readingId: true, visitorId: true, kind: true, source: true, createdAt: true } });
  const visitorIds = [...new Set(events.map((e) => e.visitorId))];
  const registrations = visitorIds.length
    ? await prisma.registration.findMany({ where: { visitorId: { in: visitorIds }, isTestData: false }, select: { visitorId: true, createdAt: true } })
    : [];
  const joinedAt = new Map<string, Date>();
  for (const r of registrations) {
    const had = joinedAt.get(r.visitorId);
    if (!had || r.createdAt < had) joinedAt.set(r.visitorId, r.createdAt);
  }
  for (const id of readingIds) {
    const mine = events.filter((e) => e.readingId === id);
    const sourceOfVisitor = new Map<string, string>();
    const openedAt = new Map<string, Date>();
    for (const e of mine) {
      const prior = sourceOfVisitor.get(e.visitorId);
      if (e.kind === 'OPENED' || !prior) sourceOfVisitor.set(e.visitorId, e.source ?? 'direct');
      if (e.kind === 'OPENED') openedAt.set(e.visitorId, e.createdAt);
    }
    const total = empty();
    const by = new Map<string, VisitorCounts>();
    const bump = (visitor: string, key: keyof VisitorCounts) => {
      total[key]++;
      const s = sourceOfVisitor.get(visitor) ?? 'direct';
      let c = by.get(s);
      if (!c) by.set(s, (c = empty()));
      c[key]++;
    };
    for (const e of mine) {
      if (e.kind === 'OPENED') bump(e.visitorId, 'opened');
      else if (e.kind === 'READ_END') bump(e.visitorId, 'readToEnd');
      else if (e.kind === 'QUESTION_TAP') bump(e.visitorId, 'tappedQuestion');
      else if (e.kind === 'WHATSAPP_TAP') bump(e.visitorId, 'tappedWhatsapp');
      else if (e.kind === 'JOIN_TAP') bump(e.visitorId, 'tappedJoin');
      else if (e.kind === 'SHARED') bump(e.visitorId, 'shared');
    }
    for (const [visitor, at] of openedAt) {
      const joined = joinedAt.get(visitor);
      if (joined && joined >= at) bump(visitor, 'joined');
    }
    out.set(id, { total, bySource: [...by.entries()].map(([source, counts]) => ({ source, counts })).sort((a, b) => b.counts.opened - a.counts.opened || a.source.localeCompare(b.source)) });
  }
  return out;
}
