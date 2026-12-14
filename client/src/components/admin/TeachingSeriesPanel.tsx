import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';
import { cameroonLabel, fromLocalInput, toLocalInput } from '../../lib/scheduleTime';
import { PartEditor, flagOf, type Lang } from './TeachingPartEditor';

// "Teaching in parts" (profile → Scheduled teachings): record the parts ahead, English then its French interpretation, choose
// whether they go out by themselves (one part every few minutes) or when you tap "Send next part", and to which groups. What the
// members see says nothing about "recorded" or "scheduled": the parts just appear one after another.

const BASE = '/api/member/teaching-series';

interface Part {
  id: string;
  partNumber: number;
  languages: Lang[];
  ready: boolean;
  complete: boolean;
  waitForBoth: boolean;
  released: boolean;
  clips: { language: Lang; audioUrl: string | null }[];
}
interface Series {
  id: string;
  title: string;
  mode: 'AUTOMATIC' | 'MANUAL';
  startsAt: string | null;
  gapMinutes: number;
  allGroups: boolean;
  communityIds: string[];
  homeCommunityId: string;
  homeCommunityName: string;
  status: 'DRAFT' | 'SCHEDULED' | 'RUNNING' | 'DONE';
  releasedCount: number;
  parts: Part[];
  hasNext: boolean;
  canChange: boolean;
}
interface Group {
  id: string;
  name: string;
}

const problem = (e: unknown, fallback: string) => (e instanceof ApiError && e.message ? e.message : fallback);

