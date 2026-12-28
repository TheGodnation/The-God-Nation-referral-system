import { endRoomLive } from '../lib/roomLive';
import { communityNameFor, wantsFrench } from '../lib/communityName';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireMember } from '../lib/memberAuth';
import { requireCsrf } from '../lib/csrf';
import { asyncHandler } from '../lib/asyncHandler';
import { socialMutationLimiter } from '../lib/rateLimit';
import { recordAudit } from '../lib/audit';
import { profilePhotoPath } from '../lib/profilePhoto';
import { notifyEventNew } from '../lib/notifications';
import { changeSeriesFrom, extendSeries, stopSeries } from '../lib/eventSeries';
import {
  canManageEvents,
  canSeeEvents,
  creatableCommunities,
  DEFAULT_EVENT_MS,
  isPresent,
  presenceMap,
  visibleCommunityIds,
} from '../lib/events';

// /api/events — an assembly's calendar and its attendance sheet. Leaders of
// the assembly (and the central admin) add events and see who was present;
// members see the events of their assemblies and say "I will come". Only
// leaders tick who was present — and see the sheet. An event may point to a
// recorded teaching: a member who finishes it counts as present "by replay".
const router = Router();
router.use(requireMember);

const text = (max: number) => z.string().trim().max(max);
const eventSchema = z.object({
  communityId: z.string().min(1),
  title: text(200).min(1, 'Please give the event a title.'),
  description: text(6000).optional(),
  // The same in French (optional): French speakers see it.
  titleFr: text(200).optional(),
  descriptionFr: text(6000).optional(),
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date().optional(),
  location: text(200).optional(),
  onlineUrl: text(500)
    .refine((v) => v === '' || /^https?:\/\//i.test(v), 'The online link must start with http:// or https://')
    .optional(),
  replayTeachingId: z.string().min(1).nullable().optional(),
  // A new event can repeat every day or every week (the same time each date).
  repeat: z.enum(['NONE', 'DAILY', 'WEEKLY']).optional(),
  // When changing one date of a repeating event: change this date and all the later ones too.
  applyToSeries: z.boolean().optional(),
  // A gathering card in the chat (group Bible meditation or prayer), and the day's scripture (written on each date).
  gatheringKind: z.enum(['NONE', 'MEDITATION', 'PRAYER']).optional(),
  // What the room uses that day: the sharings, and prayer topics from members (a leader can always start a prayer point).
  sharingsOn: z.boolean().optional(),
  topicsOn: z.boolean().optional(),
  scriptureRef: text(200).optional(),
  scriptureEn: text(8000).optional(),
  scriptureFr: text(8000).optional(),
  // The card's time line (minutes) and the day's directions and questions (one per line).
  openingMinutes: z.number().int().min(0).max(180).nullable().optional(),
  closingMinutes: z.number().int().min(0).max(120).nullable().optional(),
  directionEn: text(4000).optional(),
  directionFr: text(4000).optional(),
  questionsEn: text(2000).optional(),
  questionsFr: text(2000).optional(),
});

const kindOf = (k: 'NONE' | 'MEDITATION' | 'PRAYER' | undefined) => (k === 'MEDITATION' || k === 'PRAYER' ? k : null);
/** The day's scripture fields that were sent (blank clears). */
type DayText = { scriptureRef?: string; scriptureEn?: string; scriptureFr?: string; directionEn?: string; directionFr?: string; questionsEn?: string; questionsFr?: string };
const scriptureOf = (d: DayText) => {
  const out: Record<string, string | null> = {};
  for (const k of ['scriptureRef', 'scriptureEn', 'scriptureFr', 'directionEn', 'directionFr', 'questionsEn', 'questionsFr'] as const) if (d[k] !== undefined) out[k] = d[k] || null;
  return out;
};
/** The time line's minutes that were sent (null: back to the usual). */
const minutesOf = (d: { openingMinutes?: number | null; closingMinutes?: number | null; sharingsOn?: boolean; topicsOn?: boolean }) => ({
  ...(d.sharingsOn !== undefined ? { sharingsOn: d.sharingsOn } : {}),
  ...(d.topicsOn !== undefined ? { topicsOn: d.topicsOn } : {}),
  ...(d.openingMinutes !== undefined ? { openingMinutes: d.openingMinutes } : {}),
  ...(d.closingMinutes !== undefined ? { closingMinutes: d.closingMinutes } : {}),
});

const personSelect = { id: true, name: true, photoStorageKey: true, photoUpdatedAt: true } as const;

/** An event the person may see, plus whether they may manage it. */
async function loadEvent(req: Request, res: Response) {
  const personId = req.member!.personId;
  const event = await prisma.assemblyEvent.findUnique({
    where: { id: req.params.id },
    include: { series: { select: { repeat: true, stoppedAt: true } }, community: { select: { id: true, name: true, nameFr: true } }, replayTeaching: { select: { id: true, title: true, mediaKind: true, communityId: true } } },
  });
  if (!event || !(await canSeeEvents(personId, event.communityId))) {
    res.status(404).json({ error: 'Event not found.' });
    return null;
  }
  return { event, personId, canManage: await canManageEvents(personId, event.communityId) };
}

async function checkReplay(communityId: string, teachingId: string | null | undefined) {
  if (!teachingId) return true;
  const t = await prisma.teaching.findUnique({ where: { id: teachingId }, select: { communityId: true } });
  return Boolean(t && t.communityId === communityId);
}

const listInclude = { community: { select: { name: true, nameFr: true } }, series: { select: { repeat: true, stoppedAt: true } } } as const;
type EventRow = Awaited<ReturnType<typeof prisma.assemblyEvent.findMany<{ include: typeof listInclude }>>>[number];

/** "DAILY" / "WEEKLY" while the series still runs, else null. */
const repeatOf = (e: { series: { repeat: 'DAILY' | 'WEEKLY'; stoppedAt: Date | null } | null }) => (e.series && !e.series.stoppedAt ? e.series.repeat : null);

function item(e: EventRow, mine: { going: boolean; presence: 'LIVE' | 'REPLAY' | null }, goingCount: number, french = false) {
  return {
    id: e.id,
    communityId: e.communityId,
    communityName: communityNameFor(e.community, french),
    title: (french && e.titleFr) || e.title,
    startsAt: e.startsAt,
    endsAt: e.endsAt,
    location: e.location,
    onlineUrl: e.onlineUrl,
    cancelled: Boolean(e.cancelledAt),
    repeat: repeatOf(e),
    hasReplay: Boolean(e.replayTeachingId),
    // The card in the chat, so lists can name it (the admin's "Today").
    gatheringKind: e.gatheringKind,
    topicsOn: e.topicsOn,
    going: mine.going,
    goingCount,
    presence: mine.presence,
  };
}

// GET /api/events — what is coming, what just happened, and where I may add events.
router.get('/', asyncHandler(async (req, res) => {
  const personId = req.member!.personId;
  const now = new Date();
  const visible = await visibleCommunityIds(personId);
  const where = visible === 'ALL' ? {} : { communityId: { in: visible } };
  const [upcoming, past] = await Promise.all([
    prisma.assemblyEvent.findMany({ where: { ...where, endsAt: { gte: now } }, orderBy: { startsAt: 'asc' }, take: 60, include: listInclude }),
    prisma.assemblyEvent.findMany({
      where: { ...where, endsAt: { lt: now, gte: new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000) } },
      orderBy: { startsAt: 'desc' },
      take: 40,
      include: listInclude,
    }),
  ]);
  const all = [...upcoming, ...past];
  const [rsvps, goingCounts, presence] = await Promise.all([
    prisma.eventRsvp.findMany({ where: { personId, eventId: { in: all.map((e) => e.id) } }, select: { eventId: true } }),
    prisma.eventRsvp.groupBy({ by: ['eventId'], where: { eventId: { in: all.map((e) => e.id) } }, _count: { _all: true } }),
    presenceMap(all, [personId]),
  ]);
  const going = new Set(rsvps.map((r) => r.eventId));
  const counts = new Map(goingCounts.map((g) => [g.eventId, g._count._all]));
  const shape = (e: EventRow) => {
    const c = presence.get(e.id)?.get(personId);
    return item(e, { going: going.has(e.id), presence: c?.live ? 'LIVE' : c?.replay ? 'REPLAY' : null }, counts.get(e.id) ?? 0, wantsFrench(req));
  };
  res.json({ upcoming: upcoming.map(shape), past: past.map(shape), creatable: await creatableCommunities(personId) });
}));

