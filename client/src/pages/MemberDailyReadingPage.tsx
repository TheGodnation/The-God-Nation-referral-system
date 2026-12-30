import { Fragment, useEffect, useRef, useState } from 'react';
import { TokenText } from '../components/TokenText';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { MemberNav } from '../components/member/MemberNav';
import { api, ApiError } from '../lib/api';
import { LABEL_TONE, tokenText, whenText } from '../components/daily/dailyBits';
import type { ScoreLabel } from '../components/chat/types';
import { ShareDay, type ShareImages } from '../components/daily/ShareDay';
import { splitShareWords } from '../lib/dailyShareWords';
import { clearDailyPicks, loadDailyPicks } from '../lib/dailyPicks';
import { ReadingHeader, ReadingSheet, ReadingText } from '../components/daily/reading';

export { ReadingText };

type Choice = 'A' | 'B' | 'C';
interface Question { text: string; options: Record<Choice, string> }
interface Result {
  correct: number;
  total: number;
  label: ScoreLabel;
  tokens: number;
  doubled: boolean;
  answeredAt: string;
  review: { chosen: Choice | null; correct: Choice; why: string }[];
}
export interface DailyReading {
  id: string;
  bookTitle: string;
  dayNumber: number;
  dateLine: string;
  hookTitle: string;
  /** The opening of the teaching (for the share message). */
  excerpt?: string;
  body: string;
  /** Only for the day's teacher: the Teacher's reward given for this day. */
  teacherReward?: number | null;
  taughtBy?: string | null;
  questions: Question[];
  postedAt: string;
  doubleUntil: string;
  openUntil: string;
  canAnswer: boolean;
  doubleNow: boolean;
  /** What one correct answer earns (King's Token protocol): early (first 72 hours) and normal. */
  rates?: { block: number | null; early: number; normal: number };
  result: Result | null;
  images?: ShareImages;
}

const CHOICES: Choice[] = ['A', 'B', 'C'];
/** The day's rewards as text ("2", "0.5"), 2 and 1 when the server did not say. */
const dayRates = (r: DailyReading) => ({ early: tokenText(r.rates?.early ?? 2), normal: tokenText(r.rates?.normal ?? 1) });

// ---------------------------------------------------------------- the page

