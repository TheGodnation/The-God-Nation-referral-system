import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';
import { LEVELS, type Level } from '../teaching/teachingTypes';
import { CountChips } from '../teaching/TeachingRatings';
import { Avatar } from '../Avatar';
import { ScriptureQuizSheet } from './ScriptureQuiz';
import type { RatingCardInfo } from './types';

const TONE: Record<Level, string> = {
  EXCELLENT: 'border-green-600 bg-green-600 text-white',
  VERY_GOOD: 'border-emerald-500 bg-emerald-500 text-white',
  GOOD: 'border-sky-500 bg-sky-500 text-white',
  KEEP_GROWING: 'border-amber-500 bg-amber-500 text-white',
};

/** The questions of a scripture teaching. */
const QUESTIONS = 3;

/** Raters listed before "Show all" (a group can have many). */
const RATERS_SHOWN = 8;

// In the teaching group: the card that appears after a teacher's voice notes. Members rate the teaching with one of four
// buttons, at any time, and can change it or take it back (tap the chosen one again). Everyone sees how many gave each level and who rated, each with their name and
// photo; the National Coordinator's own rating is shown on top.
export function TeachingRatingCard({ messageId, initial, onRemove }: { messageId: string; initial: RatingCardInfo | null | undefined; onRemove?: () => void }) {
  const { t } = useTranslation();
  const [info, setInfo] = useState<RatingCardInfo | null>(initial ?? null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (initial) setInfo(initial);
  }, [initial]);
  if (!info) return null;
  const quiz = info.quiz;
  const answersOf = new Map((quiz?.people ?? []).map((p) => [p.personId, p]));
  // Everyone who gave a remark, then those who only answered the questions.
  const raters: { personId: string; name: string; photoUrl: string | null; level?: Level; isCoordinator?: boolean }[] = [...(info.raters ?? []), ...(quiz?.people ?? []).filter((p) => !(info.raters ?? []).some((r) => r.personId === p.personId))];

  // Tapping the level already chosen takes the rating back.
  async function choose(level: Level) {
    setError(null);
    try {
      const r = await api.post<{ card: RatingCardInfo | null }>('/api/member/teaching-rota/rate', { messageId, level: info?.myLevel === level ? null : level });
      if (r.card) setInfo(r.card);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('teachingRota.rate_failed'));
    }
  }

  return (
    <div className="mx-auto my-3 w-[92%] max-w-md rounded-2xl border border-sky-200 bg-sky-50 p-3 text-sm shadow-sm" data-testid={`rating-card-${messageId}`}>
      <p className="font-semibold text-sky-950">📖 {t('teachingRota.card_title', { name: info.teacherName, topic: info.topic })}</p>
      {info.canRate ? (
        <>
          <p className="mt-0.5 text-slate-700">{t('teachingRota.card_listen')}</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {LEVELS.map((l) => (
              <button
                key={l}
                type="button"
                aria-pressed={info.myLevel === l}
                onClick={() => void choose(l)}
                className={`rounded-lg border px-2 py-2 text-sm font-semibold ${info.myLevel === l ? TONE[l] : 'border-slate-300 bg-white text-slate-700'}`}
              >
                {t(`teachingRota.level_${l}`)}
              </button>
            ))}
          </div>
          {info.myLevel && (
            <>
              <p className="mt-1.5 text-xs font-medium text-green-800">✓ {t('teachingRota.card_you_chose', { level: t(`teachingRota.level_${info.myLevel}`) })}</p>
              <p className="text-xs text-slate-600">{t('teachingRota.card_tap_again')}</p>
            </>
          )}
        </>
      ) : info.isOwnTeaching ? (
        <p className="mt-0.5 text-slate-700">{t('teachingRota.card_own')}</p>
      ) : null}
      {quiz && !info.isOwnTeaching && quiz.mine && (
        <button type="button" onClick={() => setAsking(true)} className="mt-2 w-full rounded-xl bg-emerald-700 px-3 py-2.5 text-left text-sm font-bold text-white" data-testid="quiz-done">
          ✓ {t('scripture.you_scored', { correct: quiz.mine.correct, total: QUESTIONS })}{quiz.mine.tokens > 0 && ` · 👑 ${quiz.mine.tokens}`}
        </button>
      )}
      {quiz && !quiz.mine && (quiz.state === 'OPEN' || quiz.state === 'PREPARING') && (
        <button type="button" onClick={() => setAsking(true)} className="mt-2 w-full rounded-xl bg-brand-900 px-3 py-2.5 text-left text-white" data-testid="quiz-open">
          <span className="block text-sm font-bold"><span className="text-gold-400">❓ {t('scripture.questions_3')}</span> {t('scripture.on_teaching', { name: info.teacherName.split(' ')[0] })}</span>
          <span className="block text-xs opacity-85">{t(info.isOwnTeaching ? 'scripture.see_questions' : quiz.state === 'OPEN' ? 'scripture.listen_first' : 'scripture.preparing')}</span>
        </button>
      )}
      {asking && quiz && <ScriptureQuizSheet turnId={quiz.turnId} onClose={() => setAsking(false)} onAnswered={(mine, me) => setInfo((cur) => (cur?.quiz ? { ...cur, quiz: { ...cur.quiz, mine, answered: cur.quiz.answered + (cur.quiz.mine ? 0 : 1), people: me && !cur.quiz.people.some((p) => p.personId === me.personId) ? [...cur.quiz.people, { ...me, ...mine }] : cur.quiz.people } } : cur))} />}
      {error && <p role="alert" className="mt-1 text-xs text-red-700">{error}</p>}
      <div className="mt-2 space-y-1 border-t border-sky-200 pt-2">
        <p className="text-xs text-slate-600">{info.total === 0 ? t('teachingRota.card_nobody') : t('teachingRota.card_rated', { count: info.total })}{quiz && quiz.answered > 0 && ` · ${t('scripture.answered', { count: quiz.answered })}`}</p>
        {info.total > 0 && <CountChips counts={info.counts} />}
        {raters.length > 0 && (
          <>
            <ul className="mt-1.5 space-y-1.5" data-testid="rating-raters">
              {(showAll ? raters : raters.slice(0, RATERS_SHOWN)).map((r) => (
                <li key={r.personId} className="flex items-center gap-2" data-testid={r.isCoordinator ? 'coordinator-rating' : 'rating-rater'}>
                  <Avatar name={r.name} photoUrl={r.photoUrl} size={28} personId={r.personId} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-slate-800">{r.isCoordinator && <span aria-hidden>⭐ </span>}{r.name}</span>
                    {answersOf.has(r.personId) && <span className="block text-xs text-slate-600">{t('scripture.score', { correct: answersOf.get(r.personId)!.correct, total: QUESTIONS })}</span>}
                  </span>
                  {r.level && <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[r.level]}`}>{t(`teachingRota.level_${r.level}`)}</span>}
                  {(answersOf.get(r.personId)?.tokens ?? 0) > 0 && <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">👑 {answersOf.get(r.personId)!.tokens}</span>}
                </li>
              ))}
            </ul>
            {raters.length > RATERS_SHOWN && (
              <button type="button" className="mt-1 text-xs font-medium text-sky-800 underline" onClick={() => setShowAll((v) => !v)} data-testid="rating-raters-toggle">
                {showAll ? t('teachingRota.raters_show_less') : t('teachingRota.raters_show_all', { count: raters.length })}
              </button>
            )}
          </>
        )}
      </div>
      {onRemove && (
        <button type="button" className="mt-2 w-full rounded-lg border border-red-200 bg-white px-2 py-1.5 text-xs font-semibold text-red-700" onClick={onRemove} data-testid="rating-card-remove">
          🗑 {t('teachingRota.card_remove')}
        </button>
      )}
    </div>
  );
}

// For the teacher, inside the teaching group, from the start of their slot: one tap says "I have finished", and the rating
// card appears in the group. Anyone else sees nothing.
export function TeachingFinishButton({ communityId, onPosted, sending = false }: { communityId: string; onPosted: () => void; sending?: boolean }) {
  const { t } = useTranslation();
  const [state, setState] = useState<{ available: boolean; topic?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .get<{ available: boolean; topic?: string }>(`/api/member/teaching-rota/finish-state?communityId=${encodeURIComponent(communityId)}`)
        .then((r) => alive && setState(r))
        .catch(() => alive && setState({ available: false }));
    void load();
    const timer = window.setInterval(() => document.visibilityState === 'visible' && void load(), 60000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [communityId]);

  if (!state?.available) return null;

  async function finish() {
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/member/teaching-rota/finish', {});
      setState({ available: false });
      onPosted();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('teachingRota.finish_failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="border-t border-slate-200 bg-white px-4 py-2" data-testid="finish-teaching">
      {/* While a voice note is still sending, the card waits: it must come after the whole teaching. */}
      <button type="button" className="btn-primary w-full" disabled={busy || sending} onClick={() => void finish()}>
        ✅ {t('teachingRota.finish_button')}
      </button>
      {sending && <p className="mt-1 text-center text-xs font-medium text-amber-800" data-testid="finish-wait">{t('teachingRota.finish_wait')}</p>}
      {state.topic && <p className="mt-1 text-center text-xs text-slate-500">{state.topic}</p>}
      {error && <p role="alert" className="mt-1 text-center text-xs text-red-700">{error}</p>}
    </div>
  );
}
