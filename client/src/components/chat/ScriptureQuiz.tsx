import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';
import { noteHeard, wasHeard } from '../../lib/heardVoices';
import { useMemberAuth } from '../../lib/MemberAuthContext';
import { SCRIPTURE_GOLD, SCRIPTURE_HEAD } from './scriptureLook';

// The three questions of a daily scripture teaching (server: lib/scriptureTurns.ts): first the teaching is listened to (in the chat, or
// here), then the questions come one at a time, then the result with the right answers. One try. Drawing: docs/scripture-teachers/card-colours.html. It fills its frame to the edges.

interface Text2 { textEn: string; textFr: string }
interface Quiz {
  turnId: string;
  communityId: string;
  teacher: string;
  scripture: string;
  own: boolean;
  state: 'PREPARING' | 'OPEN' | 'CLOSED' | 'NONE';
  voice: { attachmentId: string; messageId: string; durationMs: number | null } | null;
  questions: (Text2 & { options: Text2[]; correctIndex?: number; chosen?: number })[];
  result: { correct: number; tokens: number } | null;
  rewards: { each: number; allRight: number };
}
type Mine = { correct: number; tokens: number };

/** The dark blue top: a small gold line, the scripture, and what comes under it. */
const Head = ({ kicker, title, children }: { kicker: string; title: string; children?: ReactNode }) => (
  <div className={`${SCRIPTURE_HEAD} px-4 pb-4 pt-5`}>
    <p className="text-[11.5px] font-extrabold uppercase tracking-[0.12em] text-[#f6d774]">{kicker}</p>
    {title && <p className="mt-0.5 break-words text-[22px] font-extrabold leading-tight tracking-tight">{title}</p>}
    {children}
  </div>
);
const Body = ({ children }: { children: ReactNode }) => <div className="bg-[linear-gradient(180deg,#eaf4ff,#fff_14rem)] px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4">{children}</div>;

