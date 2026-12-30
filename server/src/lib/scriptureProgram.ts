import { fold } from './personSearch';

// Reading a pasted program ("Marie Example, Psalm 23:1-3", one person per line, a day or a time if wanted) and sharing the days out equally.
// Everything here is plain calculation (no database), so the preview the National Coordinator looks at and what is saved are the same.

const DAY = 24 * 3600_000;
/** Cameroon time, GMT+1, no summer time. */
const TZ = 3600_000;

// The books of the Bible, English and French, with the usual short forms (folded: no accents, lower case).
const BOOKS =
  'genesis gen genese exodus exode ex leviticus levitique lev numbers nombres nombre num deuteronomy deuteronome deut dt joshua josue judges juges ruth samuel sam kings rois roi chronicles chroniques chron chr ezra esdras nehemiah nehemie neh esther job psalms psalm psaumes psaume ps psa proverbs proverbes proverb proverbe prov pr ecclesiastes ecclesiaste eccl song cantique cantiques isaiah esaie isaie isa es jeremiah jeremie jer lamentations lam ezekiel ezechiel ezek ez daniel dan hosea osee joel amos obadiah abdias jonah jonas micah michee nahum habakkuk habacuc hab zephaniah sophonie haggai aggee zechariah zacharie zach zech malachi malachie mal matthew matthieu matt mt mark marc mk luke luc lk john jean jn acts actes act romans romains romain rom corinthians corinthiens cor galatians galates gal ephesians ephesiens eph philippians philippiens phil colossians colossiens col thessalonians thessaloniciens thess timothy timothee tim titus tite philemon hebrews hebreux heb james jacques jacq jas peter pierre pet pi jude revelation revelations apocalypse apoc rev ap'
    .split(' ')
    .sort((a, b) => b.length - a.length);
const VERSES = String.raw`\d{1,3}(?:\s*[:.v]\s*\d{1,3}(?:\s*[-–—]\s*\d{1,3}(?:\s*:\s*\d{1,3})?)?(?:\s*,\s*\d{1,3}(?!\s*(?::|h|am|pm|[a-z]))(?:\s*[-–—]\s*\d{1,3})?)*)?(?:\s*[-–—]\s*\d{1,3})?`;
const SCRIPTURE = new RegExp(String.raw`(?<![a-z0-9])(?:[1-3]\s?)?(?:${BOOKS.join('|')})\.?(?:\s+(?:of|des|de)\s+[a-z]+)?\s+${VERSES}`, 'g');

const WEEKDAYS: Record<string, number> = { monday: 1, mon: 1, lundi: 1, tuesday: 2, tue: 2, tues: 2, mardi: 2, wednesday: 3, wed: 3, mercredi: 3, thursday: 4, thu: 4, thur: 4, thurs: 4, jeudi: 4, friday: 5, fri: 5, vendredi: 5, saturday: 6, sat: 6, samedi: 6, sunday: 7, sun: 7, dimanche: 7 };
const MONTHS: Record<string, number> = { january: 1, jan: 1, janvier: 1, february: 2, feb: 2, fevrier: 2, march: 3, mars: 3, april: 4, apr: 4, avril: 4, may: 5, mai: 5, june: 6, juin: 6, july: 7, juillet: 7, august: 8, aug: 8, aout: 8, september: 9, sept: 9, sep: 9, septembre: 9, october: 10, oct: 10, octobre: 10, november: 11, nov: 11, novembre: 11, december: 12, dec: 12, decembre: 12 };
const names = (o: Record<string, number>) => Object.keys(o).sort((a, b) => b.length - a.length).join('|');

export interface ProgramLine {
  /** Its place in the pasted text (0, 1, 2 ...): a choice made by hand points at it. */
  index: number;
  name: string;
  phone: string | null;
  scriptures: string[];
  guidance: string | null;
  /** The day of the week (1 Monday ... 7 Sunday) or the date (YYYY-MM-DD), and the time (minutes after midnight), when the list says so. */
  weekday: number | null;
  date: string | null;
  minute: number | null;
}

/** The same length as the text, letter for letter, so that a place found in one is the same place in the other. */
const flat = (s: string) => [...s].map((c) => (fold(c).length === 1 ? fold(c) : c.length === 1 ? c : ' '.repeat(c.length))).join('');