function StatusChip({ s }: { s: Series['status'] }) {
  const { t } = useTranslation();
  const cls = s === 'RUNNING' ? 'bg-rose-100 text-rose-800' : s === 'SCHEDULED' ? 'bg-sky-100 text-sky-800' : s === 'DONE' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-700';
  return <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${cls}`}>{t(`teachingSeries.status_${s}`)}</span>;
}

function SeriesEditor({ initial, onChanged, onClose }: { initial: Series; onChanged: (s: Series | null) => void; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const [s, setS] = useState(initial);
  const [groups, setGroups] = useState<Group[]>([]);
  const [openPart, setOpenPart] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const update = (next: Series | null) => {
    if (next) setS(next);
    onChanged(next);
  };
  useEffect(() => {
    api.get<{ items: Group[] }>(`${BASE}/groups`).then((r) => setGroups(Array.isArray(r?.items) ? r.items : [])).catch(() => {});
  }, []);
  // While it is going out, look again every little while (a part may have gone out by itself).
  useEffect(() => {
    if (s.status !== 'SCHEDULED' && s.status !== 'RUNNING') return;
    const id = window.setInterval(() => api.get<Series>(`${BASE}/${s.id}`).then(update).catch(() => {}), 15000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.id, s.status]);

  async function run(fn: () => Promise<Series | null>) {
    setBusy(true);
    setError(null);
    try {
      update(await fn());
    } catch (e) {
      setError(problem(e, t('teachingSeries.failed')));
    } finally {
      setBusy(false);
    }
  }
  async function newPart() {
    setBusy(true);
    setError(null);
    try {
      const next = await api.post<Series>(`${BASE}/${s.id}/parts`, { clips: [] });
      update(next);
      setOpenPart(next.parts[next.parts.length - 1]?.id ?? null);
    } catch (e) {
      setError(problem(e, t('teachingSeries.failed')));
    } finally {
      setBusy(false);
    }
  }
  const patch = (body: Record<string, unknown>) => run(() => api.patch<Series>(`${BASE}/${s.id}`, body));
  const draft = s.status === 'DRAFT';
  const live = s.status === 'SCHEDULED' || s.status === 'RUNNING';
  const toggleGroup = (id: string) => {
    const has = s.communityIds.includes(id);
    void patch({ communityIds: has ? s.communityIds.filter((x) => x !== id) : [...s.communityIds, id] });
  };
  const startsLocal = s.startsAt ? toLocalInput(s.startsAt) : '';
  if (openPart && s.parts.some((p) => p.id === openPart)) return <PartEditor series={s} partId={openPart} onChange={update} onBack={() => setOpenPart(null)} />;
  return (
    <div className="space-y-3" data-testid="series-editor">
      <div className="flex items-center gap-2">
        <button type="button" onClick={onClose} className="rounded-full bg-slate-100 px-3 py-1 text-sm font-semibold text-slate-700">← {t('teachingSeries.back')}</button>
        <StatusChip s={s.status} />
      </div>
      <h3 className="font-serif text-xl font-bold text-brand-900">{s.title || t('teachingSeries.untitled')}</h3>

      <section className="space-y-2" data-testid="series-parts">
        <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-500">{t('teachingSeries.parts')}</h4>
        {s.parts.length === 0 && <p className="text-sm text-slate-500">{t('teachingSeries.no_parts')}</p>}
        {s.parts.map((p) => {
          const missing: Lang | null = p.complete || p.languages.length === 0 ? null : p.languages[0] === 'en' ? 'fr' : 'en';
          const lang = (l: Lang) => t(`teachingSeries.name_${l}`);
          return (
            <div key={p.id} className="card" data-testid={`series-part-${p.partNumber}`}>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setOpenPart(p.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left" data-testid={`series-open-${p.partNumber}`}>
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-900 text-sm font-black text-gold-400">{p.partNumber}</span>
                  <span className="text-xl tracking-wider" aria-label={p.languages.map(lang).join(' + ')}>
                    {(['en', 'fr'] as const).map((l) => <span key={l} className={p.languages.includes(l) ? '' : 'opacity-30'}>{flagOf(l)} </span>)}
                  </span>
                  <span className={`ml-auto rounded-full px-2.5 py-1 text-xs font-extrabold ${p.released ? 'bg-slate-100 text-slate-700' : p.ready ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'}`}>
                    {p.released ? t('teachingSeries.sent') : p.ready ? t('teachingSeries.ready') : t('teachingSeries.empty')}
                  </span>
                </button>
                {!p.released && (
                  <button type="button" disabled={busy} className="px-1 text-lg text-red-700" aria-label={t('teachingSeries.remove_part') ?? ''} onClick={() => window.confirm(t('teachingSeries.remove_part_confirm') ?? '') && void run(() => api.delete<Series>(`${BASE}/${s.id}/parts/${p.id}`))}>
                    🗑️
                  </button>
                )}
              </div>
              <p className="mt-1.5 text-sm text-slate-600">
                {p.released ? t('teachingSeries.sent_help') : p.complete ? t('teachingSeries.recorded_both') : p.ready ? t('teachingSeries.recorded_one', { lang: lang(p.languages[0]), other: lang(missing!) }) : t('teachingSeries.empty_help')}
              </p>
              {!p.released && missing && p.ready && (
                <button type="button" onClick={() => setOpenPart(p.id)} className="mt-2 block w-full rounded-xl border-2 border-brand-200 bg-white py-2.5 text-[15px] font-extrabold text-brand-700" data-testid={`series-add-${p.partNumber}`}>
                  ＋ {t('teachingSeries.add_lang', { lang: lang(missing) })}
                </button>
              )}
            </div>
          );
        })}
        {s.canChange && (
          <button type="button" disabled={busy} onClick={() => void newPart()} className="block w-full rounded-2xl bg-blue-700 py-4 text-lg font-extrabold text-white disabled:opacity-50" data-testid="series-new-part">
            ＋ {t('teachingSeries.new_part_btn')}
          </button>
        )}
      </section>

      <section className="card space-y-2" data-testid="series-how">
        <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-500">{t('teachingSeries.how')}</h4>
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-brand-50 p-1" role="group">
          {(['AUTOMATIC', 'MANUAL'] as const).map((m) => (
            <button key={m} type="button" disabled={busy || !s.canChange} aria-pressed={s.mode === m} onClick={() => void patch({ mode: m })} className={`rounded-lg px-2 py-2 text-sm font-bold ${s.mode === m ? 'bg-white text-brand-900 shadow' : 'text-slate-600'}`} data-testid={`series-mode-${m}`}>
              {t(m === 'AUTOMATIC' ? 'teachingSeries.automatic' : 'teachingSeries.manual')}
            </button>
          ))}
        </div>
        {s.mode === 'AUTOMATIC' ? (
          <>
            <label className="block text-xs font-semibold text-slate-700" htmlFor="series-start">{t('teachingSeries.starts_at')}</label>
            <input id="series-start" type="datetime-local" className="input" disabled={busy || !draft} value={startsLocal} onChange={(e) => void patch({ startsAt: fromLocalInput(e.target.value) })} data-testid="series-start" />
            {s.startsAt && <p className="text-xs text-slate-600">{t('bilingual.cameroon_time', { when: cameroonLabel(s.startsAt, i18n.language) })}</p>}
            <label className="block text-xs font-semibold text-slate-700" htmlFor="series-gap">{t('teachingSeries.gap')}</label>
            <select id="series-gap" className="input" disabled={busy || !s.canChange} value={s.gapMinutes} onChange={(e) => void patch({ gapMinutes: Number(e.target.value) })} data-testid="series-gap">
              {[2, 3, 5, 10, 15, 20, 30, 60].map((m) => <option key={m} value={m}>{t('teachingSeries.every_minutes', { count: m })}</option>)}
            </select>
          </>
        ) : (
          <p className="text-xs text-slate-600">{t('teachingSeries.manual_help')}</p>
        )}
      </section>

      <section className="card space-y-2" data-testid="series-where">
        <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-500">{t('teachingSeries.where')}</h4>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" disabled={busy || !s.canChange} aria-pressed={s.allGroups} onClick={() => void patch({ allGroups: true })} className={`rounded-full border-[1.5px] px-3 py-1.5 text-sm font-bold ${s.allGroups ? 'border-brand-700 bg-brand-700 text-white' : 'border-brand-200 bg-white text-brand-700'}`} data-testid="series-all-groups">
            {t('teachingSeries.all_groups')}
          </button>
          {groups.map((g) => {
            const on = !s.allGroups && s.communityIds.includes(g.id);
            return (
              <button key={g.id} type="button" disabled={busy || !s.canChange} aria-pressed={on} onClick={() => (s.allGroups ? void patch({ allGroups: false, communityIds: [g.id] }) : toggleGroup(g.id))} className={`rounded-full border-[1.5px] px-3 py-1.5 text-sm font-bold ${on ? 'border-brand-700 bg-brand-700 text-white' : 'border-brand-200 bg-white text-brand-700'}`}>
                {g.name}
              </button>
            );
          })}
        </div>
        <p className="text-xs text-slate-600">{s.allGroups ? t('teachingSeries.all_groups_help') : t('teachingSeries.chosen_help')}</p>
      </section>

      {error && <p role="alert" className="text-sm text-red-700" data-testid="series-error">{error}</p>}

      {draft && (
        <button type="button" disabled={busy || !s.parts.some((p) => p.ready)} onClick={() => void run(() => api.post<Series>(`${BASE}/${s.id}/schedule`, {}))} className="btn-primary w-full disabled:opacity-50" data-testid="series-schedule">
          {t('teachingSeries.schedule')}
        </button>
      )}
      {live && (
        <div className="space-y-2">
          <p className="text-sm text-slate-700" data-testid="series-progress">{t('teachingSeries.progress', { sent: s.releasedCount, total: s.parts.length })}</p>
          <button type="button" disabled={busy || !s.hasNext} onClick={() => void run(() => api.post<Series>(`${BASE}/${s.id}/send-next`, {}))} className="w-full rounded-2xl bg-emerald-600 px-4 py-3 text-base font-extrabold text-white shadow-md disabled:opacity-50" data-testid="series-send-next">
            ▶ {t('teachingSeries.send_next')}
          </button>
          <button type="button" disabled={busy} onClick={() => window.confirm(t('teachingSeries.finish_confirm') ?? '') && void run(() => api.post<Series>(`${BASE}/${s.id}/finish`, {}))} className="w-full rounded-2xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700" data-testid="series-finish">
            {t('teachingSeries.finish')}
          </button>
        </div>
      )}
      {s.releasedCount === 0 && (
        <button type="button" disabled={busy} onClick={() => window.confirm(t('teachingSeries.delete_confirm') ?? '') && void (async () => { setBusy(true); try { await api.delete(`${BASE}/${s.id}`); onChanged(null); onClose(); } catch (e) { setError(problem(e, t('teachingSeries.failed'))); setBusy(false); } })()} className="block w-full text-center text-sm font-semibold text-red-700 underline" data-testid="series-delete">
          {t('teachingSeries.delete')}
        </button>
      )}
    </div>
  );
}