export function ScriptureQuiz({ turnId, onClose, onAnswered, heardAlready = false }: { turnId: string; /** Listened to in the phone app's own chat. */ heardAlready?: boolean; onClose: () => void; onAnswered?: (mine: Mine, me: { personId: string; name: string; photoUrl: string | null } | null) => void }) {
  const { t, i18n } = useTranslation();
  const { member } = useMemberAuth();
  const [quiz, setQuiz] = useState<Quiz | null>(null);
  const [failed, setFailed] = useState(false);
  const [heard, setHeard] = useState(heardAlready);
  const [at, setAt] = useState(0);
  const [choices, setChoices] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const say = (x: Text2) => (i18n.language.startsWith('fr') ? x.textFr || x.textEn : x.textEn);

  const load = useCallback(async () => {
    try {
      const q = await api.get<Quiz>(`/api/scripture-turns/${turnId}/quiz`);
      setQuiz(q);
      setFailed(false);
      if (q.voice && wasHeard(q.voice.attachmentId)) setHeard(true);
    } catch {
      setFailed(true);
    }
  }, [turnId]);
  useEffect(() => {
    void load();
  }, [load]);
  // The questions are made from what was just said: looked at again until they are there.
  const waiting = quiz?.state === 'PREPARING';
  useEffect(() => {
    if (!waiting) return undefined;
    const id = window.setInterval(() => void load(), 15_000);
    return () => window.clearInterval(id);
  }, [waiting, load]);

  if (!quiz) return <p className="px-4 py-10 text-center text-slate-600">{failed ? <button type="button" className="btn-secondary" onClick={() => void load()}>{t('room.try_again')}</button> : t('common.loading')}</p>;
  const back = <button type="button" className={`${SCRIPTURE_GOLD} mt-4 w-full rounded-2xl py-3.5 text-[16px] font-extrabold`} onClick={onClose} data-testid="quiz-back">{t('scripture.back')}</button>;

  if (quiz.result || quiz.own || quiz.state === 'CLOSED' || quiz.state === 'NONE') {
    const r = quiz.result;
    return (
      <div data-testid="quiz-result">
        {r ? (
          <div className={`${SCRIPTURE_HEAD} px-4 pb-5 pt-6 text-center`}>
            <div aria-hidden className="mx-auto grid h-[104px] w-[104px] place-items-center rounded-full" style={{ background: `conic-gradient(#f2c94c ${(r.correct / Math.max(1, quiz.questions.length)) * 100}%, rgba(255,255,255,.22) 0)` }}>
              <span className="grid h-[84px] w-[84px] place-items-center rounded-full bg-[#112766] text-[28px] font-extrabold">{r.correct}/{quiz.questions.length}</span>
            </div>
            <p className="mt-2.5 text-[21px] font-extrabold">{t('scripture.score', { correct: r.correct, total: quiz.questions.length })}</p>
            <p className="text-[15px] text-[#cfdcff]">{t(r.correct === quiz.questions.length ? 'scripture.all_right' : 'scripture.some_right')}</p>
            {r.tokens > 0 && (
              <>
                <p className={`${SCRIPTURE_GOLD} mt-3 inline-block rounded-full px-4 py-2 text-[16.5px] font-extrabold`}>👑 {t('scripture.tokens', { n: r.tokens })}</p>
                <p className="mt-1.5 text-[13px] text-[#cfdcff]">{t('scripture.how_tokens', { each: quiz.rewards.each, more: quiz.rewards.allRight })}</p>
              </>
            )}
          </div>
        ) : (
          <Head kicker={quiz.own ? t('scripture.your_questions') : quiz.teacher} title={quiz.scripture} />
        )}
        <Body>
          {!r && !quiz.own && <p className="py-4 text-center text-slate-600">{t(quiz.state === 'CLOSED' ? 'scripture.closed' : 'scripture.none')}</p>}
          <ol className="space-y-2.5">
            {quiz.questions.map((q, i) => (
              <li key={i} className="rounded-2xl border-[1.5px] border-[#d5e0f3] bg-white p-3 text-[14.5px] leading-snug">
                <p className="font-bold text-slate-900">{i + 1}. {say(q)}</p>
                {q.correctIndex !== undefined && <p className="mt-1 font-bold text-[#0d6b45]">✓ {say(q.options[q.correctIndex])}</p>}
                {q.chosen !== undefined && q.chosen !== q.correctIndex && <p className="mt-0.5 text-slate-600">{t('scripture.you_said', { answer: say(q.options[q.chosen]) })}</p>}
              </li>
            ))}
          </ol>
          {quiz.own && quiz.state === 'PREPARING' && <p className="py-3 text-center text-slate-600">{t('scripture.preparing')}</p>}
          {back}
        </Body>
      </div>
    );
  }

  if (!heard && quiz.voice) return (
    <div data-testid="quiz-listen">
      <Head kicker={quiz.teacher} title={quiz.scripture} />
      <Body>
        <p className="text-[19px] font-extrabold leading-snug text-brand-900">{t('scripture.listen_title')}</p>
        <Listen quiz={quiz} onHeard={() => { noteHeard(quiz.voice!.attachmentId); setHeard(true); }} />
        {back}
      </Body>
    </div>
  );
  if (quiz.state === 'PREPARING') return <div data-testid="quiz-waiting"><Head kicker={quiz.teacher} title={quiz.scripture} /><Body><p className="py-6 text-center text-[16px] font-semibold text-slate-700">⏳ {t('scripture.preparing_long')}</p>{back}</Body></div>;

  const q = quiz.questions[at];
  const chosen = choices[at];
  const last = at === quiz.questions.length - 1;
  const next = async () => {
    if (!last) return setAt(at + 1);
    setBusy(true);
    setError('');
    try {
      const done = await api.post<Quiz>(`/api/scripture-turns/${turnId}/quiz`, { choices });
      setQuiz(done);
      if (done.result) onAnswered?.(done.result, member?.personId ? { personId: member.personId, name: member.name, photoUrl: member.photoUrl ?? null } : null);
    } catch (e) {
      setError(e instanceof ApiError && e.message ? e.message : t('live.network'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div data-testid="quiz-question">
      <Head kicker={t('scripture.question_of', { n: at + 1, total: quiz.questions.length })} title={quiz.scripture}>
        <div aria-hidden className="mt-3 flex gap-1.5">{quiz.questions.map((_, i) => <span key={i} className={`h-[7px] flex-1 rounded-full transition-colors ${i <= at ? 'bg-gold-400' : 'bg-white/25'}`} />)}</div>
      </Head>
      <Body>
        <p className="text-[19.5px] font-extrabold leading-snug text-brand-900">{say(q)}</p>
        <div className="mt-3.5 space-y-2.5" role="radiogroup" aria-label={say(q)}>
          {q.options.map((o, i) => (
            <button key={i} type="button" role="radio" aria-checked={chosen === i} onClick={() => setChoices((c) => { const n = [...c]; n[at] = i; return n; })} className={`flex w-full items-center gap-3 rounded-[17px] border-2 px-3 py-2.5 text-left text-[15.5px] font-semibold ${chosen === i ? 'border-[#1a37a0] bg-[#e8effe] text-brand-900 shadow-md' : 'border-[#d5e0f3] bg-white text-slate-800'}`}>
              <span aria-hidden className={`grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[11px] font-extrabold ${chosen === i ? 'bg-[#1a37a0] text-white' : 'bg-[#e3ecfd] text-[#1a37a0]'}`}>{'ABCDEF'[i]}</span>
              <span className="min-w-0 flex-1">{say(o)}</span>
            </button>
          ))}
        </div>
        {error && <p role="alert" className="mt-2 text-[13px] text-red-700">{error}</p>}
        <div className="mt-4 flex gap-2">
          {at > 0 && <button type="button" aria-label={t('scripture.before')} className="rounded-2xl border-2 border-[#d5e0f3] bg-white px-4 py-3 font-bold text-slate-700" onClick={() => setAt(at - 1)}>←</button>}
          <button type="button" disabled={chosen === undefined || busy} onClick={() => void next()} className={`${SCRIPTURE_GOLD} flex-1 rounded-2xl py-3.5 text-[16.5px] font-extrabold disabled:opacity-40`} data-testid="quiz-next">
            {t(last ? 'scripture.finish' : 'scripture.next')}
          </button>
        </div>
      </Body>
    </div>
  );
}

/** The teaching played here: the questions open once most of it has been listened to (moving to the end does not count as listening). */
function Listen({ quiz, onHeard }: { quiz: Quiz; onHeard: () => void }) {
  const { t } = useTranslation();
  const el = useRef<HTMLAudioElement>(null);
  const listened = useRef(0);
  const lastAt = useRef(0);
  const done = useRef(false);
  const [part, setPart] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    api
      .get<{ url: string }>(`/api/communities/${quiz.communityId}/conversation/messages/${quiz.voice!.messageId}/attachments/${quiz.voice!.attachmentId}/download-url`)
      .then((r) => { if (alive && el.current) el.current.src = r.url; })
      .catch(() => alive && setFailed(true));
    return () => { alive = false; };
  }, [quiz.communityId, quiz.voice]);
  const tick = () => {
    const a = el.current;
    if (!a) return;
    const step = a.currentTime - lastAt.current;
    lastAt.current = a.currentTime;
    if (step > 0 && step < 3) listened.current += step;
    const whole = (quiz.voice?.durationMs ?? 0) / 1000 || (Number.isFinite(a.duration) ? a.duration : 0);
    if (!whole) return;
    setPart(Math.min(1, listened.current / (whole * 0.8)));
    if (listened.current >= whole * 0.8 && !done.current) {
      done.current = true;
      onHeard();
    }
  };
  return (
    <div className="mt-3">
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      <audio ref={el} controls className="w-full" onTimeUpdate={tick} onSeeked={() => { lastAt.current = el.current?.currentTime ?? 0; }} aria-label={quiz.teacher} />
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200"><div className="h-full bg-emerald-500" style={{ width: `${Math.round(part * 100)}%` }} /></div>
      <p className="mt-1.5 text-center text-[13px] text-slate-600">{t(failed ? 'scripture.listen_failed' : 'scripture.listen_then')}</p>
    </div>
  );
}

export function ScriptureQuizSheet({ turnId, onClose, onAnswered }: { turnId: string; onClose: () => void; onAnswered?: (mine: Mine, me: { personId: string; name: string; photoUrl: string | null } | null) => void }) {
  const { t } = useTranslation();
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center" role="dialog" aria-modal="true" aria-label={t('scripture.questions_3')}>
      <button type="button" aria-label={t('gathering.close')} className="absolute inset-0 bg-slate-900/55" onClick={onClose} />
      <div className="relative max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-[24px] bg-white">
        <div className="absolute left-1/2 top-2 h-[5px] w-[42px] -translate-x-1/2 rounded-full bg-slate-300/70" />
        <ScriptureQuiz turnId={turnId} onClose={onClose} onAnswered={onAnswered} />
      </div>
    </div>
  );
}
