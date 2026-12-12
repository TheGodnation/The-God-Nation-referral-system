import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';
import { cachedGet } from '../../lib/cachedGet';
import { useMemberAuth } from '../../lib/MemberAuthContext';
import { useStoreApp } from '../../lib/storeApp';
import { Avatar } from '../Avatar';
import { BookCover } from './BookCover';
import { AskToContinue, PayNowNote, waitingBook } from './NextBookChoice';
import { programmeTotal, useTr, type SchoolBook, type SchoolSummary } from './schoolBits';

// "My study" (decided by the founder on 12 December 2026): one card at the top of Learn that always says what to do now, with one
// big button. A new person starts here and agrees to the conditions on the same page (the founder still receives them and the "yes"
// in his chat, to follow up); someone studying is told to continue reading, to take the exam, to open the next book, or that a
// payment is being checked. Under it: the leader who walks with them, and every book in a short list.

export type StudyStep =
  | { kind: 'start'; first: SchoolBook | null }
  | { kind: 'approval' }
  | { kind: 'paused' }
  | { kind: 'read'; book: SchoolBook }
  | { kind: 'exam'; book: SchoolBook }
  | { kind: 'retake'; book: SchoolBook }
  | { kind: 'next'; next: SchoolBook }
  | { kind: 'checking'; next: SchoolBook }
  | { kind: 'done' };

/** What the person should do now. `pending`: the conditions were sent and not answered yet (or never sent). */
export function studyStep(summary: SchoolSummary, pending: boolean): StudyStep {
  const books = [...summary.books].sort((a, b) => a.trainingOrder - b.trainingOrder);
  if (summary.enrollment === 'REVOKED') return { kind: 'paused' };
  if (summary.enrollment === 'NONE' || (summary.enrollment === 'REQUESTED' && pending)) return { kind: 'start', first: books[0] ?? null };
  if (summary.enrollment === 'REQUESTED') return { kind: 'approval' };
  const current = books.find((b) => b.unlocked && !b.exam?.passed && !b.credited);
  if (current) {
    const block = current.exam?.block;
    if (current.exam && (block === 'NEEDS_RETAKE' || block === 'RETAKE_DECLINED' || block === 'RETAKE_REQUESTED')) return { kind: 'retake', book: current };
    const pages = current.pageCount ?? 0;
    if (current.exam && pages > 0 && (current.lastPage ?? 0) >= pages) return { kind: 'exam', book: current };
    return { kind: 'read', book: current };
  }
  const next = waitingBook(summary);
  if (next) {
    const checking = books.some((b) => b.unlocked && (b.payment === 'CLAIMED' || b.payment === 'PENDING'));
    return checking ? { kind: 'checking', next } : { kind: 'next', next };
  }
  return { kind: 'done' };
}

