import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';
import { DeleteChoice, type DeletionMode } from './DeleteChoice';

// "Joined today" (the central admin, 16 December 2026): joining needs no emailed code, so he sees who came in today or in the last
// 7 days, how they joined and who invited them, can open their WhatsApp to follow them up, and can delete an account that is not
// genuine (the same three choices as the People list).

interface Row {
  personId: string;
  name: string | null;
  email: string;
  whatsapp: string | null;
  joinedAt: string;
  place: string | null;
  via: string;
  invitedBy: string | null;
  detailsDone: boolean;
  lastSeenAt: string | null;
}
interface List {
  today: number;
  week: number;
  items: Row[];
}

const waLink = (n: string) => `https://wa.me/${n.replace(/\D/g, '')}`;

export function JoinedTodayPanel({ base }: { base: string }) {
  const { t, i18n } = useTranslation();
  const [days, setDays] = useState<1 | 7>(1);
  const [data, setData] = useState<List | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [mode, setMode] = useState<DeletionMode>('FREE');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api
      .get<List>(`${base}?days=${days}`)
      .then((r) => {
        setData(r);
        setError(null);
      })
      .catch(() => setError(t('joinedToday.load_failed')));
  }, [base, days, t]);
  useEffect(load, [load]);

  async function remove(row: Row) {
    setBusy(true);
    setError(null);
    try {
      await api.delete(`${base}/${row.personId}`, { mode, ...(note.trim() ? { note: note.trim() } : {}) });
      setDeleting(null);
      setMode('FREE');
      setNote('');
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('joinedToday.delete_failed'));
    } finally {
      setBusy(false);
    }
  }

  const when = (iso: string) => new Date(iso).toLocaleString(i18n.language, { weekday: days === 7 ? 'short' : undefined, hour: '2-digit', minute: '2-digit', day: days === 7 ? 'numeric' : undefined, month: days === 7 ? 'short' : undefined });
  return (
    <section className="space-y-3" data-testid="joined-today">
      <p className="text-sm text-slate-600">{t('joinedToday.intro')}</p>
      <div className="flex flex-wrap items-center gap-2">
        {([1, 7] as const).map((d) => (
          <button key={d} type="button" onClick={() => setDays(d)} aria-pressed={days === d}
            className={`rounded-full px-4 py-1.5 text-sm font-semibold ${days === d ? 'bg-brand-700 text-white' : 'bg-slate-100 text-slate-700'}`} data-testid={`joined-range-${d}`}>
            {d === 1 ? t('joinedToday.today', { count: data?.today ?? 0 }) : t('joinedToday.week', { count: data?.week ?? 0 })}
          </button>
        ))}
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {data && data.items.length === 0 && <p className="rounded-xl bg-slate-50 px-3 py-4 text-center text-sm text-slate-600" data-testid="joined-empty">{days === 1 ? t('joinedToday.none_today') : t('joinedToday.none_week')}</p>}
      <ul className="space-y-2">
        {data?.items.map((r) => (
          <li key={r.personId} className="rounded-xl border border-slate-200 bg-white p-3" data-testid={`joined-${r.personId}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate font-semibold text-slate-900">{r.name ?? t('joinedToday.no_name')}</p>
                <p className="truncate text-xs text-slate-600">{r.email}</p>
              </div>
              <span className="shrink-0 text-xs text-slate-500">{when(r.joinedAt)}</span>
            </div>
            <p className="mt-1 text-xs text-slate-700">
              {t(`joinedToday.via_${['google', 'guided'].includes(r.via) ? r.via : 'form'}`)}
              {r.place ? ` · ${r.place}` : ''}
              {r.invitedBy ? ` · ${t('joinedToday.invited_by', { name: r.invitedBy })}` : ''}
              {' · '}{r.detailsDone ? t('joinedToday.details_done') : t('joinedToday.details_waiting')}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {r.whatsapp && (
                <a href={waLink(r.whatsapp)} target="_blank" rel="noopener noreferrer" className="rounded-lg bg-[#25D366] px-3 py-1.5 text-sm font-semibold text-white no-underline" data-testid={`joined-wa-${r.personId}`}>
                  {t('joinedToday.whatsapp')}
                </a>
              )}
              {deleting !== r.personId && (
                <button type="button" className="rounded-lg border border-red-300 px-3 py-1.5 text-sm text-red-700" onClick={() => { setDeleting(r.personId); setMode('FREE'); setNote(''); }} data-testid={`joined-delete-${r.personId}`}>
                  {t('joinedToday.delete')}
                </button>
              )}
            </div>
            {deleting === r.personId && (
              <div className="mt-3 space-y-3" data-testid="joined-delete-box">
                <DeleteChoice mode={mode} note={note} onMode={setMode} onNote={setNote} name={r.name ?? r.email} />
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm text-red-700">{t('joinedToday.confirm', { name: r.name ?? r.email })}</span>
                  <button type="button" disabled={busy} onClick={() => void remove(r)} className="rounded bg-red-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50" data-testid="joined-delete-confirm">
                    {busy ? t('joinedToday.deleting') : t('joinedToday.delete_confirm')}
                  </button>
                  <button type="button" className="text-xs text-slate-500 hover:underline" onClick={() => setDeleting(null)}>{t('joinedToday.cancel')}</button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
