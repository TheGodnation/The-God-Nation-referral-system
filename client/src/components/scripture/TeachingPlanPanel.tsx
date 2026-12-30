import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';
import { PersonSearch } from '../../pages/MemberScriptureProgramPage';

// The teaching plan the National Coordinator makes alone (the founder, 30 December 2026; server: lib/teachingPlan.ts): the saved list
// of teachers, a book of guides, the days and times; the dates are looked at, then sent. New teachers are given the empty places.

export interface PlanState {
  group: { id: string; name: string };
  roster: { id: string; personId: string | null; name: string; candidates: { id: string; name: string }[] }[];
  books: { id: string; title: string; titleFr: string | null; teachings: number; next: number }[];
  running: { programId: string; coming: number; waiting: string[] } | null;
}
interface Look {
  teachers: number; teachings: number; endDate: string; bookEnds: boolean; emptyPerRound: number; notFound: string[];
  turns: { personId: string; name: string; startsAt: string; number: number; title: string; scripture: string }[];
}

const BASE = '/api/member/scripture-program';
const ZONE = 'Africa/Douala';
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const minuteOf = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));
const today = () => new Date(Date.now() + 3600_000).toISOString().slice(0, 10);
/** The first Tuesday from 5 January 2027 on, the start agreed for the first plan; later, tomorrow. */
const firstDay = () => (today() < '2027-01-05' ? '2027-01-05' : new Date(Date.now() + 3600_000 + 86_400_000).toISOString().slice(0, 10));

