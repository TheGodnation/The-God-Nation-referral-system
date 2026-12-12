import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';
import { rememberSex } from '../../lib/personSex';
import { Avatar3D, initialsOf, type Sex } from '../avatar3d';

// "Brother or sister": the central admin sets it for the people from before (new members choose it themselves), so those
// without a photo get a male or female avatar. One tap per person; those not set yet come first.

interface Row {
  personId: string;
  name: string;
  sex: Sex | null;
  photoUrl: string | null;
  place: string | null;
}
interface List {
  total: number;
  unset: number;
  page: number;
  pageSize: number;
  items: Row[];
}

export function PeopleSexPanel({ base }: { base: string }) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<'unset' | 'all'>('unset');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<List | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Set just now: kept on screen (with its choice) until the list is loaded again, so the next person does not jump up under the finger.
  const [done, setDone] = useState<Record<string, Sex>>({});

  const load = useCallback(() => {
    const params = new URLSearchParams({ filter, page: String(page), ...(q.trim() ? { q: q.trim() } : {}) });
    api
      .get<List>(`${base}?${params.toString()}`)
      .then((r) => {
        setData(r);
        setDone({});
      })
      .catch(() => setError(t('peopleSex.load_failed')));
  }, [base, filter, page, q, t]);

  useEffect(() => {
    const timer = window.setTimeout(load, q ? 300 : 0);
    return () => window.clearTimeout(timer);
  }, [load, q]);

  async function set(row: Row, sex: Sex) {
    setError(null);
    setDone((d) => ({ ...d, [row.personId]: sex }));
    try {
      await api.patch(`${base}/${row.personId}`, { sex });
      rememberSex(row.personId, sex);
      setData((d) => (d ? { ...d, unset: Math.max(0, d.unset - (row.sex ? 0 : 1)), items: d.items.map((x) => (x.personId === row.personId ? { ...x, sex } : x)) } : d));
    } catch (err) {
      setDone((d) => {
        const next = { ...d };
        delete next[row.personId];
        return next;
      });
      setError(err instanceof ApiError ? err.message : t('peopleSex.save_failed'));
    }
  }

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <section className="space-y-3" data-testid="people-sex">
      <p className="text-sm text-slate-600">{t('peopleSex.intro')}</p>
      {data && (
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900" data-testid="people-sex-unset">
          {t('peopleSex.unset', { count: data.unset })}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {(['unset', 'all'] as const).map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => {
              setFilter(f);
              setPage(1);
            }}
            className={`rounded-full border px-3 py-1.5 text-sm font-semibold ${filter === f ? 'border-brand-900 bg-brand-900 text-white' : 'border-slate-300 bg-white text-slate-700'}`}
          >
            {t(`peopleSex.filter_${f}`)}
          </button>
        ))}
        <input
          type="search"
          className="input min-w-0 flex-1"
          placeholder={t('peopleSex.search') ?? ''}
          aria-label={t('peopleSex.search') ?? ''}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      {!data && !error && <p className="text-sm text-slate-400">…</p>}
      {data && data.items.length === 0 && <p className="text-sm text-slate-500">{t('peopleSex.none')}</p>}
      {data && data.items.length > 0 && (
        <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
          {data.items.map((row) => {
            const sex = done[row.personId] ?? row.sex;
            return (
              <li key={row.personId} className="flex items-center gap-3 px-3 py-2.5" data-testid={`people-sex-row-${row.personId}`}>
                {row.photoUrl ? (
                  <img src={row.photoUrl} alt="" className="h-11 w-11 shrink-0 rounded-full object-cover" />
                ) : sex ? (
                  <Avatar3D sex={sex} seed={row.personId} size={44} initials={initialsOf(row.name)} />
                ) : (
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-100 text-sm font-semibold text-brand-800">{initialsOf(row.name)}</span>
                )}
                <span className="min-w-0 flex-1">
                  <b className="block truncate text-[14.5px] text-brand-900">{row.name}</b>
                  {row.place && <small className="block truncate text-xs text-slate-500">{row.place}</small>}
                </span>
                {(['MALE', 'FEMALE'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={sex === s}
                    onClick={() => void set(row, s)}
                    className={`rounded-full border px-3 py-1.5 text-[13px] font-bold ${sex === s ? 'border-brand-700 bg-brand-700 text-white' : 'border-slate-300 bg-white text-slate-700'}`}
                    data-testid={`people-sex-${s.toLowerCase()}-${row.personId}`}
                  >
                    {t(s === 'MALE' ? 'sexChoice.brother' : 'sexChoice.sister')}
                  </button>
                ))}
              </li>
            );
          })}
        </ul>
      )}
      {data && pages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <button type="button" className="btn-secondary px-3 py-1.5" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            ‹
          </button>
          <span className="text-slate-500">
            {page} / {pages}
          </span>
          <button type="button" className="btn-secondary px-3 py-1.5" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
            ›
          </button>
        </div>
      )}
    </section>
  );
}
