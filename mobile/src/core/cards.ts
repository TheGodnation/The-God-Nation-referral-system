import type { ServerMessage } from './chatStore';
import { getLang, plural, t, type TextKey } from './texts';

// The special cards of an assembly's chat (a teaching, the reading of the day, a gathering, the rating of a teaching), read from what the
// server sends. Each opens its page of the website; the rating is given here. Pure logic.

export type Level = 'EXCELLENT' | 'VERY_GOOD' | 'GOOD' | 'KEEP_GROWING';
export const LEVELS: Level[] = ['EXCELLENT', 'VERY_GOOD', 'GOOD', 'KEEP_GROWING'];
export interface Rating { teacher: string; topic: string; total: number; counts: Record<Level, number>; mine: Level | null; own: boolean; canRate: boolean }

export type Card =
  | { type: 'teaching'; title: string; parts: string; status: string; tone: 'good' | 'warn' | 'next' | 'plain'; totals: string; to: string }
  | { type: 'daily'; title: string; day: number; date: string; image: string | null; excerpt: string; note: string; taught: string; score: string; counts: string; button: string; to: string }
  | { type: 'rating'; rating: Rating }
  | { type: 'gathering'; eventId: string };

const obj = (v: unknown): Record<string, any> | null => (v && typeof v === 'object' ? (v as Record<string, any>) : null);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const safeId = (v: unknown) => (typeof v === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(v) ? v : null);
const locale = () => (getLang() === 'fr' ? 'fr-FR' : 'en-GB');
const tokens = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
const whenText = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(locale(), { weekday: 'long', hour: '2-digit', minute: '2-digit' });
};

export function ratingOf(v: unknown): Rating | null {
  const r = obj(v);
  if (!r) return null;
  const counts = obj(r.counts) ?? {};
  return { teacher: str(r.teacherName), topic: str(r.topic), total: num(r.total), counts: Object.fromEntries(LEVELS.map((l) => [l, num(counts[l])])) as Record<Level, number>, mine: LEVELS.includes(r.myLevel) ? r.myLevel : null, own: r.isOwnTeaching === true, canRate: r.canRate === true };
}

/** The card of a message; null when it has none (or is not known to this version: the line that opens the website is shown then). */
export function cardOf(m: ServerMessage, now = Date.now()): Card | null {
  const x = m as Record<string, any>;
  const tc = obj(x.teaching);
  if (tc && safeId(tc.id)) {
    const percent = String(Math.round(num(tc.myPercentage)));
    const closed = Date.parse(str(tc.closesAt)) < now;
    const [status, tone]: [string, 'good' | 'warn' | 'next' | 'plain'] =
      tc.myState === 'PASSED' ? [t('tc_passed', { percent }), 'good'] : tc.myState === 'FAILED' ? [t('tc_failed', { percent }), 'warn'] : tc.myState === 'FINISHED' ? [t('tc_finished'), 'next'] : [t(tc.myState === 'STARTED' ? 'tc_started' : closed ? 'tc_closed' : 'tc_new'), 'plain'];
    const kind = tc.mediaKind === 'AUDIO' ? `🎧 ${t('tc_audio')}` : tc.mediaKind === 'VIDEO' ? `🎬 ${t('tc_video')}` : tc.mediaKind === 'PDF' ? '📄 PDF' : '';
    const all = obj(tc.totals);
    const totals = all && num(all.members) > 0 ? [t('tc_totals', { finished: String(num(all.finished)), members: String(num(all.members)) }), num(all.taken) > 0 ? t('tc_quiz', { passed: String(num(all.passed)), taken: String(num(all.taken)) }) : ''].filter(Boolean).join(' · ') : '';
    return { type: 'teaching', title: str(tc.title), parts: [tc.hasText ? `📖 ${t('tc_text')}` : '', kind].filter(Boolean).join(' · '), status, tone, totals, to: `/member/teachings/${tc.id}` };
  }
  const d = x.kind === 'DAILY_READING' ? obj(x.dailyCard) : null;
  if (d && safeId(d.readingId)) {
    const rates = { early: tokens(num(obj(d.rates)?.early) || 2), normal: tokens(num(obj(d.rates)?.normal) || 1) };
    const open = now < Date.parse(str(d.openUntil));
    const early = now < Date.parse(str(d.doubleUntil));
    const mine = obj(d.mine) ?? {};
    return {
      type: 'daily', title: str(d.hookTitle), day: num(d.dayNumber), date: str(d.dateLine),
      image: /^[A-Za-z0-9/_.-]+$/.test(str(d.image)) && !str(d.image).includes('..') ? `/${str(d.image).replace(/^\/+/, '')}` : null,
      excerpt: str(d.excerpt),
      note: !open ? t('d_closed') : early ? `⚡ ${t('d_double', { ...rates, when: whenText(str(d.doubleUntil)) })}` : t('d_single', { ...rates, when: whenText(str(d.openUntil)) }),
      taught: str(d.taughtBy) ? `🎙 ${t('d_taught', { name: str(d.taughtBy) })}` : '',
      score: mine.answered ? `✓ ${t('d_scored', { correct: String(num(mine.correct)) })}` : '',
      counts: t('d_counts', { read: String(num(d.readCount)), answered: String(num(d.answeredCount)) }),
      button: t(mine.answered ? 'd_review' : mine.canAnswer ? 'd_answer' : 'd_read'),
      to: `/member/daily/${d.readingId}`,
    };
  }
  const rating = x.kind === 'TEACHING_RATING' ? ratingOf(x.ratingCard) : null;
  if (rating) return { type: 'rating', rating };
  const eventId = x.kind === 'GATHERING' ? safeId(obj(x.gathering)?.eventId) : null;
  return eventId ? { type: 'gathering', eventId } : null;
}

