import { prisma } from './prisma';
import { notifyEventStage, type EventStage } from './notifications';
import { extendSeries } from './eventSeries';
import { postDueGatheringCards } from './gatherings';
import { processLiveRecordings } from './liveRecording';
import { closeStaleRooms, processMeditationAlerts } from './gatheringRoom';
import { processPrayerMixes } from './prayerMixServer';
import { processDueAlerts } from './adminAlerts';

// Reminders before an event, to every member of its assembly, by phone alert and in the bell (each once):
//   - the evening before at 18:00 Cameroon time ("Tomorrow at 20:00") — not for events that repeat every day;
//   - the morning of the day at 08:00 ("Today at 20:00");
//   - about an hour before;
//   - when it starts ("We are starting now").
// A reminder whose moment had passed before the event was added is not sent late (except the last two).

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** Cameroon is UTC+1 all year (no summer time). */
const CAMEROON_OFFSET_MS = HOUR;
export const REMIND_BEFORE_MS = HOUR;
/** "Starting now" is still sent up to this long after the start (the check runs every minute). */
export const START_GRACE_MS = 20 * 60 * 1000;

const cameroonMidnight = (t: number) => Math.floor((t + CAMEROON_OFFSET_MS) / DAY) * DAY - CAMEROON_OFFSET_MS;
export const dayBeforeAt = (startsAt: number) => cameroonMidnight(startsAt) - DAY + 18 * HOUR;
export const morningAt = (startsAt: number) => cameroonMidnight(startsAt) + 8 * HOUR;

/** "20:00" in Cameroon time. */
export function cameroonTime(d: Date): string {
  const c = new Date(d.getTime() + CAMEROON_OFFSET_MS);
  return `${String(c.getUTCHours()).padStart(2, '0')}:${String(c.getUTCMinutes()).padStart(2, '0')}`;
}

export interface StageInput {
  startsAt: Date;
  endsAt: Date;
  createdAt: Date;
  repeat: 'DAILY' | 'WEEKLY' | null;
  dayBeforeSentAt: Date | null;
  morningSentAt: Date | null;
  reminderSentAt: Date | null;
  startedSentAt: Date | null;
}

/** Which reminder is due for this event now, if any. Pure. */
export function dueStage(e: StageInput, now: number): EventStage | null {
  const s = e.startsAt.getTime();
  const created = e.createdAt.getTime();
  if (now >= s) return !e.startedSentAt && now < s + START_GRACE_MS && now < e.endsAt.getTime() ? 'START' : null;
  // Made less than an hour before it starts: "starts in about an hour" would be wrong (the members have just been told of it).
  if (now >= s - REMIND_BEFORE_MS) return e.reminderSentAt || created > s - REMIND_BEFORE_MS ? null : 'HOUR';
  const morning = morningAt(s);
  if (now >= morning) return !e.morningSentAt && morning >= created ? 'MORNING' : null;
  const eve = dayBeforeAt(s);
  if (now >= eve) return !e.dayBeforeSentAt && e.repeat !== 'DAILY' && eve >= created ? 'DAY_BEFORE' : null;
  return null;
}

const FIELD = { DAY_BEFORE: 'dayBeforeSentAt', MORNING: 'morningSentAt', HOUR: 'reminderSentAt', START: 'startedSentAt' } as const;

export async function processEventReminders(now = Date.now()): Promise<number> {
  const events = await prisma.assemblyEvent.findMany({
    where: {
      cancelledAt: null,
      startsAt: { gt: new Date(now - START_GRACE_MS), lte: new Date(now + 2 * DAY) },
      OR: [{ dayBeforeSentAt: null }, { morningSentAt: null }, { reminderSentAt: null }, { startedSentAt: null }],
    },
    include: { community: { select: { name: true, nameFr: true } }, series: { select: { repeat: true } } },
  });
  let sent = 0;
  for (const event of events) {
    const stage = dueStage({ ...event, repeat: event.series?.repeat ?? null }, now);
    if (!stage) continue;
    // Mark first (only if still unmarked), so a slow send is never repeated by the next tick.
    const field = FIELD[stage];
    const marked = await prisma.assemblyEvent.updateMany({ where: { id: event.id, [field]: null }, data: { [field]: new Date(now) } });
    if (marked.count === 0) continue;
    const members = await prisma.communityMembership.findMany({ where: { communityId: event.communityId, status: 'ACTIVE' }, select: { personId: true } });
    await notifyEventStage(
      { id: event.id, title: event.title, titleFr: event.titleFr, startsAt: event.startsAt, communityId: event.communityId, community: event.community, onlineUrl: event.onlineUrl },
      stage,
      members.map((m) => m.personId),
    ).catch(() => {});
    sent += 1;
  }
  return sent;
}

/** Every minute: makes the coming dates of repeating events, then sends the reminders that are due. Never overlaps, never throws. */
export function startEventReminderLoop(): void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await extendSeries();
      await processEventReminders();
      // Phone alerts the National Coordinator scheduled for now.
      await processDueAlerts();
      // The card of a meditation or prayer is posted in the chat a few minutes before it starts.
      await postDueGatheringCards();
      // A room still open 30 minutes after its planned end closes by itself.
      await closeStaleRooms();
      // The meditation time is up: the leaders are told by phone.
      await processMeditationAlerts();
      // Praying together: the server joins the voices of prayers that ended into one small sound.
      await processPrayerMixes();
      // The live teachings that are over: their pieces are joined (on its own, a long one takes a few minutes).
      void processLiveRecordings().catch((err) => console.error('[live-recording] tick failed', { error: err instanceof Error ? err.message : String(err) }));
    } catch (err) {
      console.error('[events] reminder tick failed', { error: err instanceof Error ? err.message : String(err) });
    } finally {
      running = false;
    }
  };
  setTimeout(() => void tick(), 15_000).unref();
  setInterval(() => void tick(), 60_000).unref();
}