/** The list of the author's teachings in parts, and a way to start a new one. */
export function TeachingSeriesPanel() {
  const { t } = useTranslation();
  const [items, setItems] = useState<Series[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => api.get<{ items: Series[] }>(BASE).then((r) => setItems(Array.isArray(r?.items) ? r.items.filter((i) => Array.isArray(i?.parts)) : [])).catch(() => setItems([])), []);
  useEffect(() => {
    void load();
  }, [load]);
  const opened = items?.find((i) => i.id === openId) ?? null;
  const changed = (next: Series | null) => {
    if (next) setItems((cur) => (cur ?? []).map((i) => (i.id === next.id ? next : i)));
    else void load();
  };
  async function create() {
    setError(null);
    try {
      const made = await api.post<Series>(BASE, { title: title.trim(), allGroups: true });
      setItems((cur) => [made, ...(cur ?? [])]);
      setTitle('');
      setAdding(false);
      setOpenId(made.id);
    } catch (e) {
      setError(problem(e, t('teachingSeries.failed')));
    }
  }
  if (opened) return <SeriesEditor key={opened.id} initial={opened} onChanged={changed} onClose={() => setOpenId(null)} />;
  return (
    <section className="space-y-2" data-testid="series-panel">
      <h2 className="text-lg font-bold text-brand-900">{t('teachingSeries.title')}</h2>
      <p className="text-sm text-slate-600">{t('teachingSeries.intro')}</p>
      {(items ?? []).map((i) => (
        <button key={i.id} type="button" onClick={() => setOpenId(i.id)} className="card flex w-full items-center gap-3 text-left" data-testid="series-row">
          <span className="min-w-0 flex-1">
            <b className="block truncate text-slate-900">{i.title || t('teachingSeries.untitled')}</b>
            <span className="text-xs text-slate-500">{t('teachingSeries.progress', { sent: i.releasedCount, total: i.parts.length })}</span>
          </span>
          <StatusChip s={i.status} />
        </button>
      ))}
      {adding ? (
        <div className="card space-y-2">
          <label className="block text-xs font-semibold text-slate-700" htmlFor="series-title">{t('teachingSeries.title_label')}</label>
          <input id="series-title" className="input" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder={t('teachingSeries.title_ph') ?? ''} data-testid="series-title" />
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <div className="flex gap-2">
            <button type="button" className="btn-primary flex-1" onClick={() => void create()} data-testid="series-create">{t('teachingSeries.create')}</button>
            <button type="button" className="btn-secondary" onClick={() => setAdding(false)}>{t('bilingual.cancel')}</button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setAdding(true)} className="w-full rounded-2xl border-[1.5px] border-dashed border-brand-300 bg-brand-50 py-3 text-center font-bold text-brand-700" data-testid="series-new">
          ＋ {t('teachingSeries.new')}
        </button>
      )}
    </section>
  );
}