// POST /api/events — a leader of the assembly, or the central admin.
router.post('/', socialMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const personId = req.member!.personId;
  const parsed = eventSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Please check the event details.' });
  const d = parsed.data;
  if (!(await canManageEvents(personId, d.communityId))) return res.status(403).json({ error: 'Only the leaders of this assembly can add events.', code: 'NOT_ALLOWED' });
  const community = await prisma.community.findUnique({ where: { id: d.communityId }, select: { id: true, name: true, nameFr: true } });
  if (!community) return res.status(404).json({ error: 'Assembly not found.' });
  const endsAt = d.endsAt ?? new Date(d.startsAt.getTime() + DEFAULT_EVENT_MS);
  if (endsAt <= d.startsAt) return res.status(400).json({ error: 'The event must end after it starts.' });
  if (d.startsAt.getTime() > Date.now() + 366 * 24 * 60 * 60 * 1000) return res.status(400).json({ error: 'Please choose a date within the next year.' });
  if (!(await checkReplay(d.communityId, d.replayTeachingId))) return res.status(400).json({ error: 'That teaching does not belong to this assembly.' });

  const repeat = d.repeat === 'DAILY' || d.repeat === 'WEEKLY' ? d.repeat : null;
  const series = repeat
    ? await prisma.eventSeries.create({
        data: {
          communityId: d.communityId,
          repeat,
          title: d.title,
          description: d.description || null,
          titleFr: d.titleFr || null,
          descriptionFr: d.descriptionFr || null,
          location: d.location || null,
          onlineUrl: d.onlineUrl || null,
          durationMs: endsAt.getTime() - d.startsAt.getTime(),
          lastStartsAt: d.startsAt,
          createdByPersonId: personId,
          gatheringKind: kindOf(d.gatheringKind),
          ...minutesOf(d),
        },
      })
    : null;
  const event = await prisma.assemblyEvent.create({
    data: {
      seriesId: series?.id ?? null,
      communityId: d.communityId,
      title: d.title,
      description: d.description || null,
      titleFr: d.titleFr || null,
      descriptionFr: d.descriptionFr || null,
      startsAt: d.startsAt,
      endsAt,
      location: d.location || null,
      onlineUrl: d.onlineUrl || null,
      replayTeachingId: d.replayTeachingId ?? null,
      createdByPersonId: personId,
      gatheringKind: kindOf(d.gatheringKind),
      ...scriptureOf(d),
      ...minutesOf(d),
    },
  });
  // The coming dates of a repeating event are made at once (only the first one is announced).
  if (series) await extendSeries(series.id);
  await recordAudit({ action: 'EVENT_CREATED', targetType: 'AssemblyEvent', targetId: event.id, metadata: { communityId: d.communityId, repeat } });
  const members = await prisma.communityMembership.findMany({ where: { communityId: d.communityId, status: 'ACTIVE', personId: { not: personId } }, select: { personId: true } });
  await notifyEventNew({ id: event.id, title: event.title, titleFr: event.titleFr, startsAt: event.startsAt, communityName: community.name, communityNameFr: community.nameFr, repeat }, members.map((m) => m.personId)).catch(() => {});
  res.status(201).json({ id: event.id });
}));

