import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { BookCover } from '../components/learn/BookCover';
import { SchoolSummary, programmeTotal } from '../components/learn/schoolBits';
import { InfoTip } from '../components/InfoTip';
import { NotificationBell } from '../components/NotificationBell';
import { MemberNav } from '../components/member/MemberNav';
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

// "Learn" for members: Exam World. This month's devotional (read it in the
// app, free-will offering, Week 1-4 exams with the first-try score), and
// the way into the Leadership Academy (the books opened one after another,
// see MemberSchoolPage).
export function MemberLearnPage() {
  const { t, i18n } = useTranslation();
  const isFr = i18n.language.startsWith('fr');
  const { member } = useMemberAuth();
  const [data, setData] = useState<ExamWorld | null>(null);
  const [error, setError] = useState<string | null>(null);
  // True when there is no internet and what is shown is the last copy kept on this phone.
  const [fromCache, setFromCache] = useState(false);
  const [clinicOpen, setClinicOpen] = useState(false);
  const store = useStoreApp();

  function load() {
    cachedGet<ExamWorld>('/api/member/exam-world', `exam-world:${member?.personId ?? ''}`)
      .then((r) => {
        setData(r.data);
        setFromCache(r.fromCache);
        setError(null);
      })
      .catch(() => setError(t('learn.load_failed')));
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, []);

  const tr = (en: string, fr: string | null) => (isFr ? fr || en : en);
  // A saved or older answer may have no "offering" part: the page must still open.
  const offering = data?.offering;
  const instructions = offering ? (isFr ? offering.instructionsFr || offering.instructionsEn : offering.instructionsEn) : null;

  return (
    <PageShell minimal>
      <section className="mx-auto max-w-2xl px-4 py-8">
        <div className="mb-4 flex items-center justify-between">
          <h1 className="text-2xl font-bold text-brand-900">{t('learn.title')}</h1>
          <NotificationBell />
        </div>
        {fromCache && <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">📶 {t('school.offline_saved')}</p>}
        {error && <p className="mb-4 text-sm text-red-700">{error}</p>}
        {!data && !error && <p className="text-center text-slate-400">{t('learn.loading')}</p>}

        {data && (
          <div className="space-y-6">
            {/* 1. The Leadership Academy: what it is, how it works in four steps, and one button. */}
            <section className="card space-y-4 border-2 border-brand-200" data-testid="learn-school">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-bold text-brand-900">🎓 {t('school.title')}</h2>
                <InfoTip>{t('learn.academy_info')}</InfoTip>
              </div>
              <p className="text-slate-700">{t('learn.academy_intro', { count: programmeTotal(data.training) || data.training.books.length })}</p>
              <span className="flex gap-2" aria-hidden="true">
                {data.training.books.slice(0, 5).map((b) => (
                  <span key={b.id} className="w-14">
                    <BookCover compact number={b.trainingOrder} title={tr(b.titleEn, b.titleFr)} coverUrl={b.coverUrl ?? null} coverUrlFr={b.coverUrlFr ?? null} />
                  </span>
                ))}
              </span>
              <div>
                <h3 className="mb-2 font-semibold text-slate-800">{t('learn.how_it_works')}</h3>
                <ol className="space-y-2 text-[15px] text-slate-800" data-testid="learn-steps">
                  <li className="flex flex-wrap items-start gap-2"><span className="font-bold text-brand-700">1.</span><span className="min-w-0 flex-1">{t('learn.step_1')}</span></li>
                  <li className="flex flex-wrap items-start gap-2">
                    <span className="font-bold text-brand-700">2.</span>
                    <span className="min-w-0 flex-1">{t('learn.step_2')}</span>
                    <InfoTip>{t('learn.step_2_info')}</InfoTip>
                  </li>
                  <li className="flex flex-wrap items-start gap-2"><span className="font-bold text-brand-700">3.</span><span className="min-w-0 flex-1">{t('learn.step_3')}</span></li>
                  {!store && (
                    <li className="flex flex-wrap items-start gap-2">
                      <span className="font-bold text-brand-700">4.</span>
                      <span className="min-w-0 flex-1">
                        {t('learn.step_4_price', { price: (data.training.price ?? 1200).toLocaleString('fr-FR') })} <strong>{t('learn.pay_now')}</strong>{t('learn.step_4_now')} <strong>{t('learn.pay_later')}</strong>{t('learn.step_4_later')}
                      </span>
                      <InfoTip>{t('learn.step_4_info')}</InfoTip>
                    </li>
                  )}
                </ol>
              </div>
              {data.training.enrollment === 'ACTIVE' && (
                <p className="font-semibold text-brand-900" data-testid="learn-progress">{t('school.progress', { passed: data.training.books.filter((b) => b.exam?.passed).length, total: programmeTotal(data.training) })}</p>
              )}
              {data.training.enrollment === 'REVOKED' && <p className="font-medium text-amber-800">{t('learn.training_stopped')}</p>}
              <Link to="/member/school" className="btn-primary block px-6 py-3 text-center text-lg no-underline" data-testid="learn-school-open">{t('school.open')}</Link>
            </section>

            {/* 2. The Dominion Clinic: its own heading, a few words, and two buttons; the monthly exams a tap away. */}
            <section className="card space-y-3" data-testid="learn-clinic">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold text-brand-900">📖 {t('learn.devotional_heading')}</h2>
                <InfoTip>{t('learn.clinic_info')}</InfoTip>
              </div>
              <p className="text-slate-700">{t('learn.clinic_intro')}</p>
              {data.devotionals[0] && <p className="text-sm font-medium text-slate-600">{tr(data.devotionals[0].titleEn, data.devotionals[0].titleFr)}</p>}
              <div className="grid grid-cols-2 gap-2">
                <Link to="/member/daily" className="btn-primary px-3 py-2 text-center no-underline" data-testid="learn-clinic-today">{t('learn.clinic_today')}</Link>
                {data.devotionals[0]?.bookId && data.devotionals[0].bookSent !== false ? (
                  <Link to={`/member/read/${data.devotionals[0].bookId}`} className="btn-secondary px-3 py-2 text-center no-underline">{t('learn.clinic_book')}</Link>
                ) : (
                  <span className="rounded-lg bg-slate-50 px-3 py-2 text-center text-xs text-slate-500">{data.devotionals[0]?.bookId ? t('clinic.not_sent_yet') : t('learn.no_devotional')}</span>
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
        <MemberNav />
      </section>
    </PageShell>
  );
}
