import { useEffect, useState } from 'react';
import { TokenText } from '../TokenText';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';
import { Avatar } from '../Avatar';
import { LABEL_TONE, tokenText, whenText } from '../daily/dailyBits';
import type { DailyCardInfo } from './types';

const SHOWN = 8;

// In Headquarters: the card of one day of the Dominion Clinic daily teaching. It opens the reading and its five questions, says
// clearly that answers earn double King's Tokens for the first 72 hours, and lists live who has answered, with their rating and
// tokens (best first), and how many have read.
export function DailyReadingCard({ messageId, initial }: { messageId: string; initial: DailyCardInfo | null | undefined }) {
  const { t, i18n } = useTranslation();
  const [info, setInfo] = useState<DailyCardInfo | null>(initial ?? null);
  const [showAll, setShowAll] = useState(false);
  useEffect(() => {
    if (initial) setInfo(initial);
  }, [initial]);
  if (!info) return null;
  const now = Date.now();
  const doubleNow = now < new Date(info.doubleUntil).getTime();
  const open = now < new Date(info.openUntil).getTime();
  const list = showAll ? info.answerers : info.answerers.slice(0, SHOWN);
  const rates = { early: tokenText(info.rates?.early ?? 2), normal: tokenText(info.rates?.normal ?? 1) };

  return (
    // Navy and gold, with a gold frame, a "Dominion Clinic" ribbon and the day in a gold circle, so it is never mistaken for the
    // light blue teaching cards of the leadership groups.
    <div className="mx-auto my-3 w-[94%] max-w-md overflow-hidden rounded-2xl border-2 border-gold-500 bg-white text-sm shadow-md" data-testid={`daily-card-${messageId}`}>
      {/* The day's picture first, then the heading. */}
      {info.image && <img src={`/${info.image}`} alt="" loading="lazy" className="block aspect-[1200/630] w-full bg-brand-900 object-cover" data-testid="daily-card-picture" />}
      <div className="relative bg-gradient-to-br from-brand-900 to-brand-700 px-4 py-3 text-white">
        <span className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-gold-400 to-gold-500 px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wider text-brand-900" data-testid="daily-ribbon">
          <span aria-hidden="true">👑</span> {t('daily.card_ribbon')}
        </span>
        <div className="absolute right-3 top-3 flex h-12 w-12 flex-col items-center justify-center rounded-full border-2 border-gold-400 leading-none text-gold-400" aria-label={t('daily.card_kicker', { day: info.dayNumber })} data-testid="daily-day">
          <span className="text-[9px] font-bold uppercase tracking-wider">{t('daily.card_day')}</span>
          <span className="text-lg font-extrabold">{info.dayNumber}</span>
        </div>
        <p className="mt-2 pr-14 text-lg font-extrabold leading-snug">{info.hookTitle}</p>
        <p className="mt-0.5 text-xs text-brand-100">{info.dateLine}</p>
      </div>
      <div className="space-y-2 p-3">
        {info.excerpt && (
          <p className="text-[15px] leading-relaxed text-slate-700" data-testid="daily-excerpt">
            {info.excerpt}{' '}
            <Link to={`/member/daily/${info.readingId}`} className="font-semibold text-brand-700 underline">{t('daily.read_more')}</Link>
          </p>
        )}
        {open && doubleNow && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900" data-testid="daily-double">
            ⚡ <TokenText text={t('daily.double_until', { ...rates, when: whenText(info.doubleUntil, i18n.language) })} />
          </p>
        )}
        {open && !doubleNow && <p className="text-xs text-slate-600"><TokenText text={t('daily.single_until', { ...rates, when: whenText(info.openUntil, i18n.language) })} /></p>}
        {!open && <p className="text-xs text-slate-600">{t('daily.closed')}</p>}
        {info.taughtBy && <p className="text-sm font-semibold text-brand-700" data-testid="daily-taught-by">🎙 {t('daily.taught_by', { name: info.taughtBy })}</p>}
        {info.teacherReward ? (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900" data-testid="daily-teacher-reward">👑 <TokenText text={t('daily.teacher_reward', { n: tokenText(info.teacherReward) })} /></p>
        ) : null}

        {info.mine.answered ? (
          <div className="flex items-center justify-between rounded-lg bg-green-50 px-3 py-2 text-green-900" data-testid="daily-mine">
            <span className="font-semibold">✓ {t('daily.you_scored', { correct: info.mine.correct })}</span>
            <span className="text-xs font-semibold">👑 <TokenText text={t('daily.tokens', { count: info.mine.tokens ?? 0, n: tokenText(info.mine.tokens ?? 0) })} /></span>
          </div>
        ) : null}
        <Link to={`/member/daily/${info.readingId}`} className="flex w-full justify-center rounded-lg bg-gradient-to-r from-gold-400 to-gold-500 px-4 py-2.5 font-bold text-brand-900 no-underline shadow-sm" data-testid="daily-open">
          {info.mine.answered ? t('daily.open_review') : info.mine.canAnswer ? t('daily.open_read_answer') : t('daily.open_read')}
        </Link>

        <div className="border-t border-slate-100 pt-2">
          <p className="text-xs text-slate-600" data-testid="daily-counts">{t('daily.counts', { read: info.readCount, answered: info.answeredCount })}</p>
          {list.length > 0 && (
            <ul className="mt-1.5 space-y-1.5" data-testid="daily-answerers">
              {list.map((a) => (
                <li key={a.personId} className="flex items-center gap-2">
                  <Avatar name={a.name} photoUrl={a.photoUrl} size={26} personId={a.personId} />
                  <span className="min-w-0 flex-1 truncate font-medium text-slate-800">{a.name}</span>
                  <span className="shrink-0 text-xs text-slate-500">{a.correct}/5 · 👑 {tokenText(a.tokens)}</span>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${LABEL_TONE[a.label]}`}>{t(`daily.label_${a.label}`)}</span>
                </li>
              ))}
            </ul>
          )}
          {info.answerers.length > SHOWN && (
            <button type="button" className="mt-1 text-xs font-medium text-brand-700 underline" onClick={() => setShowAll((v) => !v)}>
              {showAll ? t('daily.show_less') : t('daily.show_all', { count: info.answerers.length })}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// In Headquarters, for the person who taught this morning (or an administrator), while today's card is not out yet: one tap posts
// it. When nobody taps, it comes by itself (7:20, or 20 minutes after the last voice note).
export function DailyReadingPostButton({ communityId, onPosted }: { communityId: string; onPosted: () => void }) {
  const { t } = useTranslation();
  const [state, setState] = useState<{ canPost: boolean; headquartersCommunityId: string | null; reading: { dayNumber: number; hookTitle: string } | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .get<{ canPost: boolean; headquartersCommunityId: string | null; reading: { dayNumber: number; hookTitle: string } | null }>('/api/member/daily-readings/today')
        .then((r) => alive && setState(r))
        .catch(() => alive && setState(null));
    void load();
    const timer = window.setInterval(() => document.visibilityState === 'visible' && void load(), 60000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  if (!state?.canPost || !state.reading || state.headquartersCommunityId !== communityId) return null;

  async function post() {
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/member/daily-readings/today/post', {});
      setState((s) => (s ? { ...s, canPost: false } : s));
      onPosted();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('daily.post_failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="border-t border-slate-200 bg-white px-4 py-2" data-testid="daily-post">
      <button type="button" className="btn-primary w-full" disabled={busy} onClick={() => void post()}>
        ✅ {t('daily.post_button')}
      </button>
      <p className="mt-1 text-center text-xs text-slate-500">{t('daily.card_kicker', { day: state.reading.dayNumber })}: {state.reading.hookTitle}</p>
      {error && <p role="alert" className="mt-1 text-center text-xs text-red-700">{error}</p>}
    </div>
  );
}