const Tag = ({ children, tone = 'gold' }: { children: React.ReactNode; tone?: 'gold' | 'blue' | 'green' }) => (
  <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-black uppercase tracking-wide ${tone === 'gold' ? 'bg-gold-400 text-brand-950' : tone === 'green' ? 'bg-emerald-600 text-white' : 'bg-brand-100 text-brand-800'}`}>{children}</span>
);

const bigButton = 'block w-full rounded-2xl px-5 py-3.5 text-center text-[18px] font-black no-underline shadow-md disabled:opacity-60';

/** The three pictures: read, exam, next book. */
export function StudyPictures() {
  const { t } = useTranslation();
  const items: [string, string][] = [
    ['📖', t('study.pic_read')],
    ['✍️', t('study.pic_exam')],
    ['🔓', t('study.pic_next')],
  ];
  return (
    <div className="grid grid-cols-3 gap-2" data-testid="study-pictures">
      {items.map(([icon, label], i) => (
        <div key={label} className="rounded-2xl bg-white px-1 py-2.5 text-center shadow-[0_4px_12px_rgba(15,34,96,0.06)]">
          <span className="mx-auto mb-1 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-brand-900 text-[10.5px] font-black text-gold-400">{i + 1}</span>
          <b className="block text-[24px] leading-tight">{icon}</b>
          <span className="text-[12px] font-extrabold leading-tight text-brand-900">{label}</span>
        </div>
      ))}
    </div>
  );
}

/** "Before you begin": the conditions in three short lines, and "Yes, I agree. Open Book 1". */
function BeforeYouBegin({ summary, onClose, onDone }: { summary: SchoolSummary; onClose: () => void; onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const store = useStoreApp();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const total = programmeTotal(summary) || 16;
  const price = (summary.price ?? 1200).toLocaleString(i18n.language.startsWith('fr') ? 'fr-FR' : 'en-GB');
  const first = [...summary.books].sort((a, b) => a.trainingOrder - b.trainingOrder)[0];

  async function agree() {
    setBusy(true);
    setError(null);
    const body = store ? { approval: true } : {};
    try {
      // The conditions go to the founder's chat with this person (once), then their "yes": the founder follows up there.
      await api.post('/api/member/training/begin', body);
      const r = await api.post<{ enrollment: string; opened?: boolean }>('/api/member/training/agree', body);
      onDone();
      if (!store && r.enrollment === 'ACTIVE' && first) navigate(`/member/read/${first.id}`);
      else onClose();
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'NO_LEADER' ? t('learn.begin_failed') : t('study.agree_failed'));
    } finally {
      setBusy(false);
    }
  }

  async function question() {
    setBusy(true);
    try {
      const r = await api.post<{ conversationId: string | null }>('/api/member/training/begin', body());
      if (r.conversationId) navigate(`/member/chats/private/${r.conversationId}`);
    } catch {
      setError(t('learn.begin_failed'));
    } finally {
      setBusy(false);
    }
  }
  const body = () => (store ? { approval: true } : {});

  const lines: [string, string][] = [
    ['📚', t('study.cond_books', { total })],
    ['✍️', t('study.cond_exam')],
    ...(!store ? [['💳', t('study.cond_price', { price })] as [string, string]] : []),
  ];
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center" role="dialog" aria-modal="true" aria-label={t('study.before_title') ?? ''}>
      <button type="button" aria-label={t('gathering.close') ?? ''} className="absolute inset-0 bg-slate-900/55" onClick={() => !busy && onClose()} />
      <div className="relative w-full max-w-md rounded-t-[24px] bg-white px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4" data-testid="study-before">
        <h3 className="text-center text-[21px] font-black text-brand-900">{t('study.before_title')}</h3>
        <p className="text-center text-[13px] text-slate-500">{t('study.before_sub')}</p>
        <div className="mt-3 space-y-2">
          {lines.map(([icon, text]) => (
            <p key={icon} className="flex items-start gap-2.5 rounded-2xl bg-slate-50 px-3 py-2.5 text-[14.5px] leading-snug text-slate-800">
              <b className="text-[22px] leading-none">{icon}</b>
              <span>{text}</span>
            </p>
          ))}
        </div>
        {error && <p role="alert" className="mt-2 text-center text-sm text-red-700">{error}</p>}
        <button type="button" onClick={() => void agree()} disabled={busy} className={`${bigButton} mt-3 bg-gradient-to-b from-emerald-500 to-emerald-700 text-white`} data-testid="study-agree">
          ✅ {store ? t('study.agree_store') : t('study.agree', { number: first?.trainingOrder ?? 1 })}
        </button>
        <button type="button" onClick={() => void question()} disabled={busy} className="mt-2 block w-full py-1.5 text-center text-[14px] font-bold text-brand-700 underline" data-testid="study-question">
          {t('study.question_first')}
        </button>
      </div>
    </div>
  );
}

/** The one card: what to do now. */
export function StudyNowCard({ summary, pending, chatId, onChanged }: { summary: SchoolSummary; pending: boolean; chatId: string | null; onChanged: () => void }) {
  const { t } = useTranslation();
  const tr = useTr();
  const store = useStoreApp();
  const [sheet, setSheet] = useState(false);
  const step = studyStep(summary, pending);
  const total = programmeTotal(summary) || 16;
  const card = 'rounded-[22px] bg-white p-4 shadow-[0_8px_22px_rgba(15,34,96,0.1)]';
  const cover = (b: SchoolBook) => (
    <span className="w-[62px] shrink-0">
      <BookCover compact number={b.trainingOrder} title={tr(b.titleEn, b.titleFr)} coverUrl={b.coverUrl ?? null} coverUrlFr={b.coverUrlFr ?? null} />
    </span>
  );

  if (step.kind === 'start') {
    const b = step.first;
    return (
      <section className={card} data-testid="study-now" data-step="start">
        <Tag>{t('study.tag_start')}</Tag>
        <div className="mt-2 flex items-center gap-3">
          {b && cover(b)}
          <div className="min-w-0">
            <h2 className="text-[19px] font-black leading-tight text-brand-900">{b ? `${t('learn.book', { number: b.trainingOrder })}: ${tr(b.titleEn, b.titleFr)}` : t('school.title')}</h2>
            <p className="mt-1 text-[13px] leading-snug text-slate-600">{store ? t('study.start_line_store', { total }) : t('study.start_line', { total })}</p>
          </div>
        </div>
        <button type="button" onClick={() => setSheet(true)} className={`${bigButton} mt-3 bg-gradient-to-b from-brand-500 to-brand-700 text-white`} data-testid="study-start">
          ▶ {t('study.start', { number: b?.trainingOrder ?? 1 })}
          <small className="block text-[12px] font-bold opacity-80">{t('study.start_sub')}</small>
        </button>
        {sheet && <BeforeYouBegin summary={summary} onClose={() => setSheet(false)} onDone={onChanged} />}
      </section>
    );
  }

  if (step.kind === 'approval') {
    return (
      <section className={card} data-testid="study-now" data-step="approval">
        <Tag tone="blue">{t('study.tag_waiting')}</Tag>
        <h2 className="mt-2 text-[19px] font-black leading-tight text-brand-900">{t('study.approval_title')}</h2>
        <p className="mt-1 text-[13px] text-slate-600">{t('study.approval_line')}</p>
        {chatId && (
          <Link to={`/member/chats/private/${chatId}`} className={`${bigButton} mt-3 bg-brand-50 text-brand-800 shadow-none`} data-testid="study-chat">
            💬 {t('learn.go_to_chat')}
          </Link>
        )}
      </section>
    );
  }

  if (step.kind === 'paused') {
    return (
      <section className={card} data-testid="study-now" data-step="paused">
        <p className="font-semibold text-amber-800">{t('learn.training_stopped')}</p>
      </section>
    );
  }

  if (step.kind === 'read') {
    const b = step.book;
    const pages = b.pageCount ?? 0;
    const at = b.lastPage ?? 0;
    const pct = pages > 0 ? Math.min(100, Math.round((at / pages) * 100)) : 0;
    return (
      <section className={card} data-testid="study-now" data-step="read">
        <Tag>{t('study.tag_now')}</Tag>
        <div className="mt-2 flex items-center gap-3">
          {cover(b)}
          <div className="min-w-0 flex-1">
            <h2 className="text-[19px] font-black leading-tight text-brand-900">{at > 1 ? t('study.continue_book', { number: b.trainingOrder }) : t('study.read_book', { number: b.trainingOrder })}</h2>
            <p className="text-[13px] text-slate-600">{at > 1 && pages > 0 ? t('study.page_of', { page: at, count: pages }) : tr(b.titleEn, b.titleFr)}</p>
            {at > 1 && pages > 0 && (
              <span className="mt-1.5 block h-2 rounded-full bg-slate-200" aria-hidden="true">
                <i className="block h-2 rounded-full bg-gold-400" style={{ width: `${pct}%` }} />
              </span>
            )}
          </div>
        </div>
        <Link to={b.canRead ? `/member/read/${b.id}` : `/member/school/${b.id}`} className={`${bigButton} mt-3 bg-gradient-to-b from-brand-500 to-brand-700 text-white`} data-testid="study-go">
          📖 {at > 1 ? t('study.continue_reading') : t('study.start_reading')}
        </Link>
      </section>
    );
  }

  if (step.kind === 'exam') {
    const b = step.book;
    return (
      <section className={card} data-testid="study-now" data-step="exam">
        <Tag>{t('study.tag_now')}</Tag>
        <h2 className="mt-2 text-[20px] font-black leading-tight text-brand-900">{t('study.exam_title', { number: b.trainingOrder })}</h2>
        <p className="text-[13px] text-slate-600">{t('study.exam_line', { mark: b.exam?.passMark ?? 70 })}</p>
        <Link to={`/member/assessments/${b.exam!.id}`} className={`${bigButton} mt-3 bg-gold-400 text-brand-950`} data-testid="study-go">
          ✍️ {t('study.exam_start')}
        </Link>
        <Link to={`/member/read/${b.id}`} className="mt-2 block text-center text-[13.5px] font-bold text-brand-700 underline">{t('study.read_again')}</Link>
      </section>
    );
  }

  if (step.kind === 'retake') {
    const b = step.book;
    return (
      <section className={card} data-testid="study-now" data-step="retake">
        <Tag tone="blue">{t('study.tag_now')}</Tag>
        <h2 className="mt-2 text-[19px] font-black leading-tight text-brand-900">{t('study.retake_title', { number: b.trainingOrder })}</h2>
        <p className="text-[13px] text-slate-600">{b.exam?.block === 'RETAKE_REQUESTED' ? t('learn.exam_retake_requested') : t('study.retake_line', { mark: b.exam?.passMark ?? 70 })}</p>
        <Link to={`/member/read/${b.id}`} className={`${bigButton} mt-3 bg-gradient-to-b from-brand-500 to-brand-700 text-white`} data-testid="study-go">
          📖 {t('study.read_again')}
        </Link>
        {b.exam && b.exam.block !== 'RETAKE_REQUESTED' && (
          <Link to={`/member/assessments/${b.exam.id}`} className="mt-2 block text-center text-[13.5px] font-bold text-brand-700 underline">{t('study.ask_retake')}</Link>
        )}
      </section>
    );
  }

  if (step.kind === 'checking') {
    return (
      <section className={card} data-testid="study-now" data-step="checking">
        <Tag tone="blue">{t('study.tag_waiting')}</Tag>
        <h2 className="mt-2 text-[19px] font-black leading-tight text-brand-900">{t('study.checking_title')}</h2>
        <p className="text-[13px] text-slate-600">{t('study.checking_line', { number: step.next.trainingOrder })}</p>
        <ol className="mt-2 flex gap-1.5 text-[11.5px] font-bold" aria-label={t('study.checking_title') ?? ''}>
          <li className="flex-1 rounded-lg bg-emerald-50 px-2 py-1 text-emerald-800">1 · {t('study.check_paid')} ✓</li>
          <li className="flex-1 rounded-lg bg-brand-50 px-2 py-1 text-brand-800">2 · {t('study.check_checking')}</li>
          <li className="flex-1 rounded-lg bg-slate-100 px-2 py-1 text-slate-600">3 · {t('study.check_opens', { number: step.next.trainingOrder })}</li>
        </ol>
      </section>
    );
  }

  if (step.kind === 'next') {
    const next = step.next;
    const passed = [...summary.books].filter((b) => b.exam?.passed).sort((a, b) => b.trainingOrder - a.trainingOrder)[0];
    return (
      <section className="space-y-2.5" data-testid="study-now" data-step="next">
        <div className={`${card} text-center`}>
          <p className="text-[38px] leading-none">🎉</p>
          <h2 className="mt-1 text-[20px] font-black leading-tight text-brand-900">{passed ? t('study.passed_title', { number: passed.trainingOrder }) : t('next.title', { number: next.trainingOrder })}</h2>
          <p className="text-[13px] text-slate-600">
            {passed?.exam?.bestPercentage != null ? `${t('study.score', { score: Math.round(passed.exam.bestPercentage) })} · ` : ''}
            {t('study.waiting_for_you', { number: next.trainingOrder })}
          </p>
        </div>
        {!store && (
          <>
            <Link to="/member/school?pay=1" className="block rounded-2xl border-2 border-brand-600 bg-brand-50 p-3 no-underline" data-testid="pay-now-continue">
              <b className="block text-[15.5px] text-brand-900">💳 {t('study.pay_open', { number: next.trainingOrder })}</b>
              <PayNowNote summary={summary} next={next} />
            </Link>
            <div className="rounded-2xl border-2 border-slate-200 bg-white p-3">
              <AskToContinue summary={summary} next={next} onDone={onChanged} />
            </div>
          </>
        )}
      </section>
    );
  }

  return (
    <section className={`${card} text-center`} data-testid="study-now" data-step="done">
      <p className="text-[38px] leading-none">🎓</p>
      <h2 className="mt-1 text-[19px] font-black leading-tight text-brand-900">{summary.books.length < total ? t('study.done_for_now') : t('study.done_all')}</h2>
      <Link to="/member/school" className={`${bigButton} mt-3 bg-gradient-to-b from-brand-500 to-brand-700 text-white`} data-testid="study-go">
        {t('school.open')}
      </Link>
    </section>
  );
}

/** The leader who walks with the person (when one has been given to them), with a way to write. */
export function MyLeaderCard() {
  const { t } = useTranslation();
  const [leader, setLeader] = useState<{ personId: string; name: string; photoUrl: string | null } | null>(null);
  useEffect(() => {
    let alive = true;
    api
      .get<{ leader: { personId: string; name: string; photoUrl: string | null } | null }>('/api/member/my-leader')
      .then((r) => alive && setLeader(r?.leader ?? null))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  if (!leader) return null;
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-white px-3 py-2.5 shadow-[0_4px_12px_rgba(15,34,96,0.06)]" data-testid="study-leader">
      <Avatar name={leader.name} photoUrl={leader.photoUrl} size={40} personId={leader.personId} />
      <span className="min-w-0 flex-1">
        <b className="block truncate text-[14px] text-brand-900">{leader.name}</b>
        <span className="text-[12px] text-slate-500">{t('study.your_leader')}</span>
      </span>
      <Link to={`/member/people/${leader.personId}`} className="rounded-full bg-brand-50 px-3 py-1.5 text-[12.5px] font-extrabold text-brand-700 no-underline">
        💬 {t('study.write')}
      </Link>
    </div>
  );
}

/** Every book in a short list: ✓ passed, the one now, 🔒 later. */
export function BookLadder({ summary }: { summary: SchoolSummary }) {
  const { t } = useTranslation();
  const tr = useTr();
  const books = [...summary.books].sort((a, b) => a.trainingOrder - b.trainingOrder);
  // Before the training starts, Book 1 is the one that opens first.
  const nowId = books.find((b) => b.unlocked && !b.exam?.passed && !b.credited)?.id ?? (summary.enrollment !== 'ACTIVE' ? books[0]?.id : undefined);
  return (
    <ol className="divide-y divide-slate-100 rounded-2xl bg-white px-3 shadow-[0_4px_12px_rgba(15,34,96,0.06)]" data-testid="study-ladder">
      {books.map((b) => {
        const done = Boolean(b.exam?.passed || b.credited);
        const now = b.id === nowId;
        const line = done
          ? b.credited
            ? t('learn.credited_whatsapp')
            : t('learn.passed_with', { score: Math.round(b.exam?.bestPercentage ?? 0) })
          : now
          ? b.unlocked
            ? t('study.ladder_now')
            : t('learn.badge_first')
          : b.unlocked
          ? t('school.open_for_you')
          : b.lockedBecause === 'PAYMENT'
          ? t('learn.locked_payment', { number: b.trainingOrder - 1 })
          : b.lockedBecause === 'PREVIOUS_EXAM'
          ? t('learn.locked_exam', { number: b.trainingOrder - 1 })
          : t('study.ladder_later');
        return (
          <li key={b.id}>
            <Link to={`/member/school/${b.id}`} className="flex items-center gap-2.5 py-2 no-underline" data-testid={`learn-book-${b.trainingOrder}`}>
              <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[12.5px] font-black ${done ? 'bg-emerald-600 text-white' : now ? 'bg-gold-400 text-brand-950' : 'bg-slate-200 text-slate-600'}`}>
                {done ? '✓' : now || b.unlocked ? b.trainingOrder : '🔒'}
              </span>
              <span className="min-w-0">
                <b className="block truncate text-[13.5px] text-brand-900">
                  {t('learn.book', { number: b.trainingOrder })} · {tr(b.titleEn, b.titleFr)}
                </b>
                <span className="text-[12px] text-slate-500">{line}</span>
              </span>
            </Link>
          </li>
        );
      })}
    </ol>
  );
}

