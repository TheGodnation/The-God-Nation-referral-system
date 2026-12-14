import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';
import { SERIES, type SeriesLite } from '../../lib/teachingParts';
import { cameroonLabel, fromLocalInput, toLocalInput } from '../../lib/scheduleTime';

// The list of the parts of a teaching in parts, opened from the group chat: each part with a Send button (the next one in order),
// where it goes (this group or all my groups), and Finish. Opened from the "📚" line above the message box.

const flag = (l: 'en' | 'fr') => (l === 'en' ? '🇬🇧' : '🇫🇷');
const problem = (e: unknown, fallback: string) => (e instanceof ApiError && e.message ? e.message : fallback);

export function TeachingPartsSheet({ communityId, items, startId, onChanged, onClose }: { communityId: string; items: SeriesLite[]; startId?: string | null; onChanged: (s: SeriesLite) => void; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const [when, setWhen] = useState('');
  const [gap, setGap] = useState(5);
  const [id, setId] = useState(startId && items.some((s) => s.id === startId) ? startId : items[0]?.id ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const s = items.find((x) => x.id === id) ?? null;
  async function run(fn: () => Promise<SeriesLite>) {
    setBusy(true);
    setError(null);
    try {
      onChanged(await fn());
    } catch (e) {
      setError(problem(e, t('teachingParts.failed')));
    } finally {
      setBusy(false);
    }
  }
  const unstarted = Boolean(s && (s.status === 'DRAFT' || (s.status === 'SCHEDULED' && !s.startsAt)));
  const dest = s ? (s.allGroups ? 'all' : s.communityIds.length === 1 && s.communityIds[0] === communityId ? 'here' : 'custom') : 'here';
  const nextNumber = s ? s.releasedCount + 1 : 0;
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/40" role="dialog" aria-modal="true" aria-label={t('teachingParts.title') ?? ''} data-testid="parts-sheet">
      <div className="max-h-[88vh] w-full overflow-y-auto rounded-t-3xl bg-white p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-lg font-black text-brand-900">📚 {t('teachingParts.title')}</h2>
          <button type="button" onClick={onClose} className="rounded-full bg-slate-100 px-3 py-1 text-sm font-bold text-slate-700" data-testid="parts-close">{t('common.close')}</button>
        </div>
        {items.length > 1 && (
          <div className="mb-3 flex flex-wrap gap-1.5">
            {items.map((x) => (
              <button key={x.id} type="button" aria-pressed={x.id === id} onClick={() => setId(x.id)} className={`rounded-full border-[1.5px] px-3 py-1.5 text-sm font-bold ${x.id === id ? 'border-brand-700 bg-brand-700 text-white' : 'border-brand-200 bg-white text-brand-700'}`}>
                {x.title || t('teachingParts.no_topic')}
              </button>
            ))}
          </div>
        )}
        {!s && <p className="text-sm text-slate-600">{t('teachingParts.none')}</p>}
        {s && (
          <>
            <p className="mb-2 text-base font-extrabold text-slate-900">{s.title || t('teachingParts.no_topic')} <span className="text-sm font-semibold text-slate-500">· {t('teachingParts.progress', { sent: s.releasedCount, total: s.parts.length })}</span></p>
            <div className="rounded-2xl border border-slate-200">
              {s.parts.map((p) => (
                <div key={p.id} className="flex items-center gap-3 border-b border-slate-100 px-3 py-2.5 last:border-b-0" data-testid={`parts-row-${p.partNumber}`}>
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-900 text-sm font-black text-gold-400">{p.partNumber}</span>
                  <span className="min-w-0 flex-1">
                    <b className="block text-[15px] text-slate-900">{t('teachingParts.part_n', { n: p.partNumber })}</b>
                    <span className="block text-sm text-slate-600">
                      {(['en', 'fr'] as const).map((l) => <span key={l} className={p.languages.includes(l) ? '' : 'opacity-30'}>{flag(l)} </span>)}
                      {!p.released && p.ready && !p.complete && ` ${t('teachingParts.one_language')}`}
                    </span>
                  </span>
                  {p.released ? (
                    <span className="rounded-full bg-slate-100 px-3 py-1.5 text-sm font-extrabold text-slate-700">{t('teachingParts.sent')}</span>
                  ) : !p.ready ? (
                    <span className="text-sm font-semibold text-slate-500">{t('teachingParts.empty')}</span>
                  ) : p.partNumber === nextNumber ? (
                    <button type="button" disabled={busy || (s.mode === 'AUTOMATIC' && s.status === 'DRAFT')} onClick={() => void run(() => api.post<SeriesLite>(`${SERIES}/${s.id}/send-next`, {}))} className="rounded-xl bg-emerald-600 px-4 py-2.5 text-[15px] font-extrabold text-white disabled:opacity-50" data-testid={`parts-send-${p.partNumber}`}>
                      {t('teachingParts.send')} ▶
                    </button>
                  ) : (
                    <span className="text-sm font-semibold text-slate-500">{t('teachingParts.after', { n: p.partNumber - 1 })}</span>
                  )}
                </div>
              ))}
              {s.parts.length === 0 && <p className="px-3 py-3 text-sm text-slate-600">{t('teachingParts.no_parts')}</p>}
            </div>
            {s.mode === 'AUTOMATIC' && s.status === 'DRAFT' && <p className="mt-2 text-sm text-amber-800">{t('teachingParts.auto_hint')}</p>}
            {s.status !== 'DONE' && (
              <div className="mt-3 rounded-2xl bg-slate-50 p-3">
                <p className="mb-1.5 text-sm font-extrabold text-slate-800">{t('teachingParts.send_to')}</p>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" disabled={busy} aria-pressed={dest === 'here'} onClick={() => void run(() => api.patch<SeriesLite>(`${SERIES}/${s.id}`, { allGroups: false, communityIds: [communityId] }))} className={`rounded-xl py-2.5 text-sm font-extrabold ${dest === 'here' ? 'bg-brand-900 text-white' : 'border-2 border-brand-200 bg-white text-brand-700'}`} data-testid="parts-dest-here">{t('teachingParts.this_group')}</button>
                  <button type="button" disabled={busy} aria-pressed={dest === 'all'} onClick={() => void run(() => api.patch<SeriesLite>(`${SERIES}/${s.id}`, { allGroups: true }))} className={`rounded-xl py-2.5 text-sm font-extrabold ${dest === 'all' ? 'bg-brand-900 text-white' : 'border-2 border-brand-200 bg-white text-brand-700'}`} data-testid="parts-dest-all">{t('teachingParts.all_groups')}</button>
                </div>
                {dest === 'custom' && <p className="mt-1.5 text-xs text-slate-600">{t('teachingParts.custom_groups')}</p>}
              </div>
            )}
            {s.status !== 'DONE' && (
              <div className="mt-3 rounded-2xl bg-slate-50 p-3" data-testid="parts-how">
                <p className="mb-1.5 text-sm font-extrabold text-slate-800">{t('teachingParts.how')}</p>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" disabled={busy} aria-pressed={s.mode === 'MANUAL'} onClick={() => s.mode !== 'MANUAL' && void run(() => api.patch<SeriesLite>(`${SERIES}/${s.id}`, { mode: 'MANUAL' }))} className={`rounded-xl py-2.5 text-sm font-extrabold ${s.mode === 'MANUAL' ? 'bg-brand-900 text-white' : 'border-2 border-brand-200 bg-white text-brand-700'}`} data-testid="parts-mode-manual">{t('teachingParts.by_hand')}</button>
                  <button type="button" disabled={busy} aria-pressed={s.mode === 'AUTOMATIC'} onClick={() => s.mode !== 'AUTOMATIC' && void run(() => api.patch<SeriesLite>(`${SERIES}/${s.id}`, { mode: 'AUTOMATIC' }))} className={`rounded-xl py-2.5 text-sm font-extrabold ${s.mode === 'AUTOMATIC' ? 'bg-brand-900 text-white' : 'border-2 border-brand-200 bg-white text-brand-700'}`} data-testid="parts-mode-auto">{t('teachingParts.by_itself')}</button>
                </div>
                {s.mode === 'MANUAL' && <p className="mt-2 text-xs text-slate-600">{t('teachingParts.nothing_auto')}</p>}
                {s.mode === 'AUTOMATIC' && (
                  <div className="mt-2 space-y-2" data-testid="parts-auto">
                    {s.releasedCount === 0 && s.status !== 'RUNNING' && (
                      <>
                        <label className="block text-xs font-semibold text-slate-700" htmlFor="parts-start">{t('teachingParts.starts_at')}</label>
                        <input id="parts-start" type="datetime-local" className="input w-full" value={when || (s.startsAt ? toLocalInput(s.startsAt) : '')} min={toLocalInput(new Date())} onChange={(e) => setWhen(e.target.value)} data-testid="parts-start" />
                        {fromLocalInput(when || (s.startsAt ? toLocalInput(s.startsAt) : '')) && <p className="text-xs text-slate-600">{t('bilingual.cameroon_time', { when: cameroonLabel(fromLocalInput(when || (s.startsAt ? toLocalInput(s.startsAt) : ''))!, i18n.language) })}</p>}
                      </>
                    )}
                    <label className="block text-xs font-semibold text-slate-700" htmlFor="parts-gap">{t('teachingParts.gap')}</label>
                    <select id="parts-gap" className="input w-full" value={unstarted ? gap : s.gapMinutes} onChange={(e) => { const g = Number(e.target.value); setGap(g); if (!unstarted) void run(() => api.patch<SeriesLite>(`${SERIES}/${s.id}`, { gapMinutes: g })); }} data-testid="parts-gap">
                      {[2, 3, 5, 10, 15, 20, 30, 60].map((m) => <option key={m} value={m}>{t('teachingParts.every_minutes', { count: m })}</option>)}
                    </select>
                    {unstarted ? (
                      <button type="button" disabled={busy || !fromLocalInput(when || (s.startsAt ? toLocalInput(s.startsAt) : ''))} onClick={() => void run(async () => { const patched = await api.patch<SeriesLite>(`${SERIES}/${s.id}`, { startsAt: fromLocalInput(when || toLocalInput(s.startsAt!)), gapMinutes: gap }); return patched.status === 'DRAFT' ? api.post<SeriesLite>(`${SERIES}/${s.id}/schedule`, {}) : patched; })} className="btn-primary w-full disabled:opacity-50" data-testid="parts-start-it">
                        {t('teachingParts.start_it')}
                      </button>
                    ) : (
                      <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-800" data-testid="parts-auto-on">
                        ✓ {s.status === 'SCHEDULED' && s.releasedCount === 0 && s.startsAt ? t('teachingParts.auto_waiting', { when: cameroonLabel(s.startsAt, i18n.language), count: s.gapMinutes }) : t('teachingParts.auto_running', { count: s.gapMinutes })}
                      </p>
                    )}
                    <p className="text-xs text-slate-600">{t('teachingParts.also_by_hand')}</p>
                  </div>
                )}
              </div>
            )}
            {error && <p role="alert" className="mt-2 text-sm text-red-700" data-testid="parts-error">{error}</p>}
            <div className="mt-3 flex items-center justify-between gap-3">
              <a className="text-sm font-semibold text-brand-700 underline" href="/member/me?tab=scheduled">{t('teachingParts.more_options')}</a>
              {s.status !== 'DONE' && s.releasedCount > 0 && (
                <button type="button" disabled={busy} onClick={() => window.confirm(t('teachingParts.finish_confirm') ?? '') && void run(() => api.post<SeriesLite>(`${SERIES}/${s.id}/finish`, {}))} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-700" data-testid="parts-finish">
                  {t('teachingParts.finish')}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