export function TeachingPlanPanel({ state, onState, onSent }: { state: PlanState; onState: (s: PlanState) => void; onSent: () => void }) {
  const { t, i18n } = useTranslation();
  const fr = i18n.language.startsWith('fr');
  const locale = fr ? 'fr-FR' : 'en-GB';
  const k = (key: string, values?: Record<string, unknown>) => t(`scriptureProgram.plan_${key}`, values ?? {});
  const [bookId, setBookId] = useState(state.books[0]?.id ?? '');
  const book = state.books.find((b) => b.id === bookId) ?? state.books[0];
  const [first, setFirst] = useState<number | null>(null);
  const [perDay, setPerDay] = useState([0, 2, 2, 2, 2, 0, 2]);
  const [times, setTimes] = useState(['16:00', '20:00']);
  const [everyDays, setEveryDays] = useState(10);
  const [startDate, setStartDate] = useState(firstDay);
  const [months, setMonths] = useState(2);
  const [look, setLook] = useState<Look | null>(null);
  const [adding, setAdding] = useState(false);
  const [newBook, setNewBook] = useState({ open: false, title: '', text: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const weekdays = useMemo(() => Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2027, 0, 4 + i))).replace('.', '')), [locale]);
  const day = (iso: string) => new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', timeZone: ZONE }).format(new Date(iso));
  const time = (iso: string) => new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone: ZONE }).format(new Date(iso));

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setDone('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError && e.message ? e.message : t('live.network'));
    } finally {
      setBusy(false);
    }
  };
  const list = state.roster.map((r) => ({ personId: r.personId, name: r.name }));
  const save = (teachers: { personId: string | null; name: string }[]) =>
    run(async () => {
      onState(await api.put<PlanState>(`${BASE}/plan/roster`, { teachers }));
      setLook(null);
    });
  const move = (i: number, by: number) => {
    const next = [...list];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    void save(next);
  };
  const body = () => ({ bookId: book.id, firstNumber: first ?? book.next, startDate, months, everyDays, perDay, times: [...new Set(times.filter(Boolean).map(minuteOf))].sort((a, b) => a - b) });
  const byDay = useMemo(() => {
    const out: [string, Look['turns']][] = [];
    for (const x of look?.turns ?? []) {
      const d = day(x.startsAt);
      if (out[out.length - 1]?.[0] === d) out[out.length - 1][1].push(x);
      else out.push([d, [x]]);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [look, locale]);
  const field = 'mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-[15px]';
  const gold = 'w-full rounded-2xl bg-gold-400 py-3.5 text-[17px] font-black text-brand-900 disabled:opacity-40';

  if (!book) return null;
  return (
    <div className="space-y-4" data-testid="teaching-plan">
      {done && <p role="status" className="rounded-xl bg-emerald-50 px-3 py-2.5 font-semibold text-emerald-800">✓ {done}</p>}
      {error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2.5 text-red-800">{error}</p>}

      <div className="card space-y-2">
        <h2 className="text-base font-bold text-slate-800">{k('teachers')}</h2>
        <p className="text-xs text-slate-500">{k('teachers_help')}</p>
        <ol className="divide-y divide-slate-100" data-testid="plan-roster">
          {state.roster.map((r, i) => (
            <li key={r.id} className="py-1.5">
              <div className="flex items-center gap-2">
                <span className="w-6 shrink-0 text-right text-sm font-bold text-slate-400">{i + 1}</span>
                <span className={`min-w-0 flex-1 text-[15px] font-semibold ${r.personId ? 'text-slate-900' : 'text-amber-700'}`}>{r.name}</span>
                <button type="button" disabled={busy || i === 0} onClick={() => move(i, -1)} aria-label={`${k('move_up')}: ${r.name}`} className="rounded-lg bg-slate-100 px-2.5 py-1.5 text-slate-600 disabled:opacity-30">↑</button>
                <button type="button" disabled={busy || i === state.roster.length - 1} onClick={() => move(i, 1)} aria-label={`${k('move_down')}: ${r.name}`} className="rounded-lg bg-slate-100 px-2.5 py-1.5 text-slate-600 disabled:opacity-30">↓</button>
                <button type="button" disabled={busy} onClick={() => window.confirm(`${k('take_off')}: ${r.name}?`) && void save(list.filter((_, x) => x !== i))} aria-label={`${k('take_off')}: ${r.name}`} className="rounded-lg px-2 py-1.5 text-red-600">✕</button>
              </div>
              {!r.personId && (
                <div className="ml-8 mt-1 rounded-xl border-2 border-amber-400 bg-amber-50 p-2">
                  <p className="text-sm font-bold">{k('who')}</p>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {r.candidates.map((c) => <button key={c.id} type="button" className="rounded-full bg-white px-3 py-1.5 text-sm font-semibold text-brand-800 ring-1 ring-brand-200" onClick={() => void save(list.map((x, j) => (j === i ? { personId: c.id, name: c.name } : x)))}>{c.name}</button>)}
                  </div>
                  <PersonSearch communityId={state.group.id} onPick={(p) => void save(list.map((x, j) => (j === i ? { personId: p.id, name: p.name } : x)))} />
                </div>
              )}
            </li>
          ))}
        </ol>
        {adding ? (
          <PersonSearch communityId={state.group.id} onPick={(p) => { setAdding(false); void save([...list, { personId: p.id, name: p.name }]); }} />
        ) : (
          <button type="button" className="btn-secondary w-full" onClick={() => setAdding(true)} data-testid="plan-add-teacher">+ {k('add_teacher')}</button>
        )}
      </div>

      {state.running ? (
        <div className="card space-y-2" data-testid="plan-running">
          <p className="font-bold text-brand-900">{k('running', { count: state.running.coming })}</p>
          {state.running.waiting.length > 0 && <p className="text-sm text-amber-800">{k('waiting', { names: state.running.waiting.join(', ') })}</p>}
          <button type="button" disabled={busy} className={gold} data-testid="plan-sync" onClick={() => void run(async () => {
            const r = await api.post<PlanState & { added: string[]; removed: number; waiting: string[] }>(`${BASE}/plan/sync`, {});
            onState(r);
            onSent();
            setDone([k('synced', { added: r.added.join(', ') || k('nobody'), removed: r.removed }), r.waiting.length ? k('no_place', { names: r.waiting.join(', ') }) : ''].filter(Boolean).join(' '));
          })}>{k('give_dates')}</button>
        </div>
      ) : look ? (
        <div className="space-y-3" data-testid="plan-look">
          <div className="card">
            <p className="text-lg font-black text-brand-900">{k('look', { teachers: look.teachers, teachings: look.teachings, date: day(`${look.endDate}T12:00:00Z`) })}</p>
            {look.emptyPerRound > 0 && <p className="text-sm text-slate-600">{k('empty', { count: look.emptyPerRound })}</p>}
            {look.bookEnds && <p className="text-sm text-amber-800">⚠️ {k('book_ends')}</p>}
          </div>
          {byDay.map(([d, items]) => (
            <div key={d} className="card !p-3">
              <p className="font-bold text-brand-900 first-letter:uppercase">{d}</p>
              {items.map((x) => (
                <p key={x.startsAt} className="border-t border-slate-100 py-1 text-[15px] first-of-type:border-0">
                  <span className="font-semibold">{time(x.startsAt)} · {x.name}</span>
                  <span className="block text-sm text-slate-600">{x.number}. {x.scripture}, {x.title}</span>
                </p>
              ))}
            </div>
          ))}
          <div className="sticky bottom-0 space-y-2 bg-gradient-to-t from-white via-white to-transparent pb-4 pt-3">
            <button type="button" className="btn-secondary w-full" disabled={busy} onClick={() => setLook(null)}>{t('scriptureProgram.change')}</button>
            <button type="button" disabled={busy || look.notFound.length > 0 || look.teachings === 0} className={gold} data-testid="plan-send" onClick={() => window.confirm(t('scriptureProgram.confirm', { count: look.teachers }) ?? '') && void run(async () => {
              const r = await api.post<PlanState & { people: number }>(`${BASE}/plan`, body());
              onState(r);
              setLook(null);
              onSent();
              setDone(t('scriptureProgram.sent', { count: r.people }));
              window.scrollTo?.(0, 0);
            })}>{look.notFound.length > 0 ? t('scriptureProgram.names_left', { count: look.notFound.length }) : t('scriptureProgram.send')}</button>
          </div>
        </div>
      ) : (
        <form className="card space-y-4" data-testid="plan-form" onSubmit={(e) => { e.preventDefault(); void run(async () => { setLook(await api.post<Look>(`${BASE}/plan/preview`, body())); }); }}>
          <fieldset className="space-y-2">
            <legend className="text-base font-bold text-slate-800">{k('book')}</legend>
            <select className={field} value={book.id} onChange={(e) => { setBookId(e.target.value); setFirst(null); }} data-testid="plan-book">
              {state.books.map((b) => <option key={b.id} value={b.id}>{(fr && b.titleFr) || b.title} ({b.teachings})</option>)}
            </select>
            <label className="block text-sm font-bold text-slate-700">{k('start_at')}
              <input type="number" min={1} max={book.teachings} className={field} value={first ?? book.next} onChange={(e) => setFirst(Number(e.target.value) || 1)} />
            </label>
            {newBook.open ? (
              <div className="space-y-2 rounded-xl bg-slate-50 p-2">
                <input className={field} value={newBook.title} maxLength={120} onChange={(e) => setNewBook({ ...newBook, title: e.target.value })} placeholder={k('book_name')} aria-label={k('book_name')} />
                <textarea className={field} rows={8} value={newBook.text} onChange={(e) => setNewBook({ ...newBook, text: e.target.value })} placeholder={k('book_text')} aria-label={k('book_text')} />
                <button type="button" className="btn-primary w-full" disabled={busy || !newBook.title.trim() || !newBook.text.trim()} onClick={() => void run(async () => {
                  const r = await api.post<PlanState & { id: string; teachings: number }>(`${BASE}/plan/books`, { title: newBook.title, text: newBook.text });
                  onState(r);
                  setBookId(r.id);
                  setFirst(null);
                  setNewBook({ open: false, title: '', text: '' });
                })}>{k('save_book')}</button>
              </div>
            ) : (
              <button type="button" className="text-sm font-semibold text-brand-700 underline" onClick={() => setNewBook({ ...newBook, open: true })} data-testid="plan-new-book">+ {k('new_book')}</button>
            )}
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="text-base font-bold text-slate-800">{k('when')}</legend>
            <div className="grid grid-cols-7 gap-1.5 text-center text-xs font-semibold text-slate-600">
              {weekdays.map((w, i) => (
                <span key={w}>{w}
                  <button type="button" aria-label={`${w}: ${perDay[i]}`} onClick={() => setPerDay((p) => p.map((n, x) => (x === i ? (n >= times.length ? 0 : n + 1) : n)))} className={`mt-1 block w-full rounded-xl py-2.5 text-lg font-black ${perDay[i] === 0 ? 'bg-slate-100 text-slate-400' : 'bg-brand-100 text-brand-800'}`}>{perDay[i]}</button>
                </span>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {times.map((v, i) => (
                <span key={i} className="flex items-center gap-1">
                  <input type="time" className="rounded-xl border border-slate-300 px-2 py-2" value={v} required onChange={(e) => setTimes((a) => a.map((x, y) => (y === i ? e.target.value : x)))} aria-label={t('scriptureProgram.time_n', { n: i + 1 }) ?? ''} />
                  {times.length > 1 && <button type="button" className="px-1 text-slate-400" aria-label={t('gathering.remove') ?? ''} onClick={() => { setTimes((a) => a.filter((_, y) => y !== i)); setPerDay((p) => p.map((n) => Math.min(n, times.length - 1))); }}>✕</button>}
                </span>
              ))}
              {times.length < 6 && <button type="button" className="btn-secondary" onClick={() => setTimes((a) => [...a, hhmm((minuteOf(a[a.length - 1] || '16:00') + 120) % 1440)])}>+</button>}
            </div>
            <label className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-700">{k('every')}
              <input type="number" min={0} max={60} className="w-20 rounded-xl border border-slate-300 px-2 py-2" value={everyDays} onChange={(e) => setEveryDays(Number(e.target.value) || 0)} />
              {k('every_days')}
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-sm font-bold text-slate-700">{t('scriptureProgram.from')}<input type="date" className={field} value={startDate} min={today()} required onChange={(e) => setStartDate(e.target.value)} /></label>
              <label className="block text-sm font-bold text-slate-700">{k('months')}
                <select className={field} value={months} onChange={(e) => setMonths(Number(e.target.value))}>
                  <option value={1}>{k('month_one')}</option><option value={2}>{k('month_two')}</option><option value={3}>{k('month_three')}</option>
                </select>
              </label>
            </div>
          </fieldset>
          <button type="submit" disabled={busy || state.roster.length === 0} className={gold} data-testid="plan-show">{busy ? t('common.loading') : k('show')}</button>
        </form>
      )}
    </div>
  );
}
