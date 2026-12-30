import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../lib/api';
import { formatDuration } from '../lib/chatMedia';
import { PageShell } from '../components/PageShell';
import { TeachingPlanPanel, type PlanState } from '../components/scripture/TeachingPlanPanel';

// The daily scripture teaching, for the National Coordinator (server: lib/scriptureTurns.ts; drawings: docs/scripture-teachers): the list is
// pasted, the system shares the days out equally, it is looked at, then sent to everybody. Below: every teaching to come, changed with a tap.

interface Group { id: string; name: string }
interface Preview {
  group: string; people: number; teachings: number; least: number; most: number; missingScripture: number; without: string[];
  toCheck: { index: number; name: string; candidates: Group[] }[];
  turns: { personId: string; name: string; date: string; startsAt: string; scripture: string }[];
}
interface Turn {
  id: string; programId: string; communityId: string; group: string; personId: string; name: string; startsAt: string; scripture: string; guidance: string | null;
  hasGuide?: boolean; status: 'PLANNED' | 'KEPT' | 'HELD' | 'POSTED' | 'MISSED'; voiceMs: number | null; preparing: boolean; remarks: number; answers: number;
  questions: { textEn: string; textFr: string; options: { textEn: string; textFr: string }[]; correctIndex: number }[];
}
const BASE = '/api/member/scripture-program';
const DRAFT = 'scripture-program:draft';
const ZONE = 'Africa/Douala';
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const minuteOf = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
/** Today or tomorrow in Cameroon (GMT+1). */
const dayFromNow = (n: number) => new Date(Date.now() + 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const savedDraft = () => { try { return localStorage.getItem(DRAFT) ?? ''; } catch { return ''; } };

export function MemberScriptureProgramPage() {
  const { t, i18n } = useTranslation();
  const fr = i18n.language.startsWith('fr');
  const locale = fr ? 'fr-FR' : 'en-GB';
  const [groups, setGroups] = useState<Group[]>([]);
  const [turns, setTurns] = useState<Turn[] | null>(null);
  const [denied, setDenied] = useState(false);
  const [making, setMaking] = useState(false);
  const [groupId, setGroupId] = useState('');
  const [text, setText] = useState(savedDraft);
  const [perDay, setPerDay] = useState([3, 2, 3, 2, 3, 2, 2]);
  const [times, setTimes] = useState(['06:00', '13:00', '19:00']);
  const [startDate, setStartDate] = useState(() => dayFromNow(1));
  const [days, setDays] = useState(30);
  const [choices, setChoices] = useState<Record<string, string | null>>({});
  const [look, setLook] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  // The teaching plan from a book of guides; shown first once a book is there. Pasting a list stays as the other way.
  const [plan, setPlan] = useState<PlanState | null>(null);
  const [tab, setTab] = useState<'plan' | 'list' | null>(null);
  useEffect(() => {
    api.get<PlanState>(`${BASE}/plan`).then((r) => r?.books && setPlan(r)).catch(() => {});
  }, []);
  const fromBook = (tab ?? (plan && plan.books.length > 0 ? 'plan' : 'list')) === 'plan' && Boolean(plan);

  const load = useCallback(() => {
    api.get<{ groups: Group[]; turns: Turn[] }>(BASE).then((r) => {
      setGroups(r.groups);
      setGroupId((g) => g || (r.groups[0]?.id ?? ''));
      setTurns(r.turns);
      if (r.turns.every((x) => x.status === 'POSTED' || x.status === 'MISSED')) setMaking(true);
    }).catch((e) => (e instanceof ApiError && e.status === 403 ? setDenied(true) : setError(t('live.network'))));
  }, [t]);
  useEffect(load, [load]);
  useEffect(() => { try { localStorage.setItem(DRAFT, text); } catch { /* not kept: nothing else changes */ } }, [text]);

  const day = (iso: string) => new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', timeZone: ZONE }).format(new Date(iso));
  const time = (iso: string) => new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone: ZONE }).format(new Date(iso));
  const weekdays = useMemo(() => Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2027, 0, 4 + i))).replace('.', '')), [locale]);
  const byDay = <T extends { startsAt: string }>(items: T[]) => {
    const out: [string, T[]][] = [];
    for (const x of items) {
      const d = day(x.startsAt);
      if (out[out.length - 1]?.[0] === d) out[out.length - 1][1].push(x);
      else out.push([d, [x]]);
    }
    return out;
  };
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
  const body = (c = choices) => ({ communityId: groupId, text, choices: c, settings: { startDate, days, perDay, times: [...new Set(times.filter(Boolean).map(minuteOf))].sort((a, b) => a - b) } });
  const preview = (c = choices) => run(async () => { const first = !look; setLook(await api.post<Preview>(`${BASE}/preview`, body(c))); if (first) window.scrollTo?.(0, 0); });
  const choose = (index: number, personId: string | null) => {
    const c = { ...choices, [index]: personId };
    setChoices(c);
    void preview(c);
  };
  const send = () => run(async () => {
    const r = await api.post<{ people: number; turns: Turn[] }>(BASE, body());
    setTurns(r.turns);
    setLook(null);
    setMaking(false);
    setText('');
    setChoices({});
    setDone(t('scriptureProgram.sent', { count: r.people }));
    window.scrollTo?.(0, 0);
  });

  const coming = (turns ?? []).filter((x) => x.status !== 'POSTED' && x.status !== 'MISSED');
  const past = (turns ?? []).filter((x) => x.status === 'POSTED' || x.status === 'MISSED').reverse();
  const programs = [...new Set(coming.map((x) => x.programId))];
  const field = 'mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-[15px]';

  if (denied) return <PageShell minimal><p className="p-8 text-center">{t('scriptureProgram.only_coordinator')}</p></PageShell>;
  return (
    <PageShell minimal>
      <section className="mx-auto max-w-xl space-y-4 px-4 py-6">
        <div className="flex items-center gap-2">
          <Link to="/member/me" aria-label={t('events.back') ?? ''} className="text-2xl text-brand-700 no-underline">‹</Link>
          <h1 className="flex-1 text-2xl font-bold text-brand-900">📖 {t('scriptureProgram.title')}</h1>
          {!fromBook && !making && turns && <button type="button" className="btn-primary" onClick={() => { setMaking(true); setDone(''); }} data-testid="program-new">{t('scriptureProgram.new')}</button>}
        </div>
        {done && <p role="status" className="rounded-xl bg-emerald-50 px-3 py-2.5 font-semibold text-emerald-800">✓ {done}</p>}
        {error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2.5 text-red-800">{error}</p>}
        {!turns && !error && <p className="text-slate-500">{t('common.loading')}</p>}

        {plan && plan.books.length > 0 && !look && (
          <div className="grid grid-cols-2 gap-2" role="tablist">
            {(['plan', 'list'] as const).map((k) => (
              <button key={k} type="button" role="tab" aria-selected={fromBook === (k === 'plan')} onClick={() => setTab(k)} className={`rounded-xl py-2.5 text-sm font-bold ${fromBook === (k === 'plan') ? 'bg-brand-900 text-white' : 'bg-slate-100 text-slate-600'}`} data-testid={`tab-${k}`}>
                {t(`scriptureProgram.plan_tab_${k}`)}
              </button>
            ))}
          </div>
        )}
        {fromBook && plan && <TeachingPlanPanel state={plan} onState={setPlan} onSent={load} />}

        {!fromBook && making && !look && turns && (
          <form className="card space-y-4" onSubmit={(e) => { e.preventDefault(); void preview(); }} data-testid="program-form">
            {groups.length > 1 && (
              <label className="block text-sm font-bold text-slate-700">{t('scriptureProgram.group')}
                <select className={field} value={groupId} onChange={(e) => setGroupId(e.target.value)}>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
              </label>
            )}
            {groups.length === 1 && <p className="text-sm text-slate-600">{t('scriptureProgram.in_group', { group: groups[0].name })}</p>}
            {groups.length === 0 && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{t('scriptureProgram.no_group')}</p>}
            <label className="block text-sm font-bold text-slate-700">1. {t('scriptureProgram.paste')}
              <textarea className={`${field} font-normal`} rows={9} value={text} onChange={(e) => setText(e.target.value)} placeholder={t('scriptureProgram.paste_ph') ?? ''} data-testid="program-text" />
              <span className="mt-1 block text-xs font-normal text-slate-500">{t('scriptureProgram.paste_help')}</span>
            </label>
            <fieldset>
              <legend className="text-sm font-bold text-slate-700">2. {t('scriptureProgram.how_many')}</legend>
              <div className="mt-1.5 grid grid-cols-7 gap-1.5 text-center text-xs font-semibold text-slate-600">
                {weekdays.map((w, i) => (
                  <span key={w}>{w}
                    <button type="button" aria-label={`${w}: ${perDay[i]}`} onClick={() => setPerDay((p) => p.map((n, k) => (k === i ? (n >= times.length ? 0 : n + 1) : n)))} className={`mt-1 block w-full rounded-xl py-2.5 text-lg font-black ${perDay[i] === 0 ? 'bg-slate-100 text-slate-400' : perDay[i] >= 3 ? 'bg-brand-900 text-gold-400' : 'bg-brand-100 text-brand-800'}`} data-testid={`per-day-${i + 1}`}>{perDay[i]}</button>
                  </span>
                ))}
              </div>
              <p className="mt-1 text-xs text-slate-500">{t('scriptureProgram.tap_number')}</p>
            </fieldset>
            <div>
              <p className="text-sm font-bold text-slate-700">3. {t('scriptureProgram.times')}</p>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {times.map((v, i) => (
                  <span key={i} className="flex items-center gap-1">
                    <input type="time" className="rounded-xl border border-slate-300 px-2 py-2" value={v} required onChange={(e) => setTimes((a) => a.map((x, k) => (k === i ? e.target.value : x)))} aria-label={t('scriptureProgram.time_n', { n: i + 1 }) ?? ''} />
                    {times.length > 1 && <button type="button" className="px-1 text-slate-400" aria-label={t('gathering.remove') ?? ''} onClick={() => { setTimes((a) => a.filter((_, k) => k !== i)); setPerDay((p) => p.map((n) => Math.min(n, times.length - 1))); }}>✕</button>}
                  </span>
                ))}
                {times.length < 6 && <button type="button" className="btn-secondary" onClick={() => setTimes((a) => [...a, hhmm((minuteOf(a[a.length - 1] || '06:00') + 120) % 1440)])}>+</button>}
              </div>
              <p className="mt-1 text-xs text-slate-500">{t('teachingRota.cameroon_time')}</p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-sm font-bold text-slate-700">{t('scriptureProgram.from')}<input type="date" className={field} value={startDate} min={dayFromNow(0)} required onChange={(e) => setStartDate(e.target.value)} /></label>
              <label className="block text-sm font-bold text-slate-700">{t('scriptureProgram.for')}
                <select className={field} value={days} onChange={(e) => setDays(Number(e.target.value))} data-testid="program-days">
                  <option value={7}>{t('scriptureProgram.week')}</option><option value={14}>{t('scriptureProgram.weeks2')}</option><option value={30}>{t('scriptureProgram.month')}</option><option value={0}>{t('scriptureProgram.until_all')}</option>
                </select>
              </label>
            </div>
            <button type="submit" disabled={busy || !text.trim() || !groupId} className="w-full rounded-2xl bg-gold-400 py-3.5 text-[17px] font-black text-brand-900 disabled:opacity-40" data-testid="program-divide">{busy ? t('common.loading') : t('scriptureProgram.divide')}</button>
            {(turns?.length ?? 0) > 0 && <button type="button" className="w-full text-sm font-semibold text-slate-500" onClick={() => setMaking(false)}>{t('events.cancel_form')}</button>}
          </form>
        )}

        {look && (
          <div className="space-y-3" data-testid="program-look">
            <div className="card">
              <p className="text-lg font-black text-brand-900">{t('scriptureProgram.look_count', { people: look.people, teachings: look.teachings })}</p>
              <p className="text-sm text-slate-600">{look.group} · {look.least === look.most ? t('scriptureProgram.each', { count: look.most }) : t('scriptureProgram.each_between', { least: look.least, most: look.most })}</p>
              {look.missingScripture > 0 && <p className="mt-1 text-sm text-amber-800">⚠️ {t('scriptureProgram.missing', { count: look.missingScripture })}</p>}
              {look.without.length > 0 && <p className="mt-1 text-sm text-amber-800">⚠️ {t('scriptureProgram.without', { count: look.without.length, names: look.without.slice(0, 5).join(', ') })}</p>}
            </div>
            {look.toCheck.map((c) => <NameToCheck key={c.index} item={c} communityId={groupId} onChoose={(id) => choose(c.index, id)} />)}
            <div className="space-y-2">
              {byDay(look.turns).map(([d, items]) => (
                <div key={d} className="card !p-3">
                  <p className="font-bold text-brand-900 first-letter:uppercase">{d}</p>
                  {items.map((x) => <p key={x.startsAt + x.personId} className="flex justify-between gap-3 py-0.5 text-[15px]"><span>{time(x.startsAt)} · {x.name}</span><b className={x.scripture ? '' : 'font-normal text-amber-700'}>{x.scripture || t('scriptureProgram.to_choose')}</b></p>)}
                </div>
              ))}
            </div>
            <div className="sticky bottom-0 space-y-2 bg-gradient-to-t from-white via-white to-transparent pb-4 pt-3">
              <button type="button" className="btn-secondary w-full" disabled={busy} onClick={() => setLook(null)} data-testid="program-back">{t('scriptureProgram.change')}</button>
              <button type="button" disabled={busy || look.toCheck.length > 0 || look.teachings === 0} onClick={() => window.confirm(t('scriptureProgram.confirm', { count: look.people }) ?? '') && void send()} className="w-full rounded-2xl bg-gold-400 py-3.5 text-[17px] font-black text-brand-900 disabled:opacity-40" data-testid="program-send">
                {look.toCheck.length > 0 ? t('scriptureProgram.names_left', { count: look.toCheck.length }) : t('scriptureProgram.send')}
              </button>
            </div>
          </div>
        )}

        {!look && coming.length > 0 && (
          <div className="space-y-2" data-testid="program-coming">
            <h2 className="text-lg font-bold text-brand-900">{t('scriptureProgram.coming', { count: coming.length })}</h2>
            <p className="text-sm text-slate-600">{t('scriptureProgram.tap_to_change')}</p>
            {byDay(coming).map(([d, items]) => (
              <div key={d} className="card !p-3">
                <p className="font-bold text-brand-900 first-letter:uppercase">{d}</p>
                {items.map((x) => <TurnRow key={x.id} turn={x} time={time(x.startsAt)} open={open === x.id} onOpen={() => setOpen(open === x.id ? null : x.id)} onTurns={(l) => { setTurns(l); setOpen(null); }} fr={fr} />)}
              </div>
            ))}
            {programs.map((id) => <button key={id} type="button" className="w-full text-sm font-semibold text-red-700 underline" onClick={() => window.confirm(t('scriptureProgram.stop_confirm') ?? '') && void run(async () => setTurns((await api.delete<{ turns: Turn[] }>(`${BASE}/programs/${id}`)).turns))}>{t('scriptureProgram.stop')}{programs.length > 1 && ` (${coming.filter((x) => x.programId === id).length})`}</button>)}
          </div>
        )}
        {!look && past.length > 0 && (
          <div className="card !p-3" data-testid="program-past">
            <h2 className="font-bold text-brand-900">{t('scriptureProgram.past')}</h2>
            {past.map((x) => <TurnRow key={x.id} turn={x} time={`${day(x.startsAt)}, ${time(x.startsAt)}`} open={open === x.id} onOpen={() => setOpen(open === x.id ? null : x.id)} onTurns={setTurns} fr={fr} />)}
          </div>
        )}
      </section>
    </PageShell>
  );
}