export function readProgram(text: string, today: string): ProgramLine[] {
  const out: ProgramLine[] = [];
  // "Monday 4 January" on a line of its own: the day of the people under it.
  let heading: { weekday: number | null; date: string | null; minute: number | null } = { weekday: null, date: null, minute: null };
  text.split(/\r?\n/).slice(0, 2000).forEach((raw, index) => {
    let line = raw.replace(/[*_~]/g, ' ').replace(/^\s*(?:[-•·▪➤✓]|\d{1,3}\s*[.)-](?!\d))\s*/, '').slice(0, 600);
    if (!line.trim()) return;
    const cut = (re: RegExp): string[] => {
      const low = flat(line);
      const found: string[] = [];
      let kept = '';
      let at = 0;
      for (const m of low.matchAll(new RegExp(re.source, 'g'))) {
        found.push(line.slice(m.index, m.index + m[0].length));
        kept += line.slice(at, m.index) + ' | ';
        at = m.index + m[0].length;
      }
      line = kept + line.slice(at);
      return found;
    };
    const scriptures = cut(SCRIPTURE).map((s) => s.replace(/\s+/g, ' ').replace(/\s*[-–—]\s*/g, '-').trim());
    const phone = cut(/\+?\d[\d ().-]{7,}\d/)[0]?.replace(/[^\d+]/g, '') ?? null;
    let date: string | null = null;
    const iso = cut(/\b\d{4}-\d{2}-\d{2}\b/)[0];
    if (iso) date = iso;
    const named = cut(new RegExp(String.raw`\b(?:\d{1,2}(?:st|nd|rd|th|er)?\s+(?:${names(MONTHS)})|(?:${names(MONTHS)})\s+\d{1,2}(?:st|nd|rd|th)?)\b(?:\s+\d{4})?`))[0];
    if (named && !date) {
      const f = flat(named);
      const month = MONTHS[(f.match(new RegExp(names(MONTHS))) ?? [''])[0]];
      const day = Number((f.match(/\d{1,2}/) ?? ['0'])[0]);
      date = nextDate(day, month, Number((f.match(/\d{4}/) ?? ['0'])[0]) || null, today);
    }
    const slashed = cut(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/)[0];
    if (slashed && !date) {
      const [d, m, y] = slashed.split('/').map(Number);
      date = nextDate(d, m, y ? (y < 100 ? 2000 + y : y) : null, today);
    }
    const dayWord = cut(new RegExp(String.raw`\b(?:${names(WEEKDAYS)})\b\.?`))[0];
    const weekday = dayWord ? WEEKDAYS[flat(dayWord).replace('.', '')] : null;
    const time = cut(/\b(?:[01]?\d|2[0-3])\s*(?:[:h]\s*[0-5]\d\s*(?:am|pm)?|h\b|am\b|pm\b)/)[0];
    const minute = time ? minuteOf(flat(time)) : null;
    // What is left: the name first, then a word of guidance if there is one.
    const parts = line.split(/\s*[|,;:\t()]\s*|\s+[-–—]+\s+/).map((p) => p.replace(/^[\s.\-–—]+|[\s\-–—]+$/g, '').replace(/\s+/g, ' ')).filter((p) => /\p{L}{2}/u.test(p) && !/^(?:at|a|le|on|the|and|et|from|de)$/i.test(p));
    if (parts.length === 0 && !phone) {
      if (weekday || date || minute !== null) heading = { weekday: date ? null : weekday, date, minute };
      return;
    }
    const own = weekday || date;
    out.push({
      index,
      name: parts[0] ?? '',
      phone,
      scriptures,
      guidance: parts.slice(1).join('. ').slice(0, 1000) || null,
      weekday: own ? (date ? null : weekday) : heading.weekday,
      date: own ? date : heading.date,
      minute: minute ?? heading.minute,
    });
  });
  return out;
}

const pad = (n: number) => String(n).padStart(2, '0');
function nextDate(day: number, month: number, year: number | null, today: string): string | null {
  if (!(month >= 1 && month <= 12 && day >= 1 && day <= 31)) return null;
  const at = (y: number) => `${y}-${pad(month)}-${pad(day)}`;
  if (year) return at(year);
  const y = Number(today.slice(0, 4));
  return at(y) >= today ? at(y) : at(y + 1);
}
function minuteOf(t: string): number {
  let h = Number((t.match(/\d+/) ?? ['0'])[0]);
  const m = Number((t.match(/[:h]\s*(\d{2})/) ?? ['', '0'])[1]);
  if (t.includes('pm') && h < 12) h += 12;
  if (t.includes('am') && h === 12) h = 0;
  return h * 60 + m;
}

// ---- Finding the members ----

export interface Member { id: string; name: string; whatsappNumber?: string | null }
const wordsOf = (s: string) => fold(s).replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);