export function MemberDailyReadingPage() {
  const { id = '' } = useParams();
  const { t, i18n } = useTranslation();
  const [reading, setReading] = useState<DailyReading | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [choices, setChoices] = useState<(Choice | null)[]>([null, null, null, null, null]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setReading(null);
    setFailed(null);
    api
      .get<DailyReading>(`/api/member/daily-readings/${encodeURIComponent(id)}`)
      .then((r) => alive && setReading(r))
      .catch((e) => alive && setFailed(e instanceof ApiError && e.status === 404 ? t('daily.not_open') : t('daily.load_failed')));
    return () => {
      alive = false;
    };
  }, [id, t]);

  // Opened from a "Share this teaching" button in the month's book: go straight to the share buttons once the day is shown.
  useEffect(() => {
    if (reading && typeof window !== 'undefined' && window.location.hash === '#daily-share') {
      window.setTimeout(() => document.getElementById('daily-share')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }), 50);
    }
  }, [reading]);

  // A visitor who answered on the shared page and then joined or signed in: those first picks are registered as their one try at this
  // day, so the score and the King's Tokens are on their account (decided by the central admin on 16 December 2026).
  const [fromLink, setFromLink] = useState(false);
  const pending = useRef<string | null>(null);
  useEffect(() => {
    if (!reading || pending.current === reading.id) return;
    const picks = loadDailyPicks(reading.id);
    if (!picks) return;
    if (reading.result || !reading.canAnswer) {
      clearDailyPicks(reading.id);
      return;
    }
    pending.current = reading.id;
    api
      .post<DailyReading>(`/api/member/daily-readings/${encodeURIComponent(reading.id)}/answers`, { choices: picks, original: true })
      .then((r) => {
        clearDailyPicks(reading.id);
        setReading(r);
        setFromLink(true);
      })
      .catch((e) => {
        // A refusal from the server (already answered, closed) ends it; a lost connection leaves the picks to try again next time.
        if (e instanceof ApiError) clearDailyPicks(reading.id);
        pending.current = null;
      });
  }, [reading]);

  async function submit() {
    if (!reading || choices.some((c) => !c)) {
      setError(t('daily.answer_all'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<DailyReading>(`/api/member/daily-readings/${encodeURIComponent(reading.id)}/answers`, { choices });
      setReading(r);
      window.scrollTo?.({ top: document.getElementById('daily-questions')?.offsetTop ?? 0, behavior: 'smooth' });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('daily.answer_failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <PageShell minimal>
      <ReadingSheet back={<Link to="/member/daily">← {t('daily.all_days')}</Link>}>
      <article className="mx-auto max-w-2xl space-y-4 pb-8">
        {failed && <p role="alert" className="mx-4 mt-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{failed}</p>}
        {!reading && !failed && <p className="px-4 pt-4 text-slate-500">{t('daily.loading')}</p>}
        {reading && (
          <>
            {/* The day's picture first, then the heading (as on the shared pages). */}
            {reading.images && <img src={`/${reading.images.full ?? reading.images.wide}`} alt="" className="h-auto w-full sm:rounded-b-xl" data-testid="daily-picture" />}
            <ReadingHeader bookTitle={reading.bookTitle} dayNumber={reading.dayNumber} dateLine={reading.dateLine} title={reading.hookTitle} body={reading.body}>
              {reading.images && (
                <a href="#daily-share" className="mt-3 inline-block text-base font-semibold text-[color:var(--wine)] underline" data-testid="daily-share-jump">📤 {t('dailyShare.jump')}</a>
              )}
            </ReadingHeader>
            <div className="space-y-4 px-4">
              {reading.taughtBy && <p className="text-base font-semibold text-[color:var(--wine)]" data-testid="daily-taught-by">🎙 {t('daily.taught_by', { name: reading.taughtBy })}</p>}
              {reading.teacherReward ? (
                <p className="rounded-lg bg-amber-50 px-3 py-2 text-base font-semibold text-amber-900" data-testid="daily-teacher-reward">👑 <TokenText text={t('daily.teacher_reward', { n: tokenText(reading.teacherReward) })} /></p>
              ) : null}
              <ReadingText body={splitShareWords(reading.body).teaching} />

              <section id="daily-questions" className="reading-questions scroll-mt-28" data-testid="daily-questions">
                <h2>{t('daily.questions_title')}</h2>
                {fromLink && <p className="mb-3 rounded-lg bg-green-50 px-3 py-2 text-base font-semibold text-green-900" data-testid="daily-from-link">✅ {t('daily.from_link')}</p>}
                {reading.result ? (
                  <ResultView reading={reading} />
                ) : reading.canAnswer ? (
                  <div className="space-y-4">
                    <div className="rounded-lg bg-amber-50 px-3 py-2 text-base text-amber-900" data-testid="daily-token-rule">
                      {reading.doubleNow ? (
                        <p className="font-semibold">⚡ <TokenText text={t('daily.rule_double', { ...dayRates(reading), when: whenText(reading.doubleUntil, i18n.language) })} /></p>
                      ) : (
                        <p className="font-semibold">👑 <TokenText text={t('daily.rule_single', dayRates(reading))} /></p>
                      )}
                      <p className="mt-0.5 text-sm"><TokenText text={t('daily.rule_explain', { ...dayRates(reading), until: whenText(reading.openUntil, i18n.language) })} /></p>
                    </div>
                    {reading.questions.map((q, qi) => (
                      <fieldset key={qi} className="reading-q" data-testid={`daily-q-${qi + 1}`}>
                        <legend className="sr-only">{qi + 1}. {q.text}</legend>
                        <p className="reading-q-number" aria-hidden="true">{t('daily.question_of', { n: qi + 1, total: reading.questions.length })}</p>
                        <p className="reading-q-text" aria-hidden="true">{q.text}</p>
                        {CHOICES.map((c) => (
                          <label key={c} className={`reading-option ${choices[qi] === c ? 'is-chosen' : ''}`}>
                            <input type="radio" name={`q${qi}`} className="sr-only" checked={choices[qi] === c} onChange={() => setChoices((cs) => cs.map((x, j) => (j === qi ? c : x)))} />
                            <b>{c}<span className="sr-only">.</span></b>{' '}
                            <span>{q.options[c]}</span>
                          </label>
                        ))}
                      </fieldset>
                    ))}
                    {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-base text-red-700">{error}</p>}
                    <p className="text-sm text-slate-600">{t('daily.one_try')}</p>
                    <button type="button" className="reading-send" disabled={busy} onClick={() => void submit()} data-testid="daily-submit">
                      {busy ? t('daily.sending') : t('daily.submit')}
                    </button>
                  </div>
                ) : (
                  <p className="text-lg text-slate-700">{t('daily.closed_long')}</p>
                )}
              </section>
              {reading.images && <ShareDay readingId={reading.id} dayNumber={reading.dayNumber} hookTitle={reading.hookTitle} images={reading.images} excerpt={reading.excerpt} words={splitShareWords(reading.body).words} />}
            </div>
          </>
        )}
      </article>
      </ReadingSheet>
      <MemberNav />
    </PageShell>
  );
}

function ResultView({ reading }: { reading: DailyReading }) {
  const { t } = useTranslation();
  const r = reading.result!;
  return (
    <div className="space-y-4" data-testid="daily-result">
      <div className="rounded-xl bg-brand-50 p-4 text-center">
        <p className="text-3xl font-extrabold text-brand-900">{r.correct}/{r.total}</p>
        <span className={`mt-1 inline-block rounded-full px-3 py-1 text-sm font-bold ${LABEL_TONE[r.label]}`} data-testid="daily-label">{t(`daily.label_${r.label}`)}</span>
        <p className="mt-2 font-semibold text-brand-900" data-testid="daily-earned">👑 <TokenText text={t('daily.earned', { count: r.tokens, n: tokenText(r.tokens) })} /></p>
        {r.doubled && r.tokens > 0 && <p className="text-sm font-medium text-amber-800">⚡ {t('daily.earned_double')}</p>}
        {r.tokens === 0 && r.correct > 0 && <p className="text-xs text-slate-600"><TokenText text={t('daily.tokens_not_started')} /></p>}
      </div>
      <ol className="space-y-3">
        {reading.questions.map((q, i) => {
          const rv = r.review[i];
          const right = rv.chosen === rv.correct;
          return (
            <li key={i} className={`rounded-2xl border p-4 text-lg leading-relaxed ${right ? 'border-green-300 bg-green-50' : 'border-red-200 bg-red-50'}`} data-testid={`daily-review-${i + 1}`}>
              <p className="text-xl font-bold text-[color:var(--wine-deep)]">{i + 1}. {q.text}</p>
              <p className="mt-2">
                {right ? '✅' : '❌'} {t('daily.your_answer')}: <strong>{rv.chosen ? `${rv.chosen}. ${q.options[rv.chosen]}` : '—'}</strong>
              </p>
              {!right && (
                <p>
                  ✔️ {t('daily.correct_answer')}: <strong>{rv.correct}. {q.options[rv.correct]}</strong>
                </p>
              )}
              <p className="mt-1 text-slate-700"><em>{t('daily.why')}</em> {rv.why}</p>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

// ---------------------------------------------------------------- all the days so far

interface DayRow {
  id: string;
  dayNumber: number;
  dateLine: string;
  hookTitle: string;
  read: boolean;
  answered: boolean;
  correct: number | null;
  label: ScoreLabel | null;
  tokens: number | null;
  open: boolean;
  doubleNow: boolean;
}

export function MemberDailyReadingsPage() {
  const { t } = useTranslation();
  const [items, setItems] = useState<DayRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    api
      .get<{ items: DayRow[] }>('/api/member/daily-readings')
      .then((r) => setItems(r.items))
      .catch(() => setFailed(true));
  }, []);
  return (
    <PageShell minimal>
      <section className="mx-auto max-w-2xl space-y-4 px-4 py-6">
        <h1 className="text-2xl font-bold text-brand-900">{t('daily.list_title')}</h1>
        <p className="text-sm text-slate-600"><TokenText text={t('daily.list_intro')} /></p>
        {failed && <p role="alert" className="text-sm text-red-700">{t('daily.load_failed')}</p>}
        {items && items.length === 0 && <p className="text-slate-600">{t('daily.list_empty')}</p>}
        <ul className="space-y-2" data-testid="daily-list">
          {(items ?? []).map((d) => (
            <li key={d.id}>
              <Link to={`/member/daily/${d.id}`} className="card flex items-center gap-3 hover:bg-slate-50">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-900 font-bold text-gold-400">{d.dayNumber}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-brand-900">{d.hookTitle}</span>
                  <span className="block text-xs text-slate-500">
                    {d.answered ? (
                      <Fragment>
                        {d.correct}/5 · 👑 {tokenText(d.tokens ?? 0)}
                      </Fragment>
                    ) : d.open ? (
                      d.doubleNow ? `⚡ ${t('daily.list_double')}` : t('daily.list_open')
                    ) : (
                      t('daily.list_closed')
                    )}
                  </span>
                </span>
                {d.label && <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${LABEL_TONE[d.label]}`}>{t(`daily.label_${d.label}`)}</span>}
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <MemberNav />
    </PageShell>
  );
}
