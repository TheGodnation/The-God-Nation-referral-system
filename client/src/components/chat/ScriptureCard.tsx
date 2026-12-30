import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';
import { LEVELS, type Level } from '../teaching/teachingTypes';
import { Avatar } from '../Avatar';
import { ScriptureQuizSheet } from './ScriptureQuiz';
import { SCRIPTURE_GOLD, SCRIPTURE_HEAD } from './scriptureLook';
import type { RatingCardInfo } from './types';

// The card after a daily scripture teaching (drawing: docs/scripture-teachers/card-colours.html): the scripture and the teacher on dark
// blue, the four remarks each in its own colour, the three questions on gold, and below on light blue everyone with their remark, score
// and King's Tokens. The leaders' weekly teachings keep their own card (TeachingRatingCard.tsx).

const CROWN = 'shrink-0 whitespace-nowrap rounded-full bg-gold-400 bg-[linear-gradient(120deg,#fbe6a4,#f3c94f)] px-2 py-1 text-[13px] font-extrabold text-[#5b3b00]';

const SOFT: Record<Level, string> = {
  EXCELLENT: 'border-[#a7dfb9] bg-[#e7f7ec] text-[#14693a]',
  VERY_GOOD: 'border-[#99ddd4] bg-[#e3f7f4] text-[#0b655c]',
  GOOD: 'border-[#a9cdf8] bg-[#e6f1fe] text-[#1a4f97]',
  KEEP_GROWING: 'border-[#f3d28d] bg-[#fff4dd] text-[#8a5207]',
};
const FULL: Record<Level, string> = {
  EXCELLENT: 'border-[#17803f] bg-[#17803f] text-white shadow-md',
  VERY_GOOD: 'border-[#0f766e] bg-[#0f766e] text-white shadow-md',
  GOOD: 'border-[#1d4ed8] bg-[#1d4ed8] text-white shadow-md',
  KEEP_GROWING: 'border-[#a85f06] bg-[#a85f06] text-white shadow-md',
};

const QUESTIONS = 3;
/** The teacher's name without "Brother", "Sister", "Ambassador" and the like: the sentence says "our Ambassador" itself. */
const calledBy = (name: string) => name.trim().replace(/^(?:(?:brother|sister|bro|sis|frère|frere|sœur|soeur|pastor|pasteur|evangelist|évangéliste|apostle|apôtre|prophet|prophète|elder|deacon|deaconess|ambassador|ambassadeur|ambassadrice|mr|mrs|mme|dr)\.?\s+)+/i, '') || name;
/** People listed before "Show all" (a group can have many). */
const SHOWN = 8;

type Info = RatingCardInfo & { quiz: NonNullable<RatingCardInfo['quiz']> };
const withQuiz = (c: RatingCardInfo | null | undefined): Info | null => (c?.quiz ? (c as Info) : null);