/** The member a line means: one, or several to choose from (none: nobody by that name in the group). */
export function findMember(line: Pick<ProgramLine, 'name' | 'phone'>, members: Member[]): { personId: string | null; candidates: Member[] } {
  if (line.phone) {
    const digits = line.phone.replace(/\D/g, '').slice(-9);
    const byPhone = members.filter((m) => digits.length >= 8 && (m.whatsappNumber ?? '').replace(/\D/g, '').endsWith(digits));
    if (byPhone.length === 1) return { personId: byPhone[0].id, candidates: byPhone };
  }
  const wanted = wordsOf(line.name).filter((w) => !['brother', 'sister', 'frere', 'soeur', 'bro', 'sis', 'pastor', 'pasteur', 'evangelist', 'evangeliste', 'mr', 'mrs', 'mme', 'dr'].includes(w));
  if (wanted.length === 0) return { personId: null, candidates: [] };
  const key = [...wanted].sort().join(' ');
  const all = members.map((m) => ({ m, w: wordsOf(m.name) }));
  let hit = all.filter((x) => [...x.w].sort().join(' ') === key);
  if (hit.length === 0) hit = all.filter((x) => wanted.every((w) => x.w.includes(w)));
  if (hit.length === 1) return { personId: hit[0].m.id, candidates: [hit[0].m] };
  // Not sure: those with the same name, else those who share a word of it (never chosen by the system).
  if (hit.length === 0) hit = all.filter((x) => wanted.some((w) => w.length > 2 && x.w.includes(w)));
  return { personId: null, candidates: hit.slice(0, 8).map((x) => x.m) };
}

// ---- Sharing out the days ----

export interface ProgramSettings {
  /** The first day (YYYY-MM-DD) and how many days; 0: as many as needed for everybody to teach once. */
  startDate: string;
  days: number;
  /** How many teach on Monday, Tuesday ... Sunday. */
  perDay: number[];
  /** The times of the day, minutes after midnight. */
  times: number[];
}
export interface Person { personId: string; scriptures: string[]; guidance: string | null; weekday: number | null; date: string | null; minute: number | null }
export interface Turn { personId: string; startsAt: Date; date: string; minute: number; scripture: string; guidance: string | null }

export const addDaysTo = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const momentOf = (date: string, minute: number) => new Date(Date.parse(`${date}T00:00:00Z`) + minute * 60_000 - TZ);
const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
/** With fewer teachings than times that day: the first and the last ones (6 am and 7 pm, not 6 am and 1 pm). */
export function timesFor(count: number, times: number[]): number[] {
  const t = [...new Set(times)].sort((a, b) => a - b);
  if (count >= t.length) return t;
  if (count <= 0) return [];
  return count === 1 ? [t[0]] : [...t.slice(0, count - 1), t[t.length - 1]];
}

/** Shares the teachings out: whoever has taught least comes next, a day asked for in the list is kept, nobody teaches twice the same day. */
export function shareOut(people: Person[], s: ProgramSettings, now: Date): { turns: Turn[]; without: string[] } {
  const taught = new Map(people.map((p) => [p.personId, 0]));
  const turns: Turn[] = [];
  const maxDays = s.days > 0 ? s.days : 366;
  const give = (p: Person, date: string, minute: number) => {
    const n = taught.get(p.personId)!;
    taught.set(p.personId, n + 1);
    turns.push({ personId: p.personId, startsAt: momentOf(date, minute), date, minute, scripture: p.scriptures[n] ?? '', guidance: p.guidance });
  };
  // A person with a date of their own teaches on it (and the others are shared around them).
  const dated = people.filter((p) => p.date);
  for (let d = 0; d < maxDays; d += 1) {
    if (s.days === 0 && people.every((p) => taught.get(p.personId)! > 0 || (p.date && p.date < addDaysTo(s.startDate, d)))) break;
    const date = addDaysTo(s.startDate, d);
    const open = timesFor(s.perDay[weekdayOf(date) - 1] ?? 0, s.times).filter((m) => momentOf(date, m).getTime() > now.getTime());
    const today = new Set<string>();
    const take = (p: Person, minute: number) => {
      today.add(p.personId);
      const i = open.indexOf(minute);
      if (i >= 0) open.splice(i, 1);
      give(p, date, minute);
    };
    for (const p of dated.filter((x) => x.date === date)) {
      const minute = p.minute ?? open[0] ?? s.times.find((m) => !turns.some((t) => t.date === date && t.minute === m)) ?? s.times[s.times.length - 1] ?? 360;
      if (momentOf(date, minute).getTime() > now.getTime()) take(p, minute);
    }
    for (const minute of [...open]) {
      const least = people
        .filter((p) => !p.date && !today.has(p.personId) && (!p.weekday || p.weekday === weekdayOf(date)) && (p.minute === null || p.minute === minute || !s.times.includes(p.minute)))
        .sort((a, b) => taught.get(a.personId)! - taught.get(b.personId)! || Number(Boolean(b.weekday)) - Number(Boolean(a.weekday)))[0];
      if (least) take(least, least.minute ?? minute);
    }
  }
  turns.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  return { turns, without: people.filter((p) => taught.get(p.personId) === 0).map((p) => p.personId) };
}

