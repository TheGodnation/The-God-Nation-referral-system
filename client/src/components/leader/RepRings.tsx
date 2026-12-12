import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { Avatar } from '../Avatar';

// A representative's "My leaders", at a glance (the founder, 12 December 2026): a ring around each leader of their generation. The
// ring has two halves: the weekly report sent on time, and the latest instruction done. Green = both, orange = one, red = none
// (grey for a leader too new to be asked yet). One button sends a new instruction to all of them, another reminds those behind.

type Colour = 'GREEN' | 'YELLOW' | 'RED' | 'NEW';
interface LeaderRow { personId: string; name: string; colour: Colour; photoUrl?: string | null }
interface InstructionRow { id: string; title: string; createdAt: string; total: number; done: number }
interface Tracker { recipients: { personId: string; status: 'DONE' | 'LATE' | 'SEEN' | 'WAITING' }[] }

/** 0, 50 or 100: the report on time (green colour), and the latest instruction done. */
export function leaderScore(colour: Colour, instructionDone: boolean | null): number | null {
  if (colour === 'NEW' && instructionDone === null) return null;
  const parts = [colour === 'GREEN', ...(instructionDone === null ? [] : [instructionDone])];
  return Math.round((parts.filter(Boolean).length / parts.length) * 100);
}

export function RepRings({ onOpenSection }: { onOpenSection: (key: string) => void }) {
  const { t } = useTranslation();
  const [leaders, setLeaders] = useState<LeaderRow[] | null>(null);
  const [latest, setLatest] = useState<InstructionRow | null>(null);
  const [done, setDone] = useState<Map<string, boolean> | null>(null);
  const [reminded, setReminded] = useState<number | null>(null);

  useEffect(() => {
    api
      .get<{ leaders: LeaderRow[] }>('/api/member/rep-weekly-reports/overview')
      .then((r) => setLeaders(r.leaders ?? []))
      .catch(() => setLeaders([]));
    api
      .get<{ items: InstructionRow[] }>('/api/member/rep-instructions/')
      .then(async (r) => {
        const newest = [...(r.items ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
        setLatest(newest);
        if (!newest) return setDone(new Map());
        const tr = await api.get<Tracker>(`/api/member/rep-instructions/${newest.id}`);
        setDone(new Map(tr.recipients.map((x) => [x.personId, x.status === 'DONE'])));
      })
      .catch(() => setDone(new Map()));
  }, []);

  async function remindLate() {
    // Those late with their report, and those who have not done the latest instruction.
    await Promise.all([
      api.post('/api/member/rep-weekly-reports/remind', { allLate: true }).catch(() => null),
      latest ? api.post(`/api/member/rep-instructions/${latest.id}/remind`, {}).catch(() => null) : Promise.resolve(null),
    ]);
    setReminded(1);
  }

  const rows = (leaders ?? []).map((l) => {
    const instructionDone = latest && done ? (done.has(l.personId) ? Boolean(done.get(l.personId)) : null) : null;
    return { ...l, score: leaderScore(l.colour, instructionDone) };
  });
  const behind = rows.filter((r) => r.score !== null && r.score < 100).length;

  return (
    <section className="space-y-4" data-testid="rep-rings">
      {latest && (
        <p className="rounded-xl bg-brand-50 px-3 py-2 text-[12.5px] text-brand-900">
          📌 {t('repRings.latest', { title: latest.title, done: latest.done, total: latest.total })}
        </p>
      )}
      {!leaders && <p className="text-sm text-slate-400">…</p>}
      {leaders && rows.length === 0 && <p className="text-sm text-slate-500">{t('repRings.none')}</p>}
      <div className="grid grid-cols-3 gap-3">
        {rows.map((r) => {
          const pct = r.score ?? 0;
          const colour = r.score === null ? '#cbd5e1' : pct >= 100 ? '#16a34a' : pct >= 50 ? '#f59e0b' : '#dc2626';
          return (
            <Link key={r.personId} to={`/member/people/${r.personId}`} className="text-center no-underline" data-testid={`rep-ring-${r.personId}`} data-score={r.score ?? 'new'}>
              <span className="mx-auto flex h-[74px] w-[74px] items-center justify-center rounded-full" style={{ background: `conic-gradient(${colour} 0 ${r.score === null ? 100 : Math.max(pct, 4)}%, #e2e8f0 0 100%)` }}>
                <span className="rounded-full bg-white p-[3px]">
                  <Avatar name={r.name} photoUrl={r.photoUrl ?? null} size={58} />
                </span>
              </span>
              <b className="mt-1 block truncate text-[12px] text-brand-900">{r.name.split(' ')[0]}</b>
              <span className="text-[10.5px] font-bold text-slate-500">{r.score === null ? t('repRings.new') : `${r.score}%`}</span>
            </Link>
          );
        })}
      </div>
      <p className="text-center text-[11.5px] text-slate-500">{t('repRings.legend')}</p>
      <button type="button" onClick={() => onOpenSection('repInstructions')} className="block w-full rounded-[18px] bg-gradient-to-b from-brand-500 to-brand-700 py-3.5 text-[17px] font-black text-white" data-testid="rep-new-instruction">
        📌 {t('repRings.new_instruction')}
        <small className="block text-[12px] font-bold opacity-80">{t('repRings.new_instruction_sub')}</small>
      </button>
      {behind > 0 && (
        <button type="button" onClick={() => void remindLate()} className="block w-full py-2 text-center text-[14px] font-extrabold text-slate-600" data-testid="rep-remind">
          🔔 {t('repRings.remind', { count: behind })}
        </button>
      )}
      {reminded !== null && <p role="status" className="text-center text-[13px] text-green-700">{t('repRings.reminded')}</p>}
      <button type="button" onClick={() => onOpenSection('repReports')} className="block w-full text-center text-[13px] font-bold text-brand-700 underline">
        {t('repRings.reports_link')}
      </button>
    </section>
  );
}
