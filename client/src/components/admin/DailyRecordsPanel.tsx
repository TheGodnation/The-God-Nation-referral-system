import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { LABEL_TONE, tokenText } from '../daily/dailyBits';
import type { ScoreLabel } from '../chat/types';
import { shrinkPhoto } from '../../lib/chatMedia';
import { SearchPicker } from './SearchPicker';

interface DayRow {
  id: string;
  dayNumber: number;
  dateLine: string;
  hookTitle: string;
  postedAt: string;
  postedVia: string | null;
  read: number;
  answered: number;
  early: number;
  averageScore: number | null;
  tokens: number;
  ratings: Record<ScoreLabel, number>;
  visitors?: VisitorCounts;
}
type VisitorCounts = { opened: number; readToEnd: number; tappedQuestion: number; tappedWhatsapp: number; tappedJoin: number; shared: number; joined: number };
interface DayDetail {
  id: string;
  dayNumber: number;
  hookTitle: string;
  postedAt: string | null;
  postedVia: string | null;
  people: { personId: string; name: string; readAt: string; answered: boolean; correct: number | null; label: ScoreLabel | null; tokens: number | null; doubled: boolean; answeredAt: string | null }[];
  notRead: { personId: string; name: string }[];
  teacher?: DayTeacher | null;
  visitors?: { total: VisitorCounts; bySource: { source: string; counts: VisitorCounts }[] } | null;
}
interface DayTeacher {
  named: { personId: string; name: string } | null;
  decision: 'TAUGHT' | 'NOT_TAUGHT' | null;
  decidedAt: string | null;
  rewardOwner: { personId: string; name: string } | null;
  rewardAmount: number | null;
  blockClosed: boolean;
}
interface RewardTeachers { teachers: { personId: string; name: string }[]; candidates: { personId: string; name: string }[] }
interface PictureRow { id: string; dayNumber: number; dateLine: string; hookTitle: string; posted: boolean; images: { square: string; wide: string; custom: boolean } }
interface MemberRow { personId: string; name: string; read: number; answered: number; correct: number; averageScore: number | null; tokens: number }

const LABELS: ScoreLabel[] = ['EXCELLENT', 'VERY_GOOD', 'GOOD', 'KEEP_GOING', 'POOR'];

