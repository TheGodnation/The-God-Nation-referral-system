import { useEffect, useMemo, useRef, useState } from 'react';
import { TokenText } from '../components/TokenText';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { api } from '../lib/api';
import { useDocumentMeta } from '../lib/useDocumentMeta';
import { useMemberAuth } from '../lib/MemberAuthContext';
import { rememberPostToReturnTo } from '../lib/sharedPreview';
import { openInChromeLink } from './SharedPostPage';
import { ReadingText } from './MemberDailyReadingPage';
import { ShareDay } from '../components/daily/ShareDay';
import { splitShareWords } from '../lib/dailyShareWords';
import { sendDailyEvent } from '../lib/dailyEvents';
import { usePublicSettings } from '../lib/usePublicSettings';

interface PublicDay {
  id: string;
  bookTitle: string;
  dayNumber: number;
  dateLine: string;
  hookTitle: string;
  body: string;
  excerpt: string;
  images: { square: string; wide: string; full?: string };
  questions?: { text: string; options: Record<'A' | 'B' | 'C', string> }[];
  posted?: boolean;
}

// A day of the Dominion Clinic shared by a member (https://thegodnationacademy.org/daily/<id>?ref=CODE). Anyone reads the whole
// teaching and sees the day's five questions (read-only, no right answers); only then is a visitor invited to join to answer them
// and earn King's Tokens. After joining or
// signing in they are brought to the day's questions. A member who opens the link goes straight to the day in the app.
// The ?ref in the link is recorded when the page opens (LandingVisitTracker), so whoever joins is counted for the member who shared it.
export function DailySharePage() {
  const { id = '' } = useParams();
  const { t, i18n } = useTranslation();
  const { member, loading: memberLoading } = useMemberAuth();
  const settings = usePublicSettings();
  // ?share=1: opened from a "Share this teaching" button printed in the month's book — the share buttons come first.
  const [params] = useSearchParams();
  const wantsShare = params.get('share') === '1';
  const lang: 'en' | 'fr' = i18n.language.startsWith('fr') ? 'fr' : 'en';
  const [day, setDay] = useState<PublicDay | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'closed'>('loading');

  useEffect(() => {
    let alive = true;
    setState('loading');
    api
      .get<PublicDay>(`/api/daily-share/${encodeURIComponent(id)}?lang=${lang}`)
      .then((r) => {
        if (!alive) return;
        setDay(r);
        setState('ready');
      })
      .catch(() => alive && setState('closed'));
    return () => {
      alive = false;
    };
  }, [id, lang]);

  useDocumentMeta(day ? day.hookTitle : t('dailyShare.page_title'), day ? day.excerpt : '');

  // The day's own words about sharing (the book's "Share:" paragraph) come after the invitation to join, in the Share box.
  const { teaching, words } = useMemo(() => splitShareWords(day?.body ?? ''), [day]);

  // What a visitor does here is counted for the central admin (anonymously, once per visitor per day): opened the page, reached the
  // end of the teaching, tapped Join, tapped a Share button. Members are not counted: they go to the day in the app.
  const counting = state === 'ready' && Boolean(day) && !memberLoading && !member;
  const dayId = day?.id ?? '';
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (counting) sendDailyEvent(dayId, 'OPENED');
  }, [counting, dayId]);
  useEffect(() => {
    const el = endRef.current;
    if (!counting || !el || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        sendDailyEvent(dayId, 'READ_END');
        obs.disconnect();
      }
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, [counting, dayId, teaching]);
  // A visitor who taps an answer is told that answering and earning King's Tokens is for members (counted once per visitor).
  const [tapped, setTapped] = useState<number | null>(null);
  const [picked, setPicked] = useState<Record<number, string>>({});
  const onShared = counting ? () => sendDailyEvent(dayId, 'SHARED') : undefined;

  // A member goes to the day in the app (with its questions) once it is posted; a day from the book that is not posted yet is read
  // and shared here.
  if (member && day && day.posted !== false) return <Navigate to={`/member/daily/${encodeURIComponent(day.id)}${wantsShare ? '#daily-share' : ''}`} replace />;
  const back = `/member/daily/${day?.id ?? id}`;
  const chromeLink = openInChromeLink();

  return (
    <PageShell whatsapp>
      <div className="bg-slate-50">
        <article className="mx-auto max-w-2xl space-y-4 px-4 py-8">
          {state === 'loading' && <p className="py-20 text-center text-slate-500">{t('common.loading')}</p>}
          {state === 'closed' && (
            <div className="py-16 text-center" data-testid="daily-public-closed">
              <p className="text-5xl">📖</p>
              <h1 className="mt-4 text-2xl font-bold text-brand-900">{t('dailyShare.closed_title')}</h1>
              <p className="mt-2 text-slate-600">{t('dailyShare.closed_text')}</p>
              <Link to="/member/join" className="btn-primary mt-6 inline-block no-underline">{t('dailyShare.join')}</Link>
            </div>
          )}
          {state === 'ready' && day && (
            <>
              <img src={`/${day.images.full ?? day.images.wide}`} alt="" className="h-auto w-full rounded-xl shadow-sm" data-testid="daily-public-picture" />
              <header className="space-y-1">
                <p className="text-xs font-bold uppercase tracking-widest text-gold-600">{day.bookTitle}</p>
                <p className="text-sm font-semibold text-slate-600">{day.dateLine}</p>
                <h1 className="text-3xl font-extrabold leading-tight text-brand-900" data-testid="daily-public-title">{day.hookTitle}</h1>
                {!wantsShare && (
                  <a href="#daily-share" className="inline-block pt-1 text-sm font-semibold text-brand-700 underline" data-testid="daily-share-jump">📤 {t('dailyShare.jump')}</a>
                )}
              </header>
              {wantsShare && <ShareDay readingId={day.id} dayNumber={day.dayNumber} hookTitle={day.hookTitle} images={day.images} excerpt={day.excerpt} words={words} onShared={onShared} visitor={!member} />}
              <ReadingText body={teaching} />
              {/* Reaching this line means the visitor read the whole teaching. */}
              <div ref={endRef} aria-hidden="true" data-testid="daily-public-end" />

              {/* The day's five questions, read-only: the visitor sees them before being told that answering earns King's Tokens. */}
              {day.questions && day.questions.length > 0 && (
                <section className="card space-y-4" data-testid="daily-public-questions">
                  <h2 className="text-xl font-bold text-brand-900">{t('dailyShare.questions_title')}</h2>
                  <p className="text-sm text-slate-600"><TokenText text={t('dailyShare.questions_hint')} /></p>
                  {day.questions.map((q, qi) => (
                    <fieldset key={qi} className="space-y-2" data-testid={`daily-public-q-${qi + 1}`}>
                      <legend className="font-semibold text-slate-900">{qi + 1}. {q.text}</legend>
                      {(['A', 'B', 'C'] as const).map((c) => (
                        <button key={c} type="button"
                          onClick={() => {
                            setPicked((p) => ({ ...p, [qi]: c }));
                            setTapped(qi);
                            if (counting) sendDailyEvent(day.id, 'QUESTION_TAP');
                          }}
                          className={`block w-full rounded-lg border px-3 py-2 text-left ${picked[qi] === c ? 'border-brand-600 bg-brand-50' : 'border-slate-200 bg-white'}`}
                          data-testid={`daily-public-q-${qi + 1}-${c}`}>
                          <strong>{c}.</strong> {q.options[c]}
                        </button>
                      ))}
                      {tapped === qi && (
                        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="daily-public-question-invite">
                          👑 <TokenText text={t('dailyShare.question_invite')} />{' '}
                          <Link to="/member/join" onClick={() => {
                              rememberPostToReturnTo(back);
                              if (counting) sendDailyEvent(day.id, 'JOIN_TAP');
                            }} className="font-semibold text-brand-700 underline">{t('dailyShare.join')}</Link>
                        </p>
                      )}
                    </fieldset>
                  ))}
                </section>
              )}
              <section className="rounded-2xl border-2 border-gold-400 bg-white p-6 text-center shadow-lg" data-testid="daily-public-join">
                <p className="text-3xl" aria-hidden>👑</p>
                <p className="mx-auto mt-2 max-w-prose text-left text-[15px] leading-relaxed text-slate-800" data-testid="daily-public-tokens"><TokenText text={t('dailyShare.visitor_block')} /></p>
                {(settings.whatsappGroupEnUrl || settings.whatsappGroupFrUrl) && (
                  <div className="mt-4 rounded-xl bg-green-50 p-4 text-left" data-testid="daily-public-whatsapp">
                    <p className="font-bold text-green-900">{t('dailyShare.whatsapp_title')}</p>
                    <p className="mt-1 text-sm text-slate-700">{t('dailyShare.whatsapp_text')}</p>
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      {([['en', settings.whatsappGroupEnUrl], ['fr', settings.whatsappGroupFrUrl]] as const).filter(([, url]) => url).map(([l, url]) => (
                        <a key={l} href={url!} target="_blank" rel="noopener noreferrer" onClick={() => counting && sendDailyEvent(day.id, 'WHATSAPP_TAP')}
                          className="rounded-lg bg-[#25D366] px-3 py-2 text-center text-sm font-semibold text-white no-underline" data-testid={`daily-public-whatsapp-${l}`}>
                          {t(`dailyShare.whatsapp_${l}`)}
                        </a>
                      ))}
                    </div>
                  </div>
                )}
                <Link to="/member/join" onClick={() => {
                    rememberPostToReturnTo(back);
                    if (counting) sendDailyEvent(day.id, 'JOIN_TAP');
                  }}
                  className="mt-4 inline-block rounded-xl bg-brand-700 px-6 py-3 text-lg font-bold text-white no-underline shadow" data-testid="daily-public-cta">
                  {t('dailyShare.join')}
                </Link>
                <p className="mt-4 text-sm text-slate-600">
                  {t('shareLink.have_account')}{' '}
                  <Link to="/member/login" onClick={() => rememberPostToReturnTo(back)} className="font-semibold text-brand-700 underline" data-testid="daily-public-signin">
                    {t('shareLink.continue_signin')}
                  </Link>
                </p>
                {chromeLink && (
                  <div className="mt-4 rounded-xl bg-brand-50 p-3 text-sm text-brand-900">
                    <p>{t('shareLink.in_app_browser')}</p>
                    <a href={chromeLink} className="mt-2 inline-block rounded-lg border-2 border-brand-700 px-4 py-2 font-semibold text-brand-800 no-underline">{t('shareLink.open_in_chrome')}</a>
                  </div>
                )}
              </section>

              {/* After the invitation: who The God Nation is. */}
              <section className="rounded-2xl bg-brand-50 p-5" data-testid="daily-public-about">
                <h2 className="text-lg font-bold text-brand-900">{t('dailyShare.about_title')}</h2>
                <p className="mt-1 text-[15px] leading-relaxed text-slate-800">{t('dailyShare.about')}</p>
              </section>
              {/* Then sharing, for everyone (visitors too): the day's own words, and the buttons. */}
              {!wantsShare && <ShareDay readingId={day.id} dayNumber={day.dayNumber} hookTitle={day.hookTitle} images={day.images} excerpt={day.excerpt} words={words} onShared={onShared} visitor={!member} />}
            </>
          )}
        </article>
      </div>
    </PageShell>
  );
}