// GET /api/events/summary?communityId= — per member: present at how many of the last events.
router.get('/summary', asyncHandler(async (req, res) => {
  const personId = req.member!.personId;
  const communityId = typeof req.query.communityId === 'string' ? req.query.communityId : '';
  if (!communityId || !(await canManageEvents(personId, communityId))) return res.status(403).json({ error: 'Only the leaders of this assembly can see this.', code: 'NOT_ALLOWED' });
  const last = Math.min(Math.max(parseInt(String(req.query.last ?? '10'), 10) || 10, 1), 30);
  const events = await prisma.assemblyEvent.findMany({
    where: { communityId, cancelledAt: null, startsAt: { lte: new Date() } },
    orderBy: { startsAt: 'desc' },
    take: last,
    select: { id: true, replayTeachingId: true, title: true, startsAt: true },
  });
  const members = await prisma.communityMembership.findMany({
    where: { communityId, status: 'ACTIVE' },
    select: { person: { select: personSelect } },
  });
  const presence = await presenceMap(events);
  const rows = members
    .map((m) => ({
      personId: m.person.id,
      name: m.person.name,
      photoUrl: profilePhotoPath(m.person),
      present: events.filter((e) => isPresent(presence.get(e.id)?.get(m.person.id))).length,
    }))
    .sort((a, b) => a.present - b.present || a.name.localeCompare(b.name));
  res.json({ total: events.length, items: rows });
}));