export const ratedLine = (r: Rating) => (r.total === 0 ? t('r_nobody') : plural('r_rated_one', 'r_rated_other', r.total));

export interface Gathering {
  kicker: string; title: string; when: string; live: string; status: string; scripture: string;
  present: string; faces: { personId: string; name: string; photoUrl: string | null }[]; reactions: string;
  /** Empty when the gathering was cancelled. */
  button: string; reward: string;
  /** Still going on (or about to): looked at again now and then. */
  on: boolean;
}
const EMOJI: Record<string, string> = { AMEN: '🙏', POWER: '🔥', GLORY: '🙌', LOVE: '❤️' };

/** What the card of a gathering says, from the server's answer about it (/api/gatherings/:id). */
export function gatheringOf(v: unknown, now = Date.now()): Gathering | null {
  const g = obj(v);
  const room = obj(g?.room);
  if (!g || !room) return null;
  const starts = Date.parse(str(g.startsAt));
  const ends = Date.parse(str(g.endsAt));
  if (Number.isNaN(starts) || Number.isNaN(ends)) return null;
  const clock = (at: number) => new Date(at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
  const day = new Date(starts).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
  const closed = room.step === 'CLOSED';
  const cancelled = g.cancelled === true;
  const before = now < starts;
  const present = obj(g.present) ?? {};
  const kicker: TextKey = g.kind === 'PRAYER' ? 'g_prayer' : room.topicsOn ? 'g_meditation_prayer' : 'g_meditation';
  const given = Object.entries(obj(room.reactions) ?? {}).filter(([k, n]) => EMOJI[k] && num(n) > 0);
  return {
    kicker: t(kicker),
    title: str(g.scriptureRef) || str(g.title),
    when: `${day.charAt(0).toUpperCase()}${day.slice(1)} · ${clock(starts)} – ${clock(ends)}`,
    live: !closed && !before && !cancelled ? t('g_live', { count: String(Math.max(num(room.listening), num(present.count))) }) : '',
    status: cancelled ? t('g_cancelled') : before ? t('g_starts', { time: clock(starts) }) : closed ? t('g_ended') : '',
    scripture: str(g.scripture),
    present: num(present.count) ? plural('g_present_one', 'g_present_other', num(present.count)) : t('g_nobody'),
    faces: (Array.isArray(present.faces) ? present.faces : []).filter((f: any) => typeof f?.personId === 'string').slice(0, 5).map((f: any) => ({ personId: f.personId, name: str(f.name), photoUrl: str(f.photoUrl) || null })),
    reactions: given.map(([k, n]) => `${EMOJI[k]} ${n}`).join(' '),
    button: cancelled ? '' : t(closed ? 'g_listen' : 'g_enter'),
    reward: num(obj(g.mine)?.tokens) ? `👑 ${t('g_reward', { n: tokens(num(obj(g.mine)?.tokens)) })}` : '',
    on: !cancelled && now < ends + 2 * 3600_000,
  };
}
