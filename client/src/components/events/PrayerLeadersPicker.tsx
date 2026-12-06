import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';
import { Avatar } from '../Avatar';

// On a prayer gathering's page, for the central admin only: who leads the prayer on this date, and who helps. They can start the
// prayers and say Amen on the card, as he can.

interface Leader {
  personId: string;
  name: string;
  photoUrl: string | null;
  role: 'LEAD' | 'HELPER';
}

export function PrayerLeadersPicker({ eventId }: { eventId: string }) {
  const { t } = useTranslation();
  const [allowed, setAllowed] = useState(false);
  const [leaders, setLeaders] = useState<Leader[]>([]);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Omit<Leader, 'role'>[]>([]);
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api
      .get<{ isFounder: boolean; kind: string; leaders: Leader[] }>(`/api/gatherings/${eventId}`)
      .then((r) => {
        if (!alive) return;
        setAllowed(r.isFounder && r.kind === 'PRAYER');
        setLeaders(r.leaders ?? []);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [eventId]);

  useEffect(() => {
    if (!allowed || q.trim().length < 2) return setFound([]);
    let alive = true;
    const id = setTimeout(() => {
      api
        .get<{ items: Omit<Leader, 'role'>[] }>(`/api/gatherings/${eventId}/leader-candidates?q=${encodeURIComponent(q.trim())}`)
        .then((r) => alive && setFound(r.items))
        .catch(() => alive && setFound([]));
    }, 250);
    return () => {
      alive = false;
      clearTimeout(id);
    };
  }, [q, allowed, eventId]);

  if (!allowed) return null;

  const change = (next: Leader[]) => {
    setLeaders(next);
    setState('idle');
  };

  async function save() {
    setState('saving');
    setError(null);
    try {
      const r = await api.put<{ leaders: Leader[] }>(`/api/gatherings/${eventId}/leaders`, { leads: leaders.map((l) => ({ personId: l.personId, role: l.role })) });
      setLeaders(r.leaders);
      setState('saved');
    } catch (err) {
      setError(err instanceof ApiError && err.message ? err.message : t('gathering.failed'));
      setState('idle');
    }
  }

  return (
    <div className="card space-y-2" data-testid="prayer-leaders-picker">
      <h2 className="font-semibold text-brand-900">🙏 {t('events.leaders_title')}</h2>
      <p className="text-xs text-slate-500">{t('events.leaders_help')}</p>
      {leaders.length === 0 ? (
        <p className="text-sm text-slate-600">{t('events.leaders_none')}</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {leaders.map((l) => (
            <li key={l.personId} className="flex items-center gap-2 py-2">
              <Avatar name={l.name} photoUrl={l.photoUrl} size={32} />
              <span className="min-w-0 flex-1 truncate text-sm font-semibold">{l.name}</span>
              <span className="flex overflow-hidden rounded-full border border-slate-200 text-xs font-bold">
                {(['LEAD', 'HELPER'] as const).map((role) => (
                  <button key={role} type="button" className={`px-2.5 py-1 ${l.role === role ? 'bg-brand-700 text-white' : 'bg-white text-slate-600'}`} onClick={() => change(leaders.map((x) => (x.personId === l.personId ? { ...x, role } : x)))}>
                    {t(role === 'LEAD' ? 'events.role_lead' : 'events.role_helper')}
                  </button>
                ))}
              </span>
              <button type="button" className="text-xs font-semibold text-slate-500 underline" onClick={() => change(leaders.filter((x) => x.personId !== l.personId))}>
                {t('events.leaders_remove')}
              </button>
            </li>
          ))}
        </ul>
      )}
      <input className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder={t('events.leaders_search')} value={q} onChange={(e) => setQ(e.target.value)} data-testid="leaders-search" />
      {found.filter((p) => !leaders.some((l) => l.personId === p.personId)).length > 0 && (
        <ul className="rounded-lg border border-slate-200">
          {found
            .filter((p) => !leaders.some((l) => l.personId === p.personId))
            .map((p) => (
              <li key={p.personId}>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50"
                  onClick={() => {
                    change([...leaders, { ...p, role: leaders.some((l) => l.role === 'LEAD') ? 'HELPER' : 'LEAD' }]);
                    setQ('');
                  }}
                >
                  <Avatar name={p.name} photoUrl={p.photoUrl} size={26} />
                  <span className="flex-1 truncate">{p.name}</span>
                  <span className="text-brand-700">＋</span>
                </button>
              </li>
            ))}
        </ul>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <button type="button" className="btn-primary px-3 py-1.5 text-sm" onClick={() => void save()} disabled={state === 'saving'} data-testid="leaders-save">
        {state === 'saved' ? `✓ ${t('events.leaders_saved')}` : t('events.leaders_save')}
      </button>
    </div>
  );
}