// GET /api/events/replay-options?communityId= — the teachings of this assembly a leader can attach as the replay.
router.get('/replay-options', asyncHandler(async (req, res) => {
  const personId = req.member!.personId;
  const communityId = typeof req.query.communityId === 'string' ? req.query.communityId : '';
  if (!communityId || !(await canManageEvents(personId, communityId))) return res.status(403).json({ error: 'Not allowed.', code: 'NOT_ALLOWED' });
  const items = await prisma.teaching.findMany({ where: { communityId }, orderBy: { createdAt: 'desc' }, take: 40, select: { id: true, title: true, mediaKind: true, createdAt: true } });
  res.json({ items });
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const found = await loadEvent(req, res);
  if (!found) return;
  const { event, personId, canManage } = found;
  const [mineRsvp, goingCount, presence, presentCount] = await Promise.all([
    prisma.eventRsvp.findUnique({ where: { eventId_personId: { eventId: event.id, personId } }, select: { id: true } }),
    prisma.eventRsvp.count({ where: { eventId: event.id } }),
    presenceMap([event], [personId]),
    canManage ? presentCountFor(event) : Promise.resolve(null),
  ]);
  const mine = presence.get(event.id)?.get(personId);
  res.json({
    id: event.id,
    communityId: event.communityId,
    communityName: communityNameFor(event.community, wantsFrench(req)),
    title: (wantsFrench(req) && event.titleFr) || event.title,
    description: (wantsFrench(req) && event.descriptionFr) || event.description,
    // Both languages as written (for changing the event).
    titleEn: event.title,
    titleFr: event.titleFr,
    descriptionEn: event.description,
    descriptionFr: event.descriptionFr,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    location: event.location,
    onlineUrl: event.onlineUrl,
    cancelled: Boolean(event.cancelledAt),
    repeat: repeatOf(event),
    // The gathering card in the chat, and the day's scripture as written (both languages, for changing it).
    gatheringKind: event.gatheringKind,
    scriptureRef: event.scriptureRef,
    scriptureEn: event.scriptureEn,
    scriptureFr: event.scriptureFr,
    directionEn: event.directionEn,
    directionFr: event.directionFr,
    questionsEn: event.questionsEn,
    questionsFr: event.questionsFr,
    openingMinutes: event.openingMinutes,
    closingMinutes: event.closingMinutes,
    sharingsOn: event.sharingsOn,
    topicsOn: event.topicsOn,
    hasCard: Boolean(event.gatheringMessageId),
    going: Boolean(mineRsvp),
    goingCount,
    mine: { live: Boolean(mine?.live), replayDone: Boolean(mine?.replay) },
    replay: event.replayTeaching ? { teachingId: event.replayTeaching.id, title: event.replayTeaching.title, mediaKind: event.replayTeaching.mediaKind } : null,
    canManage,
    // Only the leaders see the head count.
    ...(canManage ? { presentCount } : {}),
  });
}));

async function presentCountFor(event: { id: string; communityId: string; replayTeachingId: string | null }) {
  const members = await prisma.communityMembership.findMany({ where: { communityId: event.communityId, status: 'ACTIVE' }, select: { personId: true } });
  const presence = await presenceMap([event], members.map((m) => m.personId));
  return members.filter((m) => isPresent(presence.get(event.id)?.get(m.personId))).length;
}

const patchSchema = eventSchema.omit({ communityId: true, repeat: true }).partial();

