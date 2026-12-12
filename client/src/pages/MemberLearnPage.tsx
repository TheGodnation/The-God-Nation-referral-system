import { useEffect, useState } from 'react';
import { useTokenRates } from '../lib/useTokenRates';
import { TokenText } from '../components/TokenText';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { BookLadder, MyLeaderCard, StudyNowCard, StudyPictures } from '../components/learn/MyStudy';
import { type SchoolSummary, programmeTotal } from '../components/learn/schoolBits';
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

// "Learn" for members (redesigned 12 December 2026): "My study", one card that always says what to do now (start, read, exam,
// next book, waiting), the conditions agreed on the same page, the leader who walks with the person, every book in a short list,
// and the Dominion Clinic (the monthly book and weekly exams) below.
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
  const [pendingAgreement, setPendingAgreement] = useState(false);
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
            .then((a) => {
              setWaitingChat(a.conversationId ?? null);
              setPendingAgreement(a.pending);
            })
            .catch(() => setWaitingChat(null));
        }
      })
      .catch(() => setError(t('learn.load_failed')));
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, []);

  const tr = (en: string, fr: string | null) => (isFr ? fr || en : en);
  // A saved or older answer may have no "offering" part: the page must still open.
  const offering = data?.offering;
  const instructions = offering ? (isFr ? offering.instructionsFr || offering.instructionsEn : offering.instructionsEn) : null;
  const training = data?.training;
  const total = training ? programmeTotal(training) || training.books.length : 0;
  const price = (training?.price ?? 1200).toLocaleString(isFr ? 'fr-FR' : 'en-GB');

  return (
    <PageShell minimal>
      <section className="mx-auto max-w-2xl pb-8">
        {/* The academy's banner, short: the card below is what matters. */}
        <header className="relative overflow-hidden rounded-b-[28px] bg-gradient-to-br from-brand-900 via-brand-800 to-brand-600 px-5 pb-4 pt-3 text-white" data-testid="learn-hero">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-black uppercase tracking-[0.18em] text-gold-400">{t('study.academy')}</span>
            <NotificationBell />
          </div>
          <h1 className="font-serif text-[24px] font-bold leading-tight">{t('study.title')}</h1>
        </header>

        <div className="px-4">
          {fromCache && <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">📶 {t('school.offline_saved')}</p>}
          {error && <p className="mt-4 text-sm text-red-700">{error}</p>}
          {!data && !error && <p className="mt-6 text-center text-slate-400">{t('learn.loading')}</p>}

          {data && training && (
            <div className="space-y-5 pt-4">
              <div data-testid="learn-school" className="space-y-3">
                {/* 1. What to do now: one card, one button. */}
                <StudyNowCard summary={training} pending={pendingAgreement} chatId={waitingChat} onChanged={load} />
                {(training.enrollment === 'NONE' || pendingAgreement) && <StudyPictures />}
                {training.enrollment === 'ACTIVE' && <MyLeaderCard />}

                {/* 2. Every book in a short list. */}
                <section aria-labelledby="learn-books-h" className="space-y-2 pt-2">
                  <h2 id="learn-books-h" className="font-serif text-[19px] font-bold text-brand-900">{t('study.my_books', { total })}</h2>
                  {!store && (
                    <p className="text-[12.5px] text-slate-600" data-testid="learn-price">
                      {t('study.price_line', { price })}
                    </p>
                  )}
                  <BookLadder summary={training} />
                  {/* Each book paid for and finished earns King's Tokens (the founder, 6 December 2026). Not in the Play Store app. */}
                  {!store && (
                    <p className="rounded-lg bg-amber-50 px-3 py-1.5 text-[12.5px] font-semibold text-amber-900" data-testid="learn-book-reward">
                      👑 <TokenText text={t('learn.book_reward', { n: bookReward })} />
                    </p>
                  )}
                  <Link to="/member/school" className="block text-center text-[14px] font-semibold text-brand-700 underline" data-testid="learn-details">
                    {t('learn.details_link')}
                  </Link>
                </section>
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