export function ScriptureCard({ messageId, initial, onRemove }: { messageId: string; initial: RatingCardInfo; onRemove?: () => void }) {
  const { t } = useTranslation();
  const [info, setInfo] = useState<Info | null>(withQuiz(initial));
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [asking, setAsking] = useState(false);
  useEffect(() => setInfo(withQuiz(initial)), [initial]);
  if (!info) return null;
  const quiz = info.quiz;
  const answersOf = new Map(quiz.people.map((p) => [p.personId, p]));
  const raters = info.raters ?? [];
  // Everyone who gave a remark, then those who only answered the questions.
  const people: { personId: string; name: string; photoUrl: string | null; level?: Level; isCoordinator?: boolean }[] = [...raters, ...quiz.people.filter((p) => !raters.some((r) => r.personId === p.personId))];

  // Tapping the remark already chosen takes it back.
  async function choose(level: Level) {
    setError(null);
    try {
      const r = await api.post<{ card: RatingCardInfo | null }>('/api/member/teaching-rota/rate', { messageId, level: info?.myLevel === level ? null : level });
      const card = withQuiz(r.card);
      if (card) setInfo(card);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('teachingRota.rate_failed'));
    }
  }

  return (
    <div className="mx-auto my-3 w-[92%] max-w-md overflow-hidden rounded-[22px] bg-[#f3f9ff] text-sm shadow-lg" data-testid={`rating-card-${messageId}`}>
      <div className={`${SCRIPTURE_HEAD} border-b-4 border-gold-400 px-4 pb-4 pt-3.5`}>
        <p className="text-[11.5px] font-extrabold uppercase tracking-[0.12em] text-[#f6d774]">{t('scriptureProgram.title')}</p>
        <p className="mt-0.5 break-words text-[23px] font-extrabold leading-tight tracking-tight first-letter:uppercase">{info.topic}</p>
        <div className="mt-2.5 flex items-center gap-2.5">
          <span className="shrink-0 rounded-full ring-2 ring-gold-400"><Avatar name={info.teacherName} photoUrl={quiz.teacher?.photoUrl} size={38} personId={quiz.teacher?.personId} /></span>
          <span className="min-w-0 leading-snug"><b className="block truncate text-[15.5px]">{info.teacherName}</b><span className="text-[#cfdcff]">{t('scripture.has_taught')}</span></span>
        </div>
      </div>

      <div className="px-3.5 pb-4 pt-3">
        {info.canRate ? (
          <>
            <p className="text-slate-700">{info.myLevel ? <span className="font-semibold text-[#14693a]">✓ {t('teachingRota.card_you_chose', { level: t(`teachingRota.level_${info.myLevel}`) })}</span> : t('teachingRota.card_listen')}</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {LEVELS.map((l) => (
                <button key={l} type="button" aria-pressed={info.myLevel === l} onClick={() => void choose(l)} className={`rounded-[13px] border-[1.5px] px-1.5 py-2.5 text-[14.5px] font-bold ${info.myLevel === l ? FULL[l] : SOFT[l]}`}>
                  {t(`teachingRota.level_${l}`)}
                </button>
              ))}
            </div>
            {info.myLevel && <p className="mt-1.5 text-xs text-slate-600">{t('teachingRota.card_tap_again')}</p>}
          </>
        ) : info.isOwnTeaching ? (
          <p className="text-slate-700">{t('teachingRota.card_own')}</p>
        ) : null}
        {!info.isOwnTeaching && quiz.mine && (
          <button type="button" onClick={() => setAsking(true)} className="mt-3 flex w-full items-center justify-between gap-2 rounded-2xl bg-emerald-800 bg-[linear-gradient(120deg,#0d6b45,#12804f)] px-3.5 py-3 text-left text-base font-extrabold text-white" data-testid="quiz-done">
            <span>✓ {t('scripture.you_scored', { correct: quiz.mine.correct, total: QUESTIONS })}</span>
            {quiz.mine.tokens > 0 && <span className={CROWN}>👑 {quiz.mine.tokens}</span>}
          </button>
        )}
        {!quiz.mine && (quiz.state === 'OPEN' || quiz.state === 'PREPARING') && (
          <button type="button" onClick={() => setAsking(true)} className={`${SCRIPTURE_GOLD} mt-3 flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left shadow-md`} data-testid="quiz-open">
            <span aria-hidden className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] bg-brand-900 text-[22px] font-black text-[#f6d774]">?</span>
            <span className="min-w-0 flex-1">
              <span className="block text-[16px] font-extrabold leading-tight">{t('scripture.questions_3')} <span className="text-[14px] font-semibold">{t(quiz.teacher?.sex === 'FEMALE' ? 'scripture.on_teaching_sister' : quiz.teacher?.sex === 'MALE' ? 'scripture.on_teaching_brother' : 'scripture.on_teaching', { name: calledBy(info.teacherName) })}</span></span>
              <span className="mt-0.5 block text-[13px] text-[#3d3208]">{t(info.isOwnTeaching ? 'scripture.see_questions' : quiz.state === 'OPEN' ? 'scripture.listen_first' : 'scripture.preparing')}</span>
            </span>
            <span aria-hidden className="text-2xl font-bold">›</span>
          </button>
        )}
        {asking && <ScriptureQuizSheet turnId={quiz.turnId} onClose={() => setAsking(false)} onAnswered={(mine, me) => setInfo((cur) => (cur ? { ...cur, quiz: { ...cur.quiz, mine, answered: cur.quiz.answered + (cur.quiz.mine ? 0 : 1), people: me && !cur.quiz.people.some((p) => p.personId === me.personId) ? [...cur.quiz.people, { ...me, ...mine }] : cur.quiz.people } } : cur))} />}
        {error && <p role="alert" className="mt-1 text-xs text-red-700">{error}</p>}
      </div>

      <div className="bg-[linear-gradient(180deg,#bfe3fd,#d8effe)] px-3 pb-3.5 pt-3">
        <p className="text-[15px] font-extrabold text-brand-900">{t('scripture.names_tokens')}</p>
        <p className="text-[13px] text-[#24507c]">{info.total === 0 ? t('teachingRota.card_nobody') : t('teachingRota.card_rated', { count: info.total })}{quiz.answered > 0 && ` · ${t('scripture.answered', { count: quiz.answered })}`}</p>
        {info.total > 0 && (
          <p className="mt-1.5 flex flex-wrap gap-1.5">
            {LEVELS.filter((l) => info.counts[l] > 0).map((l) => <span key={l} className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${SOFT[l]}`}>{info.counts[l]} × {t(`teachingRota.level_${l}`)}</span>)}
          </p>
        )}
        {people.length > 0 && (
          <ul className="mt-2 space-y-1.5" data-testid="rating-raters">
            {(showAll ? people : people.slice(0, SHOWN)).map((r) => (
              <li key={r.personId} className="flex items-center gap-2 rounded-[14px] bg-white px-2 py-1.5" data-testid={r.isCoordinator ? 'coordinator-rating' : 'rating-rater'}>
                <Avatar name={r.name} photoUrl={r.photoUrl} size={32} personId={r.personId} />
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block truncate text-[14.5px] font-bold text-slate-900">{r.isCoordinator && <span aria-hidden>⭐ </span>}{r.name}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-slate-600">
                    {r.level && <span className={`rounded-full px-2 py-0.5 text-[11.5px] font-extrabold ${SOFT[r.level]}`}>{t(`teachingRota.level_${r.level}`)}</span>}
                    {answersOf.has(r.personId) && <span>{t('scripture.score', { correct: answersOf.get(r.personId)!.correct, total: QUESTIONS })}</span>}
                  </span>
                </span>
                {(answersOf.get(r.personId)?.tokens ?? 0) > 0 && <span className={CROWN}>👑 {answersOf.get(r.personId)!.tokens}</span>}
              </li>
            ))}
          </ul>
        )}
        {people.length > SHOWN && (
          <button type="button" className="mt-2 text-[13px] font-bold text-brand-800 underline" onClick={() => setShowAll((v) => !v)} data-testid="rating-raters-toggle">
            {showAll ? t('teachingRota.raters_show_less') : t('scripture.show_everyone', { count: people.length })}
          </button>
        )}
        {onRemove && (
          <button type="button" className="mt-2.5 w-full rounded-xl border border-red-200 bg-white px-2 py-2 text-xs font-semibold text-red-700" onClick={onRemove} data-testid="rating-card-remove">
            🗑 {t('teachingRota.card_remove')}
          </button>
        )}
      </div>
    </div>
  );
}