router.patch('/:id', socialMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const found = await loadEvent(req, res);
  if (!found) return;
  if (!found.canManage) return res.status(403).json({ error: 'Only the leaders of this assembly can change events.', code: 'NOT_ALLOWED' });
  const parsed = patchSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Please check the event details.' });
  const d = parsed.data;
  const { event } = found;
  const startsAt = d.startsAt ?? event.startsAt;
  const endsAt = d.endsAt ?? (d.startsAt && !d.endsAt ? new Date(d.startsAt.getTime() + (event.endsAt.getTime() - event.startsAt.getTime())) : event.endsAt);
  if (endsAt <= startsAt) return res.status(400).json({ error: 'The event must end after it starts.' });
  if (d.replayTeachingId !== undefined && !(await checkReplay(event.communityId, d.replayTeachingId))) return res.status(400).json({ error: 'That teaching does not belong to this assembly.' });
  if (d.applyToSeries && event.seriesId && event.series && !event.series.stoppedAt) {
    // This date and every later one (and the dates still to come) change together.
    await changeSeriesFrom(event.seriesId, event.startsAt, {
      ...(d.title !== undefined ? { title: d.title } : {}),
      ...(d.description !== undefined ? { description: d.description || null } : {}),
      ...(d.titleFr !== undefined ? { titleFr: d.titleFr || null } : {}),
      ...(d.descriptionFr !== undefined ? { descriptionFr: d.descriptionFr || null } : {}),
      ...(d.location !== undefined ? { location: d.location || null } : {}),
      ...(d.onlineUrl !== undefined ? { onlineUrl: d.onlineUrl || null } : {}),
      ...(d.gatheringKind !== undefined ? { gatheringKind: kindOf(d.gatheringKind) } : {}),
      ...minutesOf(d),
      shiftMs: startsAt.getTime() - event.startsAt.getTime(),
      durationMs: endsAt.getTime() - startsAt.getTime(),
    });
    // The replay and the day's scripture belong to this date only.
    await prisma.assemblyEvent.update({ where: { id: event.id }, data: { ...(d.replayTeachingId !== undefined ? { replayTeachingId: d.replayTeachingId } : {}), ...scriptureOf(d) } });
    return res.json({ ok: true });
  }
  await prisma.assemblyEvent.update({
    where: { id: event.id },
    data: {
      ...(d.title !== undefined ? { title: d.title } : {}),
      ...(d.description !== undefined ? { description: d.description || null } : {}),
      ...(d.titleFr !== undefined ? { titleFr: d.titleFr || null } : {}),
      ...(d.descriptionFr !== undefined ? { descriptionFr: d.descriptionFr || null } : {}),
      ...(d.location !== undefined ? { location: d.location || null } : {}),
      ...(d.onlineUrl !== undefined ? { onlineUrl: d.onlineUrl || null } : {}),
      ...(d.replayTeachingId !== undefined ? { replayTeachingId: d.replayTeachingId } : {}),
      ...(d.gatheringKind !== undefined ? { gatheringKind: kindOf(d.gatheringKind) } : {}),
      ...scriptureOf(d),
      ...minutesOf(d),
      startsAt,
      endsAt,
      // A moved event gets its reminders again.
      ...(d.startsAt && d.startsAt.getTime() !== event.startsAt.getTime() ? { reminderSentAt: null, dayBeforeSentAt: null, morningSentAt: null, startedSentAt: null } : {}),
    },
  });
  res.json({ ok: true });
}));

router.post('/:id/cancel', socialMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const found = await loadEvent(req, res);
  if (!found) return;
  if (!found.canManage) return res.status(403).json({ error: 'Only the leaders of this assembly can cancel events.', code: 'NOT_ALLOWED' });
  await prisma.assemblyEvent.update({ where: { id: found.event.id }, data: { cancelledAt: new Date() } });
  await endRoomLive(found.event.id).catch(() => {});
  await recordAudit({ action: 'EVENT_CANCELLED', targetType: 'AssemblyEvent', targetId: found.event.id });
  res.json({ ok: true });
}));

