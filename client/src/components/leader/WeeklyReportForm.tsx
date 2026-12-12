import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';

type Mood = 'GREAT' | 'GOOD' | 'OK' | 'HARD';
interface Report { weekStart: string; contacted: number; needHelp: number; mood?: Mood | null; prayerNeeds: string | null; note: string | null; late: boolean; submittedAt: string }
interface Current {
  weekStart: string; weekEnd: string; deadline: string; isLate: boolean; canEdit: boolean;
  report: Report | null; hint: { followedUp: number }; colour: 'GREEN' | 'YELLOW' | 'RED' | 'NEW';
}

const MOODS: [Mood, string][] = [
  ['GREAT', '😀'],
  ['GOOD', '🙂'],
  ['OK', '😐'],
  ['HARD', '😟'],
];
export const MOOD_FACE: Record<Mood, string> = { GREAT: '😀', GOOD: '🙂', OK: '😐', HARD: '😟' };

/** A big "− 12 +" counter, easy to tap with a thumb. */
function Stepper({ value, onChange, disabled, label, testId }: { value: number; onChange: (n: number) => void; disabled?: boolean; label: string; testId: string }) {
  return (
    <div className="flex items-center justify-between rounded-2xl bg-white p-2 shadow-[0_4px_12px_rgba(15,34,96,0.06)]" role="group" aria-label={label}>
      <button type="button" disabled={disabled || value <= 0} onClick={() => onChange(Math.max(0, value - 1))} className="h-12 w-12 rounded-xl bg-brand-50 text-[26px] font-black text-brand-700 disabled:opacity-40" aria-label="−" data-testid={`${testId}-minus`}>
        −
      </button>
      <b className="text-[30px] font-black tabular-nums text-brand-900" data-testid={testId}>
        {value}
      </b>
      <button type="button" disabled={disabled} onClick={() => onChange(value + 1)} className="h-12 w-12 rounded-xl bg-brand-50 text-[26px] font-black text-brand-700 disabled:opacity-40" aria-label="+" data-testid={`${testId}-plus`}>
        +
      </button>
    </div>
  );
}

