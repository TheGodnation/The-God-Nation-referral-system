import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { CLIENT_URL } from './env';
import { getHeadquartersCommunityId } from './tree';
import { isCentralAdminPerson } from './centralAdmin';
import { sendPrivateNotice, isFrench, languagesOf } from './privateNotice';
import { fold } from './personSearch';
import { findMember, greetingFor, monthsAfter, parseTeachings, planPlaces, roundSize, type PlanSettings } from './scriptureProgram';
import { ScriptureError, removeTurn, scriptureAllowedIn, whenOf, tellYellowButton } from './scriptureTurns';

// The teaching plan of the daily scripture teaching (the founder, 30 December 2026): a book of teaching guides and a saved list of
// teachers; the system shares the dates and the guides out, tells each teacher, and new teachers are given the empty places.

const HOUR = 3600_000;

// ---------------------------------------------------------------- the books

/** Books shipped with the app, sealed (this repository is public and a book is not): opened with the server's key, never published. */
const SHIPPED = [{ slug: 'secrets-of-dominion', title: 'Teaching Program for Leaders', titleFr: 'Programme d’enseignement pour les responsables', file: 'teaching-books/secrets-of-dominion.enc', frFile: 'teaching-books/secrets-of-dominion-fr.enc' }];
interface ShippedGuide { number: number; title: string; scripture: string; body: string }

function openSealedFile(relative: string, key = process.env.CLINIC_ANSWERS_KEY): ShippedGuide[] | null {
  const file = [path.resolve(process.cwd(), relative), path.resolve(process.cwd(), '..', relative), path.resolve(__dirname, '../../..', relative), path.resolve(__dirname, '../../../..', relative)].find((p) => fs.existsSync(p));
  if (!file || !key) return null;
  try {
    const data = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64');
    const open = crypto.createDecipheriv('aes-256-gcm', Buffer.from(key.trim(), 'base64'), data.subarray(0, 12));
    open.setAuthTag(data.subarray(12, 28));
    return JSON.parse(Buffer.concat([open.update(data.subarray(28)), open.final()]).toString('utf8')) as ShippedGuide[];
  } catch {
    return null;
  }
}

export async function loadShippedTeachingBooks(): Promise<number> {
  let done = 0;
  for (const b of SHIPPED) {
    const guides = openSealedFile(b.file);
    if (!guides) {
      console.warn('[teaching-books] a book could not be opened; it is not loaded', { book: b.slug });
      continue;
    }
    const french = new Map((openSealedFile(b.frFile) ?? []).map((g) => [g.number, g]));
    const book = await prisma.teachingBook.upsert({ where: { slug: b.slug }, create: { slug: b.slug, title: b.title, titleFr: b.titleFr }, update: { title: b.title, titleFr: b.titleFr } });
    for (const g of guides) {
      const fr = french.get(g.number);
      const data = { title: g.title, scripture: g.scripture, body: g.body, titleFr: fr?.title ?? null, scriptureFr: fr?.scripture ?? null, bodyFr: fr?.body ?? null };
      await prisma.teachingGuide.upsert({ where: { bookId_number: { bookId: book.id, number: g.number } }, create: { bookId: book.id, number: g.number, ...data }, update: data });
    }
    done += guides.length;
    console.info('[teaching-books] loaded', { book: b.slug, teachings: guides.length, french: french.size });
  }
  return done;
}

