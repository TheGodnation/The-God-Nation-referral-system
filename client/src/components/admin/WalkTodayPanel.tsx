import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';

// The founder's page of the day ("walking with each student"): who started, who passed a book, who waits for the next, who has been
// quiet for 7 days; the switch for his automatic messages (milestones and gentle nudges, ON unless he switches them off); and a word of
// encouragement to those who passed today, sent only after he has seen the list and the message and confirmed.

interface WalkToday {
  messagesOn: boolean;
  started: number;
  passedToday: { personId: string; name: string; books: number[] }[];
  waitingNext: number;
  quiet: { personId: string; name: string; book: number | null; days: number | null }[];
}

export function WalkTodayPanel() {
  const { t } = useTranslation();
  const [data, setData] = useState<WalkToday | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  function load() {
    api
      .get<WalkToday>('/api/admin/library/walk/today')
      .then(setData)
      .catch(() => setData(null));
  }
  useEffect(load, []);

  async function toggle() {
    if (!data) return;
    setBusy(true);
    try {
      const r = await api.post<{ messagesOn: boolean }>('/api/admin/library/walk/settings', { on: !data.messagesOn });
      setData({ ...data, messagesOn: r.messagesOn });
    } finally {
      setBusy(false);
    }
  }

  async function sendEncouragement() {
    if (!data) return;
    setBusy(true);
    setNote(null);
    try {
      const r = await api.post<{ sent: number }>('/api/admin/library/walk/encourage', { personIds: data.passedToday.map((p) => p.personId) });
      setNote(t('walkAdmin.sent', { count: r.sent }));
      setConfirming(false);
    } catch {
      setNote(t('walkAdmin.failed'));
    } finally {
      setBusy(false);
    }
  }

  if (!data) return null;
  const passed = data.passedToday;
  const tile = (n: number, label: string) => (
    <div className="rounded-xl border border-slate-200 bg-white p-2.5 text-center">
      <b className="block text-2xl text-brand-900">{n}</b>
      <small className="text-[11px] text-slate-500">{label}</small>
    </div>
  );
  return (
    <section className="card space-y-3" data-testid="walk-today">
      <h3 className="font-semibold text-brand-900">{t('walkAdmin.title')}</h3>
      <div className="grid grid-cols-3 gap-2">
        {tile(data.started, t('walkAdmin.started'))}
        {tile(passed.length, t('walkAdmin.passed'))}
        {tile(data.waitingNext, t('walkAdmin.waiting'))}
      </div>

      <div className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 p-3">
        <span className="text-sm text-slate-700">
          <b className="block text-slate-900">{t('walkAdmin.messages_title')}</b>
          {t('walkAdmin.messages_help')}
        </span>
        <button type="button" onClick={() => void toggle()} disabled={busy} className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-bold ${data.messagesOn ? 'bg-emerald-600 text-white' : 'bg-slate-300 text-slate-700'}`} data-testid="walk-toggle" aria-pressed={data.messagesOn}>
          {data.messagesOn ? t('walkAdmin.on') : t('walkAdmin.off')}
        </button>
      </div>

      {passed.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-extrabold uppercase tracking-wide text-slate-500">{t('walkAdmin.passed_list')}</p>
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white text-sm" data-testid="walk-passed">
            {passed.map((p) => (
              <li key={p.personId} className="flex items-center justify-between gap-2 px-3 py-2">
                <span>{p.name}</span>
                <span className="text-xs font-bold text-emerald-700">{t('walkAdmin.books_passed', { books: p.books.sort((a, b) => a - b).join(', ') })}</span>
              </li>
            ))}
          </ul>
          {!confirming ? (
            <button type="button" className="btn-primary mt-2 w-full py-2 text-sm" onClick={() => { setConfirming(true); setNote(null); }} data-testid="walk-encourage">
              {t('walkAdmin.encourage', { count: passed.length })}
            </button>
          ) : (
            <div className="mt-2 space-y-2 rounded-xl border-2 border-amber-300 bg-amber-50 p-3" data-testid="walk-confirm">
              <p className="text-sm font-bold text-amber-900">{t('walkAdmin.confirm_title', { count: passed.length })}</p>
              <p className="rounded-lg bg-white p-2 text-sm italic text-slate-700">{t('walkAdmin.sample')}</p>
              <div className="flex gap-2">
                <button type="button" className="btn-primary flex-1 py-2 text-sm" disabled={busy} onClick={() => void sendEncouragement()} data-testid="walk-send">
                  {t('walkAdmin.send_now')}
                </button>
                <button type="button" className="btn-secondary flex-1 py-2 text-sm" disabled={busy} onClick={() => setConfirming(false)}>
                  {t('walkAdmin.cancel')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      {note && <p className="text-sm text-slate-700" role="status">{note}</p>}

      {data.quiet.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-extrabold uppercase tracking-wide text-slate-500">{t('walkAdmin.quiet_list')}</p>
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white text-sm" data-testid="walk-quiet">
            {data.quiet.map((q) => (
              <li key={q.personId} className="flex items-center justify-between gap-2 px-3 py-2">
                <span>{q.name}</span>
                <span className="text-xs font-bold text-amber-700">{q.book ? t('walkAdmin.quiet_line', { book: q.book, days: q.days ?? 0 }) : t('walkAdmin.quiet_days', { days: q.days ?? 0 })}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