// A leader's weekly report to the central admin, in three taps (the founder, 12 December 2026): a face for how the week went, two
// counters (people reached, filled in from what the app saw; people who need help) and, if they wish, a few words. It is about one
// week (Monday to Sunday) and is on time if sent by Monday 23:59 after it ends.
export function WeeklyReportForm() {
  const { t, i18n } = useTranslation();
  const [cur, setCur] = useState<Current | null>(null);
  const [history, setHistory] = useState<Report[]>([]);
  const [mood, setMood] = useState<Mood | null>(null);
  const [contacted, setContacted] = useState(0);
  const [needHelp, setNeedHelp] = useState(0);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fmt = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(i18n.language.startsWith('fr') ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

  function apply(c: Current) {
    setCur(c);
    setMood(c.report?.mood ?? null);
    // A new report starts from what the app already saw this week (people the leader was in touch with).
    setContacted(c.report ? c.report.contacted : c.hint.followedUp);
    setNeedHelp(c.report ? c.report.needHelp : 0);
    setNote([c.report?.prayerNeeds, c.report?.note].filter(Boolean).join('\n'));
  }
  const load = () => {
    api.get<Current>('/api/member/weekly-report/current').then(apply).catch((e) => setError(e instanceof ApiError ? e.message : t('weeklyReportForm.load_failed')));
    api.get<{ items: Report[] }>('/api/member/weekly-report/history').then((r) => setHistory(r.items)).catch(() => {});
  };
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!cur || !mood) return;
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      await api.put('/api/member/weekly-report', { weekStart: cur.weekStart, mood, contacted, needHelp, prayerNeeds: null, note: note.trim() || null });
      setMsg(t('weeklyReportForm.saved'));
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('weeklyReportForm.save_failed'));
    } finally {
      setBusy(false);
    }
  }

  const deadlineText = cur ? new Date(cur.deadline).toLocaleString(i18n.language.startsWith('fr') ? 'fr-FR' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  const q = 'text-[15.5px] font-black text-brand-900';

  return (
    <div className="space-y-4" data-testid="weekly-report-form">
      {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</p>}
      {!cur && !error && <p className="text-sm text-slate-400">{t('weeklyReportForm.loading')}</p>}
      {cur && (
        <form onSubmit={save} className="space-y-3">
          <p className="text-sm text-slate-600">
            <b className="text-brand-900">{t('weeklyReportForm.week', { from: fmt(cur.weekStart), to: fmt(cur.weekEnd) })}</b> ·{' '}
            <span className={cur.isLate ? 'text-red-700' : ''}>{cur.isLate ? t('weeklyReportForm.deadline_passed', { when: deadlineText }) : t('weeklyReportForm.deadline', { when: deadlineText })}</span>
          </p>
          {cur.report && <p className="rounded-lg bg-green-50 p-2 text-sm text-green-800">✔ {cur.report.late ? t('weeklyReportForm.sent_late') : t('weeklyReportForm.sent')}{cur.canEdit ? ' ' + t('weeklyReportForm.can_edit') : ' ' + t('weeklyReportForm.locked')}</p>}

          <p className={q}>1. {t('weeklyReportForm.q_mood')}</p>
          <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label={t('weeklyReportForm.q_mood') ?? ''}>
            {MOODS.map(([m, face]) => (
              <button key={m} type="button" role="radio" aria-checked={mood === m} aria-label={t(`weeklyReportForm.mood_${m}`) ?? ''} disabled={!cur.canEdit} onClick={() => setMood(m)} className={`rounded-2xl border-2 py-2.5 text-[30px] ${mood === m ? 'border-brand-600 bg-brand-50' : 'border-slate-200 bg-white'}`} data-testid={`mood-${m}`}>
                {face}
              </button>
            ))}
          </div>

          <p className={q}>2. {t('weeklyReportForm.q_contacted')}</p>
          <Stepper value={contacted} onChange={setContacted} disabled={!cur.canEdit} label={t('weeklyReportForm.contacted')} testId="report-contacted" />
          {!cur.report && cur.hint.followedUp > 0 && <p className="-mt-1 text-[12px] text-slate-500">💡 {t('weeklyReportForm.prefilled', { count: cur.hint.followedUp })}</p>}
          <p className="text-[13.5px] font-bold text-slate-700">{t('weeklyReportForm.q_need_help')}</p>
          <Stepper value={needHelp} onChange={setNeedHelp} disabled={!cur.canEdit} label={t('weeklyReportForm.need_help')} testId="report-need-help" />

          <p className={q}>3. {t('weeklyReportForm.q_note')}</p>
          <textarea className="input min-h-[4.5rem]" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} disabled={!cur.canEdit} placeholder={t('weeklyReportForm.note_ph') ?? ''} data-testid="report-note" />

          {msg && <p className="text-sm text-green-700" role="status">{msg}</p>}
          <button type="submit" className="block w-full rounded-2xl bg-gradient-to-b from-brand-500 to-brand-700 py-3.5 text-[17px] font-black text-white disabled:opacity-50" disabled={busy || !mood || !cur.canEdit} data-testid="report-send">
            {busy ? t('weeklyReportForm.sending') : cur.report ? t('weeklyReportForm.update') : t('weeklyReportForm.send_report')}
          </button>
          {!mood && cur.canEdit && <p className="text-center text-[12px] text-slate-500">{t('weeklyReportForm.choose_face')}</p>}
        </form>
      )}
      {history.length > 0 && (
        <section className="card">
          <h3 className="mb-2 font-semibold text-brand-900">{t('weeklyReportForm.history')}</h3>
          <ul className="divide-y divide-slate-100 text-sm">
            {history.map((r) => (
              <li key={r.weekStart} className="py-2">
                {r.mood && <span className="mr-1">{MOOD_FACE[r.mood]}</span>}
                <span className="font-medium">{t('weeklyReportForm.week_of', { date: fmt(r.weekStart) })}</span> · {t('weeklyReportForm.numbers', { contacted: r.contacted, needHelp: r.needHelp })}{r.late ? ` · ${t('weeklyReportForm.was_late')}` : ''}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
