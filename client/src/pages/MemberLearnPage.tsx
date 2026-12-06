import { useEffect, useState } from 'react';
import { useTokenRates } from '../lib/useTokenRates';
import { TokenText } from '../components/TokenText';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { BookCover } from '../components/learn/BookCover';
import { useBeginTraining } from '../components/learn/useBeginTraining';
import { SchoolSummary, programmeTotal } from '../components/learn/schoolBits';
import { NotificationBell } from '../components/NotificationBell';
import { MemberNav } from '../components/member/MemberNav';
import { api } from '../lib/api';
import { cachedGet } from '../lib/cachedGet';
import { useStoreApp } from '../lib/storeApp';
import { useMemberAuth } from '../lib/MemberAuthContext';

interface WeeklyExam {
  id: string;
  weekNumber: number;
  titleEn: string;
  titleFr: string | null;
  passMark: number;
  open: boolean;
  // When this exam opens (the Dominion Clinic rhythm).
  opensAt?: string;
  firstScore: number | null;
  firstPassed: boolean | null;
  tries: number;
}

interface DevotionalRow {
  id: string;
  titleEn: string;
  titleFr: string | null;
  descriptionEn: string | null;
  descriptionFr: string | null;
  startDate: string;
  endDate: string;
  bookId: string | null;
  // Whether the monthly book was sent to this member (older servers: assume yes).
  bookSent?: boolean;
  iGaveOffering: boolean;
  exams: WeeklyExam[];
}

interface ExamWorld {
  offering?: { instructionsEn: string | null; instructionsFr: string | null };
  devotionals: DevotionalRow[];
  training: SchoolSummary;
}

// The free-will offering for the month's book: the ministry's numbers, then the way to the Support page, where the member writes
// to a representative after giving (the representative confirms once they have received it).
function OfferingBox({ instructions }: { instructions: string | null }) {
  const { t } = useTranslation();
  const store = useStoreApp();
  if (!instructions || store) return null;
  return (
    <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
      <p className="font-semibold">🙏 {t('learn.offering_title')}</p>
      <p className="mt-1 whitespace-pre-wrap">{instructions}</p>
      <p className="mt-1 text-xs text-amber-800">{t('learn.offering_optional')}</p>
      <Link to="/member/give" className="mt-2 inline-block font-semibold underline" data-testid="learn-offering-support">
        {t('learn.offering_after')}
      </Link>
    </div>
  );
}