// ---- A teaching plan: a saved list of teachers who take the places in turn ----

/** The days, times and length of a teaching plan (the founder, 30 December 2026). */
export interface PlanSettings {
  /** The first day (YYYY-MM-DD) and the last one. */
  startDate: string;
  endDate: string;
  /** How many teach on Monday, Tuesday ... Sunday, and the times of the day (minutes after midnight). */
  perDay: number[];
  times: number[];
  /** Each person teaches about every so many days; 0: as soon as their turn comes back. */
  everyDays: number;
}

/** The places of one round: everybody once, and enough empty places for each to teach about every `everyDays` days. */
export function roundSize(teachers: number, s: Pick<PlanSettings, 'perDay' | 'times' | 'everyDays'>): number {
  const weekly = s.perDay.reduce((n, d) => n + Math.min(d, s.times.length), 0);
  return Math.max(teachers, Math.round((s.everyDays * weekly) / 7), 1);
}

/** Every place of the plan in order, with its number in the round: the teacher at that number in the list takes it (none: left empty). */
export function planPlaces(s: PlanSettings, size: number): { date: string; minute: number; startsAt: Date; slot: number }[] {
  const places: { date: string; minute: number; startsAt: Date; slot: number }[] = [];
  for (let d = 0; d < 400; d += 1) {
    const date = addDaysTo(s.startDate, d);
    if (date > s.endDate) break;
    for (const minute of timesFor(s.perDay[weekdayOf(date) - 1] ?? 0, s.times)) places.push({ date, minute, startsAt: momentOf(date, minute), slot: places.length % size });
  }
  return places;
}

/** The same day some months later, or the last day of that month when it has no such day. */
export function monthsAfter(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}

/**
 * Teachings pasted as text: each one starts with its title line (with or without a number), followed closely by a "Key scripture: ..."
 * line; everything until the next title is what the teacher reads.
 */
export function parseTeachings(text: string): { number: number; title: string; scripture: string; body: string }[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const key = /^[\s*_>#]*(?:key scripture|key verse|scripture|texte cl[ée]|verset cl[ée])\s*:\s*(.+?)[\s*_]*$/i;
  const starts: { title: number; key: number; scripture: string }[] = [];
  lines.forEach((line, i) => {
    const m = key.exec(line);
    if (!m) return;
    let t = i - 1;
    while (t >= 0 && !lines[t].trim()) t -= 1;
    if (t < 0 || i - t > 3 || (starts.length && t <= starts[starts.length - 1].key)) return;
    starts.push({ title: t, key: i, scripture: m[1].replace(/\s*[·|]\s*\d+\s*min.*$/i, '').trim().slice(0, 200) });
  });
  return starts.map((s, i) => ({
    number: i + 1,
    title: lines[s.title].replace(/^[\s#*_]+|[\s*_]+$/g, '').replace(/^\d{1,3}\s*[.)-]\s*/, '').slice(0, 200),
    scripture: s.scripture,
    body: lines.slice(s.key + 1, i + 1 < starts.length ? starts[i + 1].title : lines.length).join('\n').trim().slice(0, 30_000),
  }));
}

// ---- How a teacher is greeted ----

const TITLES = /^(?:(?:brother|sister|bro|sis|frère|frere|sœur|soeur|pastor|pasteur|evangelist|évangéliste|evangeliste|apostle|apôtre|apotre|prophet|prophète|prophete|elder|deacon|deaconess|ambassador|ambassadeur|ambassadrice|mr|mrs|mme|dr)\.?\s+)+/i;
export const withoutTitle = (name: string) => name.trim().replace(TITLES, '') || name.trim();

/** "Beloved Ambassador of the Kingdom" (the founder, 30 December 2026): one form in English; in French for a brother or a sister, both when not known. */
export function greetingFor(french: boolean, name: string, sex: string | null | undefined): string {
  const who = french
    ? sex === 'FEMALE' ? 'Bien-aimée Ambassadrice du Royaume' : sex === 'MALE' ? 'Bien-aimé Ambassadeur du Royaume' : 'Bien-aimé(e) Ambassadeur / Ambassadrice du Royaume'
    : 'Beloved Ambassador of the Kingdom';
  return `${who}, ${withoutTitle(name)},`;
}