// The Dominion Clinic daily teaching records for the central admin: each day (how many read and answered, average score, tokens
// given, the ratings; tap a day for who read, who answered with what score, and who has not read yet), and each member's month.
export function DailyRecordsPanel({ base }: { base: string }) {
  const { t, i18n } = useTranslation();
  const [view, setView] = useState<'days' | 'members' | 'pictures' | 'teachers'>('days');
  const [days, setDays] = useState<{ audience: number; days: DayRow[] } | null>(null);
  const [members, setMembers] = useState<{ daysPosted: number; members: MemberRow[] } | null>(null);
  const [open, setOpen] = useState<DayDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const time = (iso: string) => new Date(iso).toLocaleString(i18n.language.startsWith('fr') ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  useEffect(() => {
    api.get<{ audience: number; days: DayRow[] }>(base).then(setDays).catch(() => setFailed(true));
  }, [base]);
  useEffect(() => {
    if (view === 'members' && !members) api.get<{ daysPosted: number; members: MemberRow[] }>(`${base}/members`).then(setMembers).catch(() => setFailed(true));
  }, [view, members, base]);

  async function openDay(id: string) {
    setOpen(null);
    try {
      setOpen(await api.get<DayDetail>(`${base}/${id}`));
    } catch {
      setFailed(true);
    }
  }

  return (
    <div className="space-y-4" data-testid="daily-records">
      <div className="card space-y-2">
        <h2 className="font-semibold text-brand-900">{t('dailyRecords.title')}</h2>
        <p className="text-xs text-slate-500">{t('dailyRecords.hint')}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={view === 'days' ? 'btn-primary' : 'btn-secondary'} onClick={() => setView('days')}>{t('dailyRecords.by_day')}</button>
          <button type="button" className={view === 'members' ? 'btn-primary' : 'btn-secondary'} onClick={() => setView('members')} data-testid="daily-records-members-tab">{t('dailyRecords.by_member')}</button>
          <button type="button" className={view === 'pictures' ? 'btn-primary' : 'btn-secondary'} onClick={() => setView('pictures')} data-testid="daily-records-pictures-tab">{t('dailyRecords.pictures')}</button>
          <button type="button" className={view === 'teachers' ? 'btn-primary' : 'btn-secondary'} onClick={() => setView('teachers')} data-testid="daily-records-teachers-tab">{t('dailyTeachers.tab')}</button>
        </div>
      </div>
      {failed && <p role="alert" className="text-sm text-red-700">{t('dailyRecords.failed')}</p>}

      {view === 'days' && days && !open && (
        <ul className="space-y-2" data-testid="daily-records-days">
          {days.days.length === 0 && <li className="text-sm text-slate-600">{t('dailyRecords.none')}</li>}
          {days.days.map((d) => (
            <li key={d.id}>
              <button type="button" className="card w-full space-y-1 text-left hover:bg-slate-50" onClick={() => void openDay(d.id)} data-testid={`daily-record-day-${d.dayNumber}`}>
                <p className="font-semibold text-brand-900">{t('daily.card_kicker', { day: d.dayNumber })}: {d.hookTitle}</p>
                <p className="text-xs text-slate-500">{t('dailyRecords.posted', { when: time(d.postedAt), how: t(`dailyRecords.via_${d.postedVia ?? 'AUTO'}`) })}</p>
                <p className="text-sm text-slate-700">
                  {t('dailyRecords.day_line', { read: d.read, audience: days.audience, answered: d.answered, early: d.early })}
                </p>
                <p className="text-sm text-slate-700">
                  {d.averageScore !== null && <>{t('dailyRecords.average', { score: d.averageScore })} · </>}👑 {tokenText(d.tokens)}
                </p>
                {d.visitors && d.visitors.opened > 0 && (
                  <p className="text-sm text-slate-700" data-testid={`daily-record-visitors-${d.dayNumber}`}>🌍 {t('dailyRecords.visitors_line', d.visitors)}</p>
                )}
                <div className="flex flex-wrap gap-1">
                  {LABELS.filter((l) => d.ratings[l] > 0).map((l) => (
                    <span key={l} className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${LABEL_TONE[l]}`}>{t(`daily.label_${l}`)} {d.ratings[l]}</span>
                  ))}
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}

      {view === 'days' && open && (
        <div className="card space-y-3" data-testid="daily-record-detail">
          <button type="button" className="text-sm font-medium text-brand-700 underline" onClick={() => setOpen(null)}>← {t('dailyRecords.back')}</button>
          <h3 className="font-semibold text-brand-900">{t('daily.card_kicker', { day: open.dayNumber })}: {open.hookTitle}</h3>
          <DayTeacherBox base={base} dayId={open.id} teacher={open.teacher ?? null} postedAt={open.postedAt} onChanged={(teacher) => setOpen((o) => (o ? { ...o, teacher } : o))} />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500">
                  <th className="py-1 pr-2">{t('dailyRecords.col_name')}</th>
                  <th className="py-1 pr-2">{t('dailyRecords.col_read')}</th>
                  <th className="py-1 pr-2">{t('dailyRecords.col_score')}</th>
                  <th className="py-1 pr-2">{t('dailyRecords.col_tokens')}</th>
                </tr>
              </thead>
              <tbody>
                {open.people.map((p) => (
                  <tr key={p.personId} className="border-t border-slate-100">
                    <td className="py-1.5 pr-2 font-medium text-slate-800">{p.name}</td>
                    <td className="py-1.5 pr-2 text-xs text-slate-500">{time(p.readAt)}</td>
                    <td className="py-1.5 pr-2">
                      {p.answered && p.label ? (
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${LABEL_TONE[p.label]}`}>{p.correct}/5 {t(`daily.label_${p.label}`)}</span>
                      ) : (
                        <span className="text-xs text-slate-500">{t('dailyRecords.read_only')}</span>
                      )}
                    </td>
                    <td className="py-1.5 pr-2">{p.tokens !== null ? `👑 ${tokenText(p.tokens)}${p.doubled ? ' ⚡' : ''}` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {open.visitors && open.visitors.total.opened > 0 && (
            <div data-testid="daily-record-visitors">
              <p className="text-sm font-semibold text-slate-800">🌍 {t('dailyRecords.visitors_title')}</p>
              <p className="text-sm text-slate-700">{t('dailyRecords.visitors_line', open.visitors.total)}</p>
              <ul className="mt-1 space-y-0.5 text-sm text-slate-600">
                {open.visitors.bySource.map((s) => (
                  <li key={s.source}><span className="font-medium capitalize">{s.source}</span>: {t('dailyRecords.visitors_line', s.counts)}</li>
                ))}
              </ul>
            </div>
          )}
          {open.notRead.length > 0 && (
            <div>
              <p className="text-sm font-semibold text-slate-800">{t('dailyRecords.not_read', { count: open.notRead.length })}</p>
              <p className="text-sm text-slate-600" data-testid="daily-record-not-read">{open.notRead.map((p) => p.name).join(', ')}</p>
            </div>
          )}
        </div>
      )}

      {view === 'pictures' && <SharePictures base={base} />}

      {view === 'teachers' && <RewardTeachersList base={base} />}

      {view === 'members' && members && (
        <div className="card overflow-x-auto" data-testid="daily-records-month">
          <p className="mb-2 text-xs text-slate-500">{t('dailyRecords.month_hint', { days: members.daysPosted })}</p>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500">
                <th className="py-1 pr-2">{t('dailyRecords.col_name')}</th>
                <th className="py-1 pr-2">{t('dailyRecords.col_days_read')}</th>
                <th className="py-1 pr-2">{t('dailyRecords.col_days_answered')}</th>
                <th className="py-1 pr-2">{t('dailyRecords.col_average')}</th>
                <th className="py-1 pr-2">{t('dailyRecords.col_tokens')}</th>
              </tr>
            </thead>
            <tbody>
              {members.members.map((m) => (
                <tr key={m.personId} className="border-t border-slate-100">
                  <td className="py-1.5 pr-2 font-medium text-slate-800">{m.name}</td>
                  <td className="py-1.5 pr-2">{m.read}</td>
                  <td className="py-1.5 pr-2">{m.answered}</td>
                  <td className="py-1.5 pr-2">{m.averageScore ?? '—'}</td>
                  <td className="py-1.5 pr-2 font-semibold">👑 {tokenText(m.tokens)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

// The picture each day is shared with (WhatsApp, Facebook, Instagram…). Every day has a ready-made one; the central admin can put
// their own for any day, before or after it is posted. One picture is enough: the app makes the square and the wide sizes from it.
function SharePictures({ base }: { base: string }) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<PictureRow[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => api.get<{ days: PictureRow[] }>(`${base}/images`).then((r) => setRows(r.days)).catch(() => setError(t('dailyRecords.failed')));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base]);

  async function upload(id: string, file: File | undefined) {
    if (!file) return;
    setBusy(id);
    setError(null);
    try {
      const small = await shrinkPhoto(file);
      if (!/^image\/(jpeg|png|webp)$/.test(small.type)) throw new Error(t('dailyRecords.picture_type'));
      await api.put(`${base}/${id}/image`, { image: await readAsDataUrl(small) });
      await load();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : t('dailyRecords.picture_failed'));
    } finally {
      setBusy(null);
    }
  }

  async function reset(id: string) {
    setBusy(id);
    setError(null);
    try {
      await api.delete(`${base}/${id}/image`);
      await load();
    } catch {
      setError(t('dailyRecords.picture_failed'));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-2" data-testid="daily-pictures">
      <p className="text-sm text-slate-600">{t('dailyRecords.pictures_hint')}</p>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {rows?.map((d) => (
        <div key={d.id} className="card flex items-center gap-3" data-testid={`daily-picture-${d.dayNumber}`}>
          <img src={`/${d.images.square}`} alt="" className="h-20 w-20 flex-none rounded-lg object-cover" />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="truncate text-sm font-semibold text-brand-900">{t('daily.card_kicker', { day: d.dayNumber })}: {d.hookTitle}</p>
            <p className="text-xs text-slate-500">{d.dateLine} · {d.images.custom ? t('dailyRecords.picture_yours') : t('dailyRecords.picture_ready')}</p>
            <div className="flex flex-wrap gap-2">
              <label className={`btn-secondary cursor-pointer text-xs ${busy === d.id ? 'pointer-events-none opacity-60' : ''}`}>
                {busy === d.id ? t('dailyRecords.picture_saving') : t('dailyRecords.picture_change')}
                <input type="file" accept="image/*" className="hidden" onChange={(e) => void upload(d.id, e.target.files?.[0])} data-testid={`daily-picture-file-${d.dayNumber}`} />
              </label>
              {d.images.custom && (
                <button type="button" className="text-xs font-medium text-brand-700 underline" disabled={busy === d.id} onClick={() => void reset(d.id)} data-testid={`daily-picture-reset-${d.dayNumber}`}>
                  {t('dailyRecords.picture_reset')}
                </button>
              )}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/** The central admin's own short list of reward teachers: pick from the teachers who practise, or add any member. Only they can be named for a day. */
function RewardTeachersList({ base }: { base: string }) {
  const { t } = useTranslation();
  const [data, setData] = useState<RewardTeachers | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => api.get<RewardTeachers>(`${base}/teachers`).then(setData).catch(() => setError(t('dailyTeachers.failed')));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base]);
  async function add(personId: string) {
    setError(null);
    try {
      setData(await api.post<RewardTeachers>(`${base}/teachers`, { personId }));
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : t('dailyTeachers.failed'));
    }
  }
  async function remove(personId: string) {
    setError(null);
    try {
      setData(await api.delete<RewardTeachers>(`${base}/teachers/${personId}`));
    } catch {
      setError(t('dailyTeachers.failed'));
    }
  }
  return (
    <div className="space-y-3" data-testid="reward-teachers">
      <div className="card space-y-2">
        <h3 className="font-semibold text-brand-900">{t('dailyTeachers.title')}</h3>
        <p className="text-xs text-slate-500">{t('dailyTeachers.hint')}</p>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {data && data.teachers.length === 0 && <p className="text-sm text-slate-600">{t('dailyTeachers.none')}</p>}
        <ul className="divide-y divide-slate-100">
          {data?.teachers.map((tc) => (
            <li key={tc.personId} className="flex items-center justify-between gap-2 py-2 text-sm">
              <span className="font-medium text-slate-800">{tc.name}</span>
              <button type="button" className="text-xs text-slate-500 underline" onClick={() => void remove(tc.personId)} data-testid={`reward-teacher-remove-${tc.personId}`}>{t('dailyTeachers.remove')}</button>
            </li>
          ))}
        </ul>
      </div>
      {data && data.candidates.length > 0 && (
        <div className="card space-y-2">
          <h3 className="font-semibold text-brand-900">{t('dailyTeachers.from_list')}</h3>
          <p className="text-xs text-slate-500">{t('dailyTeachers.from_list_hint')}</p>
          <ul className="divide-y divide-slate-100">
            {data.candidates.map((c) => (
              <li key={c.personId} className="flex items-center justify-between gap-2 py-2 text-sm">
                <span className="text-slate-800">{c.name}</span>
                <button type="button" className="btn-secondary px-3 py-1 text-xs" onClick={() => void add(c.personId)} data-testid={`reward-teacher-add-${c.personId}`}>{t('dailyTeachers.add')}</button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="card space-y-2">
        <h3 className="font-semibold text-brand-900">{t('dailyTeachers.add_member')}</h3>
        <SearchPicker
          placeholder={t('dailyTeachers.search') ?? ''}
          searchPath={`${base}/people?search=`}
          renderLabel={(p) => p.name}
          actionLabel={t('dailyTeachers.add')}
          searchButtonLabel={t('dailyTeachers.search_button')}
          onPick={(p) => void add(p.personId)}
        />
      </div>
    </div>
  );
}

/**
 * On a day's record: who is named as the teacher, and the two taps. Naming pays nothing; "Taught" moves the day's reward from the
 * author to the named reward teacher (while the day's token block is open); "Did not teach" keeps it the author's.
 */
function DayTeacherBox({ base, dayId, teacher, postedAt, onChanged }: { base: string; dayId: string; teacher: DayTeacher | null; postedAt: string | null; onChanged: (t: DayTeacher) => void }) {
  const { t } = useTranslation();
  const [teachers, setTeachers] = useState<{ personId: string; name: string }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get<RewardTeachers>(`${base}/teachers`).then((r) => setTeachers(r.teachers)).catch(() => setTeachers([]));
  }, [base]);
  if (!postedAt) return null;
  async function run(call: () => Promise<DayTeacher>) {
    setBusy(true);
    setError(null);
    try {
      onChanged(await call());
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : t('dailyTeachers.failed'));
    } finally {
      setBusy(false);
    }
  }
  const named = teacher?.named?.personId ?? '';
  const taught = teacher?.decision === 'TAUGHT';
  return (
    <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50/60 p-3" data-testid="day-teacher-box">
      <p className="text-sm font-semibold text-amber-900">🎙 {t('dailyTeachers.day_title')}</p>
      <p className="text-xs text-slate-600">
        {teacher?.rewardOwner ? t('dailyTeachers.owner', { name: teacher.rewardOwner.name, amount: tokenText(teacher.rewardAmount ?? 0) }) : t('dailyTeachers.no_reward')}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <select className="input w-auto py-1 text-sm" value={named} disabled={busy || taught} aria-label={t('dailyTeachers.name_label') ?? ''} onChange={(e) => void run(() => api.put<DayTeacher>(`${base}/${dayId}/teacher`, { personId: e.target.value || null }))} data-testid="day-teacher-select">
          <option value="">{t('dailyTeachers.nobody')}</option>
          {(teachers ?? []).map((tc) => (
            <option key={tc.personId} value={tc.personId}>{tc.name}</option>
          ))}
        </select>
        <button type="button" className="btn-primary px-3 py-1 text-sm" disabled={busy || !named || taught || Boolean(teacher?.blockClosed)} onClick={() => void run(() => api.post<DayTeacher>(`${base}/${dayId}/teacher-decision`, { decision: 'TAUGHT' }))} data-testid="day-teacher-taught">{t('dailyTeachers.taught')}</button>
        <button type="button" className="btn-secondary px-3 py-1 text-sm" disabled={busy || !taught || Boolean(teacher?.blockClosed)} onClick={() => void run(() => api.post<DayTeacher>(`${base}/${dayId}/teacher-decision`, { decision: 'NOT_TAUGHT' }))} data-testid="day-teacher-not-taught">{t('dailyTeachers.not_taught')}</button>
      </div>
      {taught && <p className="text-xs font-semibold text-green-800">✓ {t('dailyTeachers.confirmed', { name: teacher?.named?.name ?? '' })}</p>}
      {teacher?.blockClosed && <p className="text-xs text-slate-600">{t('dailyTeachers.closed')}</p>}
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
    </div>
  );
}