export function PersonSearch({ communityId, onPick }: { communityId: string; onPick: (p: Group) => void }) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Group[]>([]);
  useEffect(() => {
    if (q.trim().length < 2) return setFound([]);
    let alive = true;
    const id = window.setTimeout(() => void api.get<{ items: Group[] }>(`${BASE}/members?communityId=${communityId}&search=${encodeURIComponent(q)}`).then((r) => alive && setFound(r.items)).catch(() => {}), 250);
    return () => { alive = false; window.clearTimeout(id); };
  }, [q, communityId]);
  return (
    <div>
      <input className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('scriptureProgram.search_member') ?? ''} aria-label={t('scriptureProgram.search_member') ?? ''} />
      {found.map((p) => <button key={p.id} type="button" className="block w-full border-b border-slate-100 px-2 py-2 text-left text-brand-800" onClick={() => onPick(p)}>{p.name}</button>)}
    </div>
  );
}

function NameToCheck({ item, communityId, onChoose }: { item: Preview['toCheck'][number]; communityId: string; onChoose: (personId: string | null) => void }) {
  const { t } = useTranslation();
  return (
    <div className="rounded-2xl border-2 border-amber-400 bg-amber-50 p-3" data-testid={`check-${item.index}`}>
      <p className="text-sm"><b>{t('scriptureProgram.check', { name: item.name })}</b> {t(item.candidates.length ? 'scriptureProgram.which' : 'scriptureProgram.not_found')}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {item.candidates.map((c) => <button key={c.id} type="button" className="rounded-full bg-white px-3 py-1.5 text-sm font-semibold text-brand-800 ring-1 ring-brand-200" onClick={() => onChoose(c.id)}>{c.name}</button>)}
        <button type="button" className="rounded-full px-3 py-1.5 text-sm font-semibold text-slate-600 underline" onClick={() => onChoose(null)} data-testid={`skip-${item.index}`}>{t('scriptureProgram.leave_out')}</button>
      </div>
      <PersonSearch communityId={communityId} onPick={(p) => onChoose(p.id)} />
    </div>
  );
}