// "Learn" for members: the front door of The God Nation Media & Leadership Academy. It shows the books, what they cost, how the
// studies go, and one big button. "Begin your training" opens a private chat with the founder, where the conditions arrive; when the
// person taps "Yes, I agree" there, the first book opens at once. Below it, the Dominion Clinic (the monthly book and weekly exams).
export function MemberLearnPage() {
  const { t, i18n } = useTranslation();
  const isFr = i18n.language.startsWith('fr');
  const { member } = useMemberAuth();
  const [data, setData] = useState<ExamWorld | null>(null);
  const [error, setError] = useState<string | null>(null);
  // True when there is no internet and what is shown is the last copy kept on this phone.
  const [fromCache, setFromCache] = useState(false);
  const [clinicOpen, setClinicOpen] = useState(false);
  // Someone who began and has not yet answered the conditions: the chat to go back to.
  const [waitingChat, setWaitingChat] = useState<string | null>(null);
  const store = useStoreApp();
  const bookReward = useTokenRates().book.toLocaleString();

  function load() {
    cachedGet<ExamWorld>('/api/member/exam-world', `exam-world:${member?.personId ?? ''}`)
      .then((r) => {
        setData(r.data);
        setFromCache(r.fromCache);
        setError(null);
        if (!r.fromCache && r.data.training?.enrollment === 'REQUESTED') {
          api
            .get<{ pending: boolean; conversationId: string | null }>('/api/member/training/agreement')
            .then((a) => setWaitingChat(a.pending ? a.conversationId : null))
            .catch(() => setWaitingChat(null));
        }
      })
      .catch(() => setError(t('learn.load_failed')));
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, []);

  const beginning = useBeginTraining(load);

  const tr = (en: string, fr: string | null) => (isFr ? fr || en : en);
  // A saved or older answer may have no "offering" part: the page must still open.
  const offering = data?.offering;
  const instructions = offering ? (isFr ? offering.instructionsFr || offering.instructionsEn : offering.instructionsEn) : null;
  const training = data?.training;
  const total = training ? programmeTotal(training) || training.books.length : 0;
  const price = (training?.price ?? 1200).toLocaleString(isFr ? 'fr-FR' : 'en-GB');
  const steps = [
    { n: 1, title: t('learn.s1_title'), text: t('learn.s1_text') },
    { n: 2, title: t('learn.s2_title'), text: t(store ? 'learn.s2_text_store' : 'learn.s2_text') },
    { n: 3, title: t('learn.s3_title'), text: t('learn.s3_text') },
    { n: 4, title: t('learn.s4_title'), text: t('learn.s4_text', { total }) },
  ];

  return (
    <PageShell minimal>
      <section className="mx-auto max-w-2xl pb-8">
        {/* The academy's banner: deep blue, the logo, the name, and one line about how it works. */}
        <header className="relative overflow-hidden rounded-b-[32px] bg-gradient-to-br from-brand-900 via-brand-800 to-brand-600 px-5 pb-6 pt-4 text-white" data-testid="learn-hero">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-[11.5px] font-bold uppercase tracking-[0.22em] text-gold-400">
              <img src="/icons/icon-192.png" alt="" className="h-[34px] w-[34px] rounded-lg ring-[1.5px] ring-gold-400/70" />
            </span>
            <NotificationBell />
          </div>
          <div className="mb-2 mt-4 h-0.5 w-11 rounded bg-gold-400" aria-hidden="true" />
          <h1 className="font-serif text-[29px] font-bold leading-[1.08]">{t('school.title')}</h1>
          <p className="mt-1.5 text-[13px] font-extrabold uppercase tracking-[0.2em] text-gold-400">{t('learn.hero_tag')}</p>
          <p className="mt-2 text-[15px] leading-snug text-brand-100">{t('learn.hero_line', { total: total || 16 })}</p>
        </header>

        <div className="px-4">
          {fromCache && <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">📶 {t('school.offline_saved')}</p>}
          {error && <p className="mt-4 text-sm text-red-700">{error}</p>}
          {!data && !error && <p className="mt-6 text-center text-slate-400">{t('learn.loading')}</p>}

          {data && training && (
            <div className="space-y-6 pt-5">
              <div data-testid="learn-school" className="space-y-6">
                {/* 1. The books, side by side: open ones are marked, the rest show a lock. */}
                <section aria-labelledby="learn-books-h">
                  <h2 id="learn-books-h" className="font-serif text-[22px] font-bold text-brand-900">{t('learn.books_heading')}</h2>
                  <p className="text-sm text-slate-500">{t('learn.books_sub')}</p>
                  {/* Each book paid for and finished earns King's Tokens (the founder, 6 December 2026). Not in the Play Store app (no payments there). */}
                  {!store && (
                    <p className="mt-1.5 rounded-lg bg-amber-50 px-3 py-1.5 text-[13px] font-semibold text-amber-900" data-testid="learn-book-reward">
                      👑 <TokenText text={t('learn.book_reward', { n: bookReward })} />
                    </p>
                  )}
                  <ul className="-mx-4 mt-3 flex gap-3 overflow-x-auto px-4 pb-2" data-testid="learn-books">
                    {training.books.map((b) => (
                      <li key={b.id} className="w-[112px] shrink-0">
                        <Link to={`/member/school/${b.id}`} className="block no-underline" data-testid={`learn-book-${b.trainingOrder}`}>
                          <span className="relative block">
                            <BookCover number={b.trainingOrder} title={tr(b.titleEn, b.titleFr)} coverUrl={b.coverUrl ?? null} coverUrlFr={b.coverUrlFr ?? null} className="rounded-xl" />
                            <span
                              className={`absolute right-1.5 top-1.5 rounded-full px-2 py-0.5 text-[11px] font-extrabold ${b.unlocked ? 'bg-emerald-600 text-white' : b.trainingOrder === 1 ? 'bg-gold-400 text-brand-950' : 'bg-brand-950/70 text-white'}`}
                            >
                              {b.unlocked ? t('learn.badge_open') : b.trainingOrder === 1 ? t('learn.badge_first') : '🔒'}
                            </span>
                          </span>
                          <span className="mt-1.5 block text-[13px] font-extrabold leading-tight text-brand-900">{t('learn.book', { number: b.trainingOrder })}</span>
                          <span className="line-clamp-2 block text-[12.5px] leading-tight text-slate-600">{tr(b.titleEn, b.titleFr)}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>

                {/* 2. The price, in the open (not in the Play Store app, which shows none). */}
                {!store && (
                  <section className="flex items-center gap-3 rounded-2xl bg-white p-4 shadow-[0_8px_22px_rgba(15,34,96,0.08)]" data-testid="learn-price">
                    <span className="font-serif text-[26px] font-extrabold leading-none text-brand-900">
                      {price}
                      <span className="block text-[22px]">FCFA</span>
                    </span>
                    <b className="text-[17px] text-slate-700">{t('learn.price_per_book')}</b>
                  </section>
                )}

                {/* 3. How the studies go, in four steps. */}
                <section aria-labelledby="learn-how-h">
                  <h2 id="learn-how-h" className="font-serif text-[22px] font-bold text-brand-900">{t('learn.how_heading')}</h2>
                  <p className="text-sm text-slate-500">{t('learn.how_sub')}</p>
                  <ol className="mt-3 divide-y divide-slate-100 rounded-2xl bg-white px-4 shadow-[0_8px_22px_rgba(15,34,96,0.08)]" data-testid="learn-steps">
                    {steps.map((st) => (
                      <li key={st.n} className="flex gap-3 py-3.5">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-900 text-base font-extrabold text-gold-400">{st.n}</span>
                        <span className="min-w-0">
                          <b className="block text-[16px] text-brand-900">{st.title}</b>
                          <span className="text-[14.5px] leading-snug text-slate-600">{st.text}</span>
                        </span>
                      </li>
                    ))}
                  </ol>
                </section>

                {/* 4. The one button, by where the person stands. */}
                {training.enrollment === 'NONE' && (
                  <div className="space-y-3">
                    <p className="text-center text-[14.5px] leading-snug text-slate-700" data-testid="learn-chat-line">{t('learn.chat_line')}</p>
                    <button
                      type="button"
                      onClick={() => void beginning.begin()}
                      disabled={beginning.busy}
                      className="block w-full rounded-2xl bg-gradient-to-b from-brand-500 to-brand-700 px-5 py-4 text-center text-[19px] font-extrabold text-white shadow-lg disabled:opacity-60"
                      data-testid="learn-begin"
                    >
                      {t('learn.begin_cta')} ›
                    </button>
                    {beginning.error && <p role="alert" className="text-sm text-red-700">{beginning.error}</p>}
                    <Link to="/member/school" className="block text-center text-[15px] font-semibold text-brand-700 underline" data-testid="learn-details">
                      {t('learn.details_link')}
                    </Link>
                  </div>
                )}
                {training.enrollment === 'REQUESTED' && (
                  <div className="rounded-2xl border-2 border-brand-200 bg-white p-4 text-center" data-testid="learn-requested">
                    {waitingChat ? (
                      <>
                        <p className="font-semibold text-brand-900">{t('learn.waiting_answer')}</p>
                        <Link to={`/member/chats/private/${waitingChat}`} className="btn-primary mt-3 block px-6 py-3 text-center text-lg no-underline" data-testid="learn-continue-chat">
                          {t('learn.go_to_chat')}
                        </Link>
                      </>
                    ) : (
                      <>
                        <p className="font-semibold text-brand-900">{t('learn.waiting_approval')}</p>
                        <button type="button" onClick={() => void beginning.begin()} className="mt-2 text-sm font-semibold text-brand-700 underline" data-testid="learn-open-chat">
                          {t('learn.go_to_chat')}
                        </button>
                      </>
                    )}
                  </div>
                )}
                {training.enrollment === 'ACTIVE' && (
                  <div className="space-y-2">
                    <p className="font-semibold text-brand-900" data-testid="learn-progress">{t('school.progress', { passed: training.books.filter((b) => b.exam?.passed).length, total })}</p>
                    <Link to="/member/school" className="btn-primary block px-6 py-3 text-center text-lg no-underline" data-testid="learn-school-open">{t('school.open')}</Link>
                  </div>
                )}
                {training.enrollment === 'REVOKED' && <p className="font-medium text-amber-800">{t('learn.training_stopped')}</p>}
              </div>

              {/* 5. The Dominion Clinic: its own heading, a few words, and two buttons; the monthly exams a tap away. */}
              <section className="space-y-3 rounded-3xl border-2 border-gold-400/70 bg-amber-50/60 p-4" data-testid="learn-clinic">
                <h2 className="font-serif text-[21px] font-bold text-brand-900">📖 {t('learn.devotional_heading')}</h2>
                <p className="text-slate-700"><TokenText text={t('learn.clinic_intro')} /></p>
                {data.devotionals[0] && <p className="text-sm font-medium text-slate-600">{tr(data.devotionals[0].titleEn, data.devotionals[0].titleFr)}</p>}
                <div className="grid grid-cols-2 gap-2">
                  <Link to="/member/daily" className="btn-primary px-3 py-2 text-center no-underline" data-testid="learn-clinic-today">{t('learn.clinic_today')}</Link>
                  {data.devotionals[0]?.bookId && data.devotionals[0].bookSent !== false ? (
                    <Link to={`/member/read/${data.devotionals[0].bookId}`} className="btn-secondary px-3 py-2 text-center no-underline">{t('learn.clinic_book')}</Link>
                  ) : (
                    <span className="rounded-lg bg-white/70 px-3 py-2 text-center text-xs text-slate-500">{data.devotionals[0]?.bookId ? t('clinic.not_sent_yet') : t('learn.no_devotional')}</span>
                  )}
                </div>
                {data.devotionals.length > 0 && (
                  <button type="button" className="text-sm font-medium text-brand-700 underline" onClick={() => setClinicOpen((o) => !o)} aria-expanded={clinicOpen} data-testid="learn-clinic-toggle">
                    {clinicOpen ? t('learn.clinic_less') : t('learn.clinic_more')}
                  </button>
                )}
              </section>
            {clinicOpen && data.devotionals.map((d, index) => (
                <article key={d.id} className="card space-y-3" aria-label={tr(d.titleEn, d.titleFr)}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="font-semibold text-slate-800">{tr(d.titleEn, d.titleFr)}</h3>
                      {(isFr ? d.descriptionFr || d.descriptionEn : d.descriptionEn) && (
                        <p className="text-sm text-slate-600">{tr(d.descriptionEn ?? '', d.descriptionFr)}</p>
                      )}
                    </div>
                    {d.bookId && d.bookSent !== false && (
                      <Link to={`/member/read/${d.bookId}`} className="btn-primary px-3 py-1.5 text-sm">
                        {t('learn.read')}
                      </Link>
                    )}
                    {d.bookId && d.bookSent === false && <p className="max-w-[16rem] text-sm text-amber-800">{t('clinic.not_sent_yet')}</p>}
                  </div>

                  {index === 0 && <OfferingBox instructions={instructions} />}

                  <div>
                    <h4 className="mb-2 text-sm font-semibold text-slate-700">{t('learn.weekly_exams')}</h4>
                    {d.exams.length === 0 ? (
                      <p className="text-sm text-slate-500">{t('learn.no_exams_yet')}</p>
                    ) : (
                      <ul className="divide-y divide-slate-100">
                        {d.exams.map((e) => (
                          <li key={e.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                            <span>{t('learn.week', { number: e.weekNumber })}</span>
                            <span className="flex items-center gap-3">
                              {e.firstScore !== null ? (
                                <span className={e.firstPassed ? 'font-semibold text-green-700' : 'font-semibold text-red-700'}>
                                  {Math.round(e.firstScore)}%
                                </span>
                              ) : !e.open ? (
                                <span className="text-slate-400">
                                  {e.opensAt && new Date(e.opensAt).getTime() > Date.now()
                                    ? t('learn.opens_on', { date: new Date(e.opensAt).toLocaleDateString(isFr ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'long' }) })
                                    : t('learn.closed')}
                                </span>
                              ) : null}
                              <Link to={`/member/assessments/${e.id}`} className="text-brand-700 underline">
                                {e.firstScore !== null ? t('learn.see_results') : e.open ? t('learn.take_exam') : t('learn.view')}
                              </Link>
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
        <MemberNav />
      </section>
    </PageShell>
  );
}