/** On Home: "Continue Book 1 · page 34 of 120" (or "take the exam"), one tap back into the study. Nothing for anyone else. */
export function ContinueStudy() {
  const { t } = useTranslation();
  const tr = useTr();
  const { member } = useMemberAuth();
  const [summary, setSummary] = useState<SchoolSummary | null>(null);
  useEffect(() => {
    let alive = true;
    cachedGet<{ training?: SchoolSummary }>('/api/member/exam-world', `exam-world:${member?.personId ?? ''}`)
      .then((r) => alive && setSummary(r.data?.training ?? null))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [member?.personId]);
  if (!summary || summary.enrollment !== 'ACTIVE') return null;
  const step = studyStep(summary, false);
  if (step.kind !== 'read' && step.kind !== 'exam') return null;
  const b = step.book;
  const pages = b.pageCount ?? 0;
  const at = b.lastPage ?? 0;
  const to = step.kind === 'exam' ? `/member/assessments/${b.exam!.id}` : b.canRead ? `/member/read/${b.id}` : `/member/school/${b.id}`;
  return (
    <div className="px-4 sm:px-0">
      <Link to={to} className="flex items-center gap-3 rounded-2xl bg-white p-3 no-underline shadow-[0_6px_16px_rgba(15,34,96,0.08)]" data-testid="home-continue-study">
        <span className="w-[42px] shrink-0">
          <BookCover compact number={b.trainingOrder} title={tr(b.titleEn, b.titleFr)} coverUrl={b.coverUrl ?? null} coverUrlFr={b.coverUrlFr ?? null} />
        </span>
        <span className="min-w-0 flex-1">
          <b className="block truncate text-[14.5px] text-brand-900">{step.kind === 'exam' ? t('study.home_exam', { number: b.trainingOrder }) : t('study.home_continue', { number: b.trainingOrder })}</b>
          <span className="block truncate text-[12px] text-slate-500">
            {step.kind === 'read' && at > 1 && pages > 0 ? `${t('study.page_of', { page: at, count: pages })} · ${Math.round((at / pages) * 100)}%` : tr(b.titleEn, b.titleFr)}
          </span>
        </span>
        <span className="shrink-0 rounded-full bg-brand-700 px-3 py-1.5 text-[12.5px] font-black text-white">{t('study.home_open')} ›</span>
      </Link>
    </div>
  );
}
