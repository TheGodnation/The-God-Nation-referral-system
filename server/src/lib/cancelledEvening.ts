import { prisma } from './prisma';
import { getHeadquartersCommunityId } from './tree';
import { recordAudit } from './audit';

// The founder cancelled the Headquarters evening of Saturday 26 December 2026 (8 pm in Cameroon), but the "in one hour" reminder still
// came: something at that hour was still on. At his request everything of Headquarters that starts between 7:30 and 8:30 pm that day is
// cancelled at start-up, so no "starting now" alert and no card come. Only that evening is touched: the next weeks stay as they are.
const FROM = new Date('2026-12-26T18:30:00Z');
const TO = new Date('2026-12-26T19:30:00Z');

/** Returns how many events were cancelled now. Never throws. Does nothing once the evening is over. */
export async function cancelEveningOf26December(now = new Date()): Promise<number> {
  try {
    if (now >= new Date('2026-12-26T21:00:00Z')) return 0;
    const hq = await getHeadquartersCommunityId();
    // What there is around that hour (titles and states only), so the reason can be read in the logs.
    const seen = await prisma.assemblyEvent.findMany({
      where: { startsAt: { gte: new Date('2026-12-26T17:00:00Z'), lte: new Date('2026-12-26T22:00:00Z') } },
      select: { id: true, title: true, communityId: true, startsAt: true, createdAt: true, cancelledAt: true, reminderSentAt: true, seriesId: true, gatheringKind: true },
      orderBy: { startsAt: 'asc' },
    });
    for (const { communityId, ...e } of seen) console.log(`[events] 26 December: ${JSON.stringify({ ...e, headquarters: communityId === hq })}`);
    const alerts = await prisma.adminAlert.findMany({ where: { OR: [{ scheduledFor: { gte: new Date('2026-12-26T17:00:00Z'), lte: new Date('2026-12-26T22:00:00Z') } }] }, select: { id: true, status: true, scheduledFor: true, sentAt: true } });
    for (const a of alerts) console.log(`[events] 26 December, planned alert: ${JSON.stringify(a)}`);
    if (!hq) return 0;
    let done = 0;
    for (const e of seen) {
      if (e.communityId !== hq || e.cancelledAt || e.startsAt < FROM || e.startsAt > TO) continue;
      const res = await prisma.assemblyEvent.updateMany({ where: { id: e.id, cancelledAt: null }, data: { cancelledAt: now } });
      if (res.count === 0) continue;
      done += 1;
      await recordAudit({ action: 'EVENT_CANCELLED', targetType: 'AssemblyEvent', targetId: e.id, metadata: { by: 'evening-26-december' } }).catch(() => {});
    }
    console.log(`[events] 26 December: ${done} still on and cancelled now`);
    return done;
  } catch (err) {
    console.error('[events] could not cancel the evening of 26 December', { error: err instanceof Error ? err.message : String(err) });
    return 0;
  }
}