/** New teachings put in by the central admin, as text. */
export async function addBook(title: string, text: string): Promise<{ id: string; teachings: number }> {
  const teachings = parseTeachings(text);
  if (teachings.length === 0) throw new ScriptureError('No teaching found. Each one needs a title line, then a line that starts with "Key scripture:".', 400, 'NO_TEACHINGS');
  if (teachings.length > 500) throw new ScriptureError('500 teachings at most in one book.', 400, 'TOO_MANY');
  const slug = `own-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const book = await prisma.teachingBook.create({ data: { slug, title: title.trim().slice(0, 120) || 'Teachings', guides: { create: teachings } } });
  return { id: book.id, teachings: teachings.length };
}

export async function listBooks() {
  const books = await prisma.teachingBook.findMany({ orderBy: { createdAt: 'asc' }, include: { _count: { select: { guides: true } } } });
  return books.map((b) => ({ id: b.id, title: b.title, titleFr: b.titleFr, teachings: b._count.guides }));
}

// ---------------------------------------------------------------- the saved list of teachers

export async function planGroup(communityId?: string) {
  const id = communityId || (await getHeadquartersCommunityId());
  const community = id ? await prisma.community.findUnique({ where: { id }, select: { id: true, name: true } }) : null;
  if (!community) throw new ScriptureError('Choose a group.', 404);
  if (!scriptureAllowedIn(community.name, undefined, community.id === (await getHeadquartersCommunityId()))) throw new ScriptureError('This is being tried out in the test group only for now.', 403, 'TEST_GROUP_ONLY');
  return community;
}

const membersOf = async (communityId: string) =>
  (await prisma.communityMembership.findMany({ where: { communityId, status: 'ACTIVE', person: { erasedAt: null } }, select: { person: { select: { id: true, name: true, whatsappNumber: true } } } })).map((r) => r.person);

export interface RosterEntry { id: string; personId: string | null; name: string; candidates: { id: string; name: string }[] }

export async function getRoster(communityId: string): Promise<RosterEntry[]> {
  const rows = await prisma.teacherRoster.findMany({ where: { communityId }, orderBy: { position: 'asc' }, include: { person: { select: { name: true, erasedAt: true } } } });
  const members = rows.some((r) => !r.personId) ? await membersOf(communityId) : [];
  return rows
    .filter((r) => !r.person?.erasedAt)
    .map((r) => ({ id: r.id, personId: r.personId, name: r.person?.name ?? r.name, candidates: r.personId ? [] : findMember({ name: r.name, phone: null }, members).candidates.map((c) => ({ id: c.id, name: c.name })) }));
}

/** The whole list as the central admin left it, in its order. */
export async function saveRoster(communityId: string, entries: { personId?: string | null; name?: string }[]): Promise<RosterEntry[]> {
  const ids = entries.flatMap((e) => (e.personId ? [e.personId] : []));
  if (new Set(ids).size !== ids.length) throw new ScriptureError('The same person is on the list twice.', 400, 'TWICE');
  const members = new Map((await membersOf(communityId)).map((m) => [m.id, m.name]));
  if (ids.some((id) => !members.has(id))) throw new ScriptureError('Somebody on the list is not a member of this group.', 400, 'NOT_MEMBER');
  await prisma.$transaction([
    prisma.teacherRoster.deleteMany({ where: { communityId } }),
    prisma.teacherRoster.createMany({ data: entries.slice(0, 500).map((e, position) => ({ communityId, personId: e.personId ?? null, name: e.personId ? '' : String(e.name ?? '').trim().slice(0, 120), position })) }),
  ]);
  return getRoster(communityId);
}

/**
 * The first list, given by the central admin in the server's SCRIPTURE_ROSTER setting (names separated by ";"; names are not kept
 * in this public repository). Saved once, in Headquarters, only while its list is empty.
 */
export async function seedRoster(setting = process.env.SCRIPTURE_ROSTER): Promise<number> {
  const names = String(setting ?? '').split(';').map((n) => n.trim()).filter(Boolean);
  const hq = await getHeadquartersCommunityId();
  if (!names.length || !hq || (await prisma.teacherRoster.count({ where: { communityId: hq } }))) return 0;
  const members = await membersOf(hq);
  const taken = new Set<string>();
  // Also a member whose account has fewer names than were written ("Jean Exemple" for "Jean Paul Exemple"): only when one fits.
  const shorter = (name: string) => {
    const words = new Set(fold(name).split(/\s+/));
    const fit = members.filter((m) => { const w = fold(m.name).split(/\s+/).filter(Boolean); return w.length >= 2 && w.every((x) => words.has(x)); });
    return fit.length === 1 ? fit[0].id : null;
  };
  const data = names.map((name, position) => {
    const found = findMember({ name, phone: null }, members).personId ?? shorter(name);
    const personId = found && !taken.has(found) ? found : null;
    if (personId) taken.add(personId);
    return { communityId: hq, personId, name: personId ? '' : name, position };
  });
  await prisma.teacherRoster.createMany({ data });
  console.info('[teaching-plan] first list of teachers saved', { teachers: data.length, notFound: data.filter((d) => !d.personId).length });
  return data.length;
}

// ---------------------------------------------------------------- the plan

export interface PlanInput { communityId?: string; bookId: string; firstNumber: number; startDate: string; months: number; perDay: number[]; times: number[]; everyDays: number }
type StoredPlan = PlanSettings & { bookId: string; firstNumber: number; roundSize: number };

const storedPlan = (v: Prisma.JsonValue | null): StoredPlan | null => (v && typeof v === 'object' && !Array.isArray(v) && 'roundSize' in v ? (v as unknown as StoredPlan) : null);

/** The plan now running in a group: the last one with a teaching still to come. */
export async function runningPlan(communityId: string, now = new Date()) {
  const programs = await prisma.scriptureProgram.findMany({ where: { communityId, turns: { some: { status: { in: ['PLANNED', 'KEPT'] }, startsAt: { gt: now } } } }, orderBy: { createdAt: 'desc' }, include: { turns: { include: { guide: { select: { number: true } } }, orderBy: { startsAt: 'asc' } } } });
  return programs.find((p) => storedPlan(p.plan)) ?? null;
}

/** The first teaching not yet given out from a book, so that the next plan carries on where the last one ended. */
export async function nextNumber(communityId: string, bookId: string): Promise<number> {
  const [last, size] = await Promise.all([
    prisma.teachingGuide.findFirst({ where: { bookId, turns: { some: { communityId } } }, orderBy: { number: 'desc' }, select: { number: true } }),
    prisma.teachingGuide.count({ where: { bookId } }),
  ]);
  return last && last.number < size ? last.number + 1 : 1;
}

async function build(input: PlanInput, now: Date) {
  const community = await planGroup(input.communityId);
  const roster = await getRoster(community.id);
  if (roster.length === 0) throw new ScriptureError('The list of teachers is empty.', 400, 'NO_TEACHERS');
  const times = [...new Set(input.times)].sort((a, b) => a - b);
  if (!times.length || input.perDay.every((n) => n === 0)) throw new ScriptureError('Choose at least one time and one day.', 400, 'NO_TIMES');
  const s: PlanSettings = { startDate: input.startDate, endDate: monthsAfter(input.startDate, input.months), perDay: input.perDay, times, everyDays: input.everyDays };
  const size = roundSize(roster.length, s);
  const guides = await prisma.teachingGuide.findMany({ where: { bookId: input.bookId, number: { gte: input.firstNumber } }, orderBy: { number: 'asc' } });
  if (!guides.length) throw new ScriptureError('There is no teaching with that number in this book.', 400, 'NO_GUIDE');
  const turns: { personId: string; startsAt: Date; guide: (typeof guides)[number] }[] = [];
  for (const place of planPlaces(s, size)) {
    const teacher = roster[place.slot];
    if (!teacher?.personId || place.startsAt.getTime() <= now.getTime()) continue;
    if (turns.length >= guides.length) break;
    turns.push({ personId: teacher.personId, startsAt: place.startsAt, guide: guides[turns.length] });
  }
  return { community, roster, settings: s, size, turns, bookEnds: turns.length >= guides.length };
}

export async function previewPlan(input: PlanInput, now = new Date()) {
  const p = await build(input, now);
  const nameOf = new Map(p.roster.flatMap((r) => (r.personId ? [[r.personId, r.name] as const] : [])));
  return {
    group: p.community.name,
    teachers: p.roster.length,
    notFound: p.roster.filter((r) => !r.personId).map((r) => r.name),
    teachings: p.turns.length,
    endDate: p.settings.endDate,
    bookEnds: p.bookEnds,
    emptyPerRound: p.size - p.roster.filter((r) => r.personId).length,
    turns: p.turns.map((t) => ({ personId: t.personId, name: nameOf.get(t.personId) ?? '', startsAt: t.startsAt.toISOString(), number: t.guide.number, title: t.guide.title, scripture: t.guide.scripture })),
  };
}

// The same steps as on the guide page (client i18n scripture.how_1..6), sent with the dates so no teacher misses them.
const HOW_EN = [
  'Before your day, read your guide more than once and think on the key scripture.',
  'You have *10 minutes*. Find a quiet place, charge your phone and turn on your data.',
  'To record ahead and keep: open the group and tap the *yellow microphone* 🎙 beside the normal one, then “Start recording”. Teach: you can pause ⏸, listen and continue. Then tap the arrow ↑ and “Keep it for…”. A few minutes later, tap the yellow microphone again, then “Check your words”. It goes to the group by itself at your time.',
  'To teach live: at your time, tap the normal microphone 🎙, teach, then tap the arrow ↑. It goes to the group at once.',
  'If you make a mistake while recording, tap the bin 🗑 and start again. For a kept teaching, tap “Record again”.',
];
const HOW_FR = [
  'Avant votre jour, lisez votre guide plus d’une fois et méditez le texte clé.',
  'Vous avez *10 minutes*. Trouvez un endroit calme, chargez votre téléphone et allumez vos données.',
  'Pour enregistrer à l’avance et garder : ouvrez le groupe et touchez le *micro jaune* 🎙 à côté du micro normal, puis « Commencer à enregistrer ». Enseignez : vous pouvez faire une pause ⏸, écouter et continuer. Puis touchez la flèche ↑ et « Le garder pour… ». Quelques minutes après, touchez encore le micro jaune, puis « Vérifiez vos paroles ». Il part tout seul dans le groupe à votre heure.',
  'Pour enseigner en direct : à votre heure, touchez le micro normal 🎙, enseignez, puis touchez la flèche ↑. Il part tout de suite dans le groupe.',
  'Si vous vous trompez pendant l’enregistrement, touchez la corbeille 🗑 et recommencez. Pour un enseignement gardé, touchez « Enregistrer à nouveau ».',
];

export function planMessage(french: boolean, d: { greeting?: string; group: string; turns: { startsAt: Date; scripture: string; title: string; guide?: string }[] }): string {
  const colon = french ? ' : ' : ': ';
  const read = french ? 'Lisez votre guide complet' : 'Read your full guide';
  const list = d.turns.map((t) => `📖 *${whenOf(t.startsAt, french)}*${colon}${t.scripture}, ${t.title}${t.guide ? `\n${read}${colon}${t.guide}` : ''}`).join('\n\n');
  const hello = d.greeting ? `${d.greeting}\n\n` : '';
  const how = (french ? HOW_FR : HOW_EN).map((step, i) => `${i + 1}. ${step}`).join('\n');
  return hello + (french
    ? `Vous allez enseigner la parole de Dieu dans « ${d.group} ».\n\n${list}\n(heure du Cameroun)\n\n*Mes consignes pour votre enseignement*\n${how}`
    : `You are going to teach the word of God in “${d.group}”.\n\n${list}\n(Cameroon time)\n\n*My instructions for your teaching*\n${how}`);
}
async function tellTeachers(byPersonId: string, programId: string, personIds: string[], now = new Date()): Promise<void> {
  const languages = await languagesOf(personIds);
  const teachers = new Map((await prisma.person.findMany({ where: { id: { in: personIds } }, select: { id: true, name: true, sex: true } })).map((p) => [p.id, p]));
  for (const personId of personIds) {
    const turns = await prisma.scriptureTurn.findMany({ where: { programId, personId, status: 'PLANNED', startsAt: { gt: now } }, orderBy: { startsAt: 'asc' }, include: { guide: true, program: { select: { communityId: true } } } });
    if (!turns.length) continue;
    const french = isFrench(languages.get(personId));
    const group = await prisma.community.findUnique({ where: { id: turns[0].communityId }, select: { name: true } });
    const teacher = teachers.get(personId);
    const body = planMessage(french, {
      greeting: teacher ? greetingFor(french, teacher.name, teacher.sex) : undefined,
      group: group?.name ?? '',
      turns: turns.map((t) => ({ startsAt: t.startsAt, scripture: (french && t.guide?.scriptureFr) || t.scripture, title: (french && t.guide?.titleFr) || t.guide?.title || '', guide: t.guide ? `${CLIENT_URL}/member/scripture-guide/${t.id}?lang=${french ? 'fr' : 'en'}` : undefined })),
    });
    await sendPrivateNotice(byPersonId, personId, body).catch(() => false);
    // And, after the dates, the message about the yellow microphone (a teacher who has it already is not told again).
    await tellYellowButton(byPersonId, personId, turns[0].communityId).catch(() => false);
  }
}

export async function createPlan(input: PlanInput, byPersonId: string, now = new Date()): Promise<{ programId: string; teachings: number; people: number }> {
  const p = await build(input, now);
  if (p.roster.some((r) => !r.personId)) throw new ScriptureError('Some names still need to be checked.', 409, 'TO_CHECK');
  if (await runningPlan(p.community.id, now)) throw new ScriptureError('A teaching plan is already running. Stop it first, or add new teachers to it.', 409, 'RUNNING');
  if (!p.turns.length) throw new ScriptureError('Nobody has a day in this plan.', 409, 'NO_TURNS');
  const stored: StoredPlan = { ...p.settings, bookId: input.bookId, firstNumber: input.firstNumber, roundSize: p.size };
  const program = await prisma.scriptureProgram.create({
    data: {
      communityId: p.community.id,
      createdByPersonId: byPersonId,
      plan: stored as unknown as Prisma.InputJsonValue,
      turns: { create: p.turns.map((t) => ({ communityId: p.community.id, personId: t.personId, startsAt: t.startsAt, scripture: t.guide.scripture, guideId: t.guide.id })) },
    },
  });
  const ids = [...new Set(p.turns.map((t) => t.personId))];
  void tellTeachers(byPersonId, program.id, ids, now).catch(() => {});
  return { programId: program.id, teachings: p.turns.length, people: ids.length };
}

/**
 * After the list has changed: a new teacher takes an empty place (the next unused teachings, from two days ahead), and whoever was
 * taken off loses their days to come. Nobody else's date or teaching changes.
 */
// Saturday, then Monday (0 is Monday, as in perDay).
const NEW_TEACHER_WEEKDAYS = [5, 0];
const NOON = 12 * 60;

export async function syncPlan(communityId: string, byPersonId: string, now = new Date()): Promise<{ added: string[]; removed: number; waiting: string[] }> {
  const program = await runningPlan(communityId, now);
  const plan = storedPlan(program?.plan ?? null);
  if (!program || !plan) throw new ScriptureError('No teaching plan is running.', 404, 'NOT_RUNNING');
  const roster = (await getRoster(communityId)).filter((r) => r.personId);
  const onList = new Set(roster.map((r) => r.personId!));
  const gone = program.turns.filter((t) => t.status !== 'POSTED' && t.startsAt.getTime() > now.getTime() && !onList.has(t.personId));
  for (const t of gone) await removeTurn(t.id);
  const goneIds = new Set(gone.map((t) => t.id));
  const turns = program.turns.filter((t) => !goneIds.has(t.id));

  // A new teacher takes a place that is free in the plan (someone was taken off). When there is none, a weekly day of their own at noon,
  // because the evenings have the meetings: Saturday, then Monday (the founder, 31 December 2026). Nobody else's date moves.
  const places = planPlaces(plan, plan.roundSize);
  const slotAt = new Map(places.map((p) => [p.startsAt.getTime(), p.slot]));
  const usedSlots = new Set(turns.filter((t) => onList.has(t.personId)).flatMap((t) => (slotAt.has(t.startsAt.getTime()) ? [slotAt.get(t.startsAt.getTime())!] : [])));
  const weekly = NEW_TEACHER_WEEKDAYS.map((weekday) => planPlaces({ ...plan, perDay: Array.from({ length: 7 }, (_, i) => (i === weekday ? 1 : 0)), times: [NOON] }, 1));
  const usedDays = new Set(weekly.flatMap((w, i) => (turns.some((t) => onList.has(t.personId) && w.some((p) => p.startsAt.getTime() === t.startsAt.getTime())) ? [i] : [])));
  const takenTimes = new Set(turns.map((t) => t.startsAt.getTime()));
  const usedNumbers = new Set(turns.flatMap((t) => (t.guide ? [t.guide.number] : [])));
  const unused = (await prisma.teachingGuide.findMany({ where: { bookId: plan.bookId, number: { gte: plan.firstNumber } }, orderBy: { number: 'asc' } })).filter((g) => !usedNumbers.has(g.number));

  const withTurns = new Set(turns.map((t) => t.personId));
  const added: string[] = [];
  const waiting: string[] = [];
  const create: { communityId: string; programId: string; personId: string; startsAt: Date; scripture: string; guideId: string }[] = [];
  const free = (p: { startsAt: Date }) => p.startsAt.getTime() > now.getTime() + 48 * HOUR && !takenTimes.has(p.startsAt.getTime());
  const daysFor = (): { startsAt: Date }[] => {
    for (let slot = 0; slot < plan.roundSize; slot += 1) {
      if (usedSlots.has(slot)) continue;
      const mine = places.filter((p) => p.slot === slot && free(p));
      if (mine.length) { usedSlots.add(slot); return mine; }
    }
    for (let i = 0; i < weekly.length; i += 1) {
      if (usedDays.has(i)) continue;
      const mine = weekly[i].filter(free);
      if (mine.length) { usedDays.add(i); return mine; }
    }
    return [];
  };
  for (const teacher of roster.filter((r) => !withTurns.has(r.personId!))) {
    const mine = unused.length ? daysFor().slice(0, unused.length) : [];
    if (mine.length === 0) {
      waiting.push(teacher.name);
      continue;
    }
    for (const p of mine) {
      const guide = unused.shift()!;
      create.push({ communityId, programId: program.id, personId: teacher.personId!, startsAt: p.startsAt, scripture: guide.scripture, guideId: guide.id });
    }
    added.push(teacher.name);
  }
  if (create.length) await prisma.scriptureTurn.createMany({ data: create });
  void tellTeachers(byPersonId, program.id, [...new Set(create.map((c) => c.personId))], now).catch(() => {});
  const goneNames = [...new Set(gone.map((t) => t.personId))];
  const languages = await languagesOf(goneNames);
  for (const personId of goneNames) {
    const fr = isFrench(languages.get(personId));
    void sendPrivateNotice(byPersonId, personId, fr ? 'Vos prochains jours d’enseignement ont été retirés du programme. Merci.' : 'Your teaching days to come have been taken off the program. Thank you.').catch(() => false);
  }
  return { added, removed: goneNames.length, waiting };
}

// ---------------------------------------------------------------- what the teacher reads

// The books say "Read this scripture aloud:" above each verse; on the guide the verse stands by itself (the founder, 31 December 2026).
const READ_ALOUD = /^\*\*(?:Read this (?:key )?scripture aloud|Lisez à haute voix ce verset(?: clé)?)\s*:\*\*[ \t]*\n+/gm;
export const withoutReadAloud = (body: string) => body.replace(READ_ALOUD, '');

/** `auto`: the guide opens in the teacher's own language (or French, when the teacher reads the app in French). */
export async function guideFor(turnId: string, personId: string, want: 'en' | 'fr' | 'auto', readerFrench = false) {
  const t = await prisma.scriptureTurn.findUnique({ where: { id: turnId }, include: { guide: { include: { book: true } }, person: { select: { name: true, sex: true, preferredLanguage: true } } } });
  if (!t?.guide || (t.personId !== personId && !(await isCentralAdminPerson(personId)))) throw new ScriptureError('There is no guide here for you.', 404, 'NO_GUIDE');
  const g = t.guide;
  const lang: 'en' | 'fr' = want !== 'auto' ? want : isFrench(t.person.preferredLanguage) || (t.personId === personId && readerFrench) ? 'fr' : 'en';
  const fr = lang === 'fr' && Boolean(g.bodyFr && g.titleFr);
  return {
    lang,
    greeting: greetingFor(lang === 'fr', t.person.name, t.person.sex),
    communityId: t.communityId,
    startsAt: t.startsAt.toISOString(),
    book: (fr && g.book.titleFr) || g.book.title,
    number: g.number,
    title: fr ? g.titleFr! : g.title,
    scripture: fr ? g.scriptureFr ?? g.scripture : g.scripture,
    body: withoutReadAloud(fr ? g.bodyFr! : g.body),
  };
}