const CHIP: Record<Turn['status'], string> = { PLANNED: 'bg-slate-100 text-slate-600', KEPT: 'bg-emerald-100 text-emerald-800', HELD: 'bg-amber-100 text-amber-800', POSTED: 'bg-brand-100 text-brand-800', MISSED: 'bg-red-100 text-red-800' };

function TurnRow({ turn, time, open, onOpen, onTurns, fr }: { turn: Turn; time: string; open: boolean; onOpen: () => void; onTurns: (turns: Turn[]) => void; fr: boolean }) {
  const { t } = useTranslation();
  const local = new Date(Date.parse(turn.startsAt) + 3600_000).toISOString();
  const [person, setPerson] = useState<Group | null>(null);
  const [searching, setSearching] = useState(false);
  const [date, setDate] = useState(local.slice(0, 10));
  const [clock, setClock] = useState(local.slice(11, 16));
  const [scripture, setScripture] = useState(turn.scripture);
  const [guidance, setGuidance] = useState(turn.guidance ?? '');
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const editable = turn.status !== 'POSTED' && turn.status !== 'MISSED';
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try { await fn(); } catch (e) { setError(e instanceof ApiError && e.message ? e.message : t('live.network')); } finally { setBusy(false); }
  };
  const patch = (change: Record<string, unknown>) => run(async () => onTurns((await api.patch<{ turns: Turn[] }>(`${BASE}/turns/${turn.id}`, change)).turns));
  const startsAt = new Date(Date.parse(`${date}T${clock}:00Z`) - 3600_000);
  const save = () => patch({ ...(person ? { personId: person.id } : {}), ...(startsAt.getTime() !== Date.parse(turn.startsAt) ? { startsAt: startsAt.toISOString() } : {}), scripture, guidance: guidance || null });
  const field = 'mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-[15px]';
  return (
    <div className="border-t border-slate-100 first-of-type:border-0" data-testid={`turn-${turn.id}`}>
      <button type="button" onClick={onOpen} aria-expanded={open} className="flex w-full items-center justify-between gap-2 py-2 text-left text-[15px]">
        <span className="min-w-0"><span className="block font-semibold text-slate-900">{time} · {turn.name}</span><span className={turn.scripture ? 'text-slate-600' : 'text-amber-700'}>{turn.scripture || t('scriptureProgram.to_choose')}</span></span>
        <span className={`shrink-0 rounded-full px-2 py-1 text-xs font-bold ${CHIP[turn.status]}`}>{t(`scriptureProgram.status.${turn.status}`)}</span>
      </button>
      {open && (
        <div className="space-y-2.5 pb-3">
          {turn.status === 'POSTED' && <p className="text-sm text-slate-600">{t('scriptureProgram.result', { remarks: turn.remarks, answers: turn.answers })}</p>}
          {(turn.status === 'KEPT' || turn.status === 'HELD') && (
            <div className="rounded-xl bg-emerald-50 p-2.5 text-sm">
              <p className="font-semibold">🎙 {formatDuration(turn.voiceMs ?? 0)}</p>
              {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
              {url ? <audio controls autoPlay src={url} className="mt-1 w-full" /> : <button type="button" className="font-bold text-brand-800 underline" onClick={() => void run(async () => setUrl((await api.get<{ url: string }>(`/api/scripture-turns/${turn.id}/voice-url`)).url))}>▶ {t('gathering.listen')}</button>}
              <button type="button" disabled={busy} className={`mt-2 block w-full rounded-xl py-2 font-bold ${turn.status === 'HELD' ? 'bg-emerald-600 text-white' : 'bg-white text-red-700 ring-1 ring-red-200'}`} onClick={() => void patch({ held: turn.status !== 'HELD' })} data-testid="turn-hold">{t(turn.status === 'HELD' ? 'scriptureProgram.let_go' : 'scriptureProgram.hold')}</button>
            </div>
          )}
          {turn.hasGuide && <Link to={`/member/scripture-guide/${turn.id}`} className="inline-block text-sm font-semibold text-brand-700 underline">📖 {t('scriptureProgram.plan_guide')}</Link>}
          {turn.preparing && <p className="text-sm text-slate-500">{t('scripture.preparing')}</p>}
          {turn.questions.length > 0 && (
            <details className="text-sm"><summary className="font-semibold text-brand-800">{t('scriptureProgram.see_questions')}</summary>
              <ol className="mt-1 list-decimal space-y-1 pl-5">{turn.questions.map((q, i) => <li key={i}>{fr ? q.textFr : q.textEn}<br /><b className="text-emerald-700">✓ {fr ? q.options[q.correctIndex]?.textFr : q.options[q.correctIndex]?.textEn}</b></li>)}</ol>
            </details>
          )}
          {editable && (
            <>
              <div>
                <span className="text-sm font-bold text-slate-700">{t('scriptureProgram.person')}: </span>{person?.name ?? turn.name}{' '}
                <button type="button" className="text-sm font-semibold text-brand-700 underline" onClick={() => setSearching((v) => !v)}>{t('scriptureProgram.other_person')}</button>
                {searching && <PersonSearch communityId={turn.communityId} onPick={(p) => { setPerson(p); setSearching(false); }} />}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input type="date" className={field} value={date} onChange={(e) => setDate(e.target.value)} aria-label={t('scriptureProgram.from') ?? ''} />
                <input type="time" className={field} value={clock} onChange={(e) => setClock(e.target.value)} aria-label={t('scriptureProgram.times') ?? ''} />
              </div>
              <input className={field} value={scripture} maxLength={200} onChange={(e) => setScripture(e.target.value)} placeholder={t('scriptureProgram.scripture') ?? ''} aria-label={t('scriptureProgram.scripture') ?? ''} data-testid="turn-scripture" />
              <textarea className={field} rows={2} value={guidance} maxLength={1000} onChange={(e) => setGuidance(e.target.value)} placeholder={t('scriptureProgram.guidance') ?? ''} aria-label={t('scriptureProgram.guidance') ?? ''} />
              <div className="flex gap-2">
                <button type="button" disabled={busy} className="btn-primary flex-1" onClick={() => void save()} data-testid="turn-save">{t('events.save')}</button>
                <button type="button" disabled={busy} className="rounded-xl px-3 text-sm font-semibold text-red-700 underline" onClick={() => window.confirm(t('scriptureProgram.remove_confirm') ?? '') && void run(async () => onTurns((await api.delete<{ turns: Turn[] }>(`${BASE}/turns/${turn.id}`)).turns))}>{t('scriptureProgram.remove')}</button>
              </div>
            </>
          )}
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        </div>
      )}
    </div>
  );
}