// Stop a repeating event: no more dates, and the dates that have not started are cancelled.
router.post('/:id/stop-repeating', socialMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const found = await loadEvent(req, res);
  if (!found) return;
  if (!found.canManage) return res.status(403).json({ error: 'Only the leaders of this assembly can change events.', code: 'NOT_ALLOWED' });
  if (!found.event.seriesId) return res.status(400).json({ error: 'This event does not repeat.', code: 'NOT_REPEATING' });
  const cancelled = await stopSeries(found.event.seriesId);
  await recordAudit({ action: 'EVENT_SERIES_STOPPED', targetType: 'AssemblyEvent', targetId: found.event.id, metadata: { seriesId: found.event.seriesId, cancelled } });
  res.json({ ok: true, cancelled });
}));

// "I will come" / "I will not come".
router.put('/:id/rsvp', socialMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const found = await loadEvent(req, res);
  if (!found) return;
  if (found.event.cancelledAt) return res.status(409).json({ error: 'This event was cancelled.', code: 'CANCELLED' });
  if (found.event.endsAt < new Date()) return res.status(409).json({ error: 'This event is over.', code: 'OVER' });
  await prisma.eventRsvp.upsert({
    where: { eventId_personId: { eventId: found.event.id, personId: found.personId } },
    create: { eventId: found.event.id, personId: found.personId },
    update: {},
  });
  res.json({ going: true, goingCount: await prisma.eventRsvp.count({ where: { eventId: found.event.id } }) });
}));

router.delete('/:id/rsvp', socialMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const found = await loadEvent(req, res);
  if (!found) return;
  await prisma.eventRsvp.deleteMany({ where: { eventId: found.event.id, personId: found.personId } });
  res.json({ going: false, goingCount: await prisma.eventRsvp.count({ where: { eventId: found.event.id } }) });
}));

// The attendance sheet.
router.get('/:id/attendance', asyncHandler(async (req, res) => {
  const found = await loadEvent(req, res);
  if (!found) return;
  if (!found.canManage) return res.status(403).json({ error: 'Only the leaders of this assembly can see the attendance sheet.', code: 'NOT_ALLOWED' });
  const { event } = found;
  const members = await prisma.communityMembership.findMany({
    where: { communityId: event.communityId, status: 'ACTIVE' },
    select: { person: { select: personSelect } },
  });
  const ids = members.map((m) => m.person.id);
  const [presence, rsvps] = await Promise.all([presenceMap([event], ids), prisma.eventRsvp.findMany({ where: { eventId: event.id }, select: { personId: true } })]);
  const going = new Set(rsvps.map((r) => r.personId));
  const items = members
    .map((m) => {
      const c = presence.get(event.id)?.get(m.person.id);
      return {
        personId: m.person.id,
        name: m.person.name,
        photoUrl: profilePhotoPath(m.person),
        going: going.has(m.person.id),
        live: Boolean(c?.live),
        replay: Boolean(c?.replay),
        present: isPresent(c),
      };
    })
    .sort((a, b) => Number(b.present) - Number(a.present) || Number(b.going) - Number(a.going) || a.name.localeCompare(b.name));
  res.json({
    totals: { members: items.length, going: items.filter((i) => i.going).length, present: items.filter((i) => i.present).length, live: items.filter((i) => i.live).length, replay: items.filter((i) => !i.live && i.replay).length },
    items,
  });
}));

// Tick or untick a person (the leader's own marking).
router.put('/:id/attendance/:personId', socialMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const found = await loadEvent(req, res);
  if (!found) return;
  if (!found.canManage) return res.status(403).json({ error: 'Only the leaders of this assembly can mark attendance.', code: 'NOT_ALLOWED' });
  const parsed = z.object({ present: z.boolean() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Say whether the person was present.' });
  const { event } = found;
  const person = req.params.personId;
  if (!(await prisma.communityMembership.findFirst({ where: { communityId: event.communityId, personId: person, status: 'ACTIVE' }, select: { id: true } }))) {
    return res.status(404).json({ error: 'That person is not in this assembly.' });
  }
  if (parsed.data.present) {
    await prisma.eventAttendance.upsert({
      where: { eventId_personId: { eventId: event.id, personId: person } },
      create: { eventId: event.id, personId: person, markedByPersonId: found.personId },
      update: {},
    });
  } else {
    await prisma.eventAttendance.deleteMany({ where: { eventId: event.id, personId: person } });
  }
  res.json({ present: parsed.data.present });
}));

export default router;
