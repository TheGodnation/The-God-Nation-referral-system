import { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { ReadingSheet, ReadingText } from '../components/daily/reading';
import { ArrowDot, MicDot, YellowPill } from '../components/chat/ScriptureTurn';
import { LineIcon } from '../components/chat/icons';
import { api, ApiError } from '../lib/api';

interface Guide { lang?: 'en' | 'fr'; greeting?: string; communityId: string; startsAt: string; book: string; number: number; title: string; scripture: string; body: string }

// The teaching guide a teacher reads for their day (server: lib/teachingPlan.ts), with how to give the teaching at the end. Only the
// day's teacher and the National Coordinator can open it. Same large book letters as the daily teaching.
export function MemberScriptureGuidePage() {
  const { turnId = '' } = useParams();
  const { t: appT, i18n } = useTranslation();
  const [guide, setGuide] = useState<Guide | null>(null);
  // The guide opens in the teacher's language (the link says which, else the server knows), whatever the app is set to.
  // Tapping English or Français at the top then changes it.
  const asked = new URLSearchParams(useLocation().search).get('lang');
  const [picked, setPicked] = useState<'en' | 'fr' | null>(null);
  useEffect(() => {
    const on = (l: string) => setPicked(l.startsWith('fr') ? 'fr' : 'en');
    i18n.on('languageChanged', on);
    return () => i18n.off('languageChanged', on);
  }, [i18n]);
  const want = picked ?? (asked === 'fr' || asked === 'en' ? asked : 'auto');
  const lang = guide?.lang ?? (i18n.language.startsWith('fr') ? 'fr' : 'en');
  const t = guide?.lang ? i18n.getFixedT(guide.lang) : appT;
  const [failed, setFailed] = useState('');
  useEffect(() => {
    let alive = true;
    setFailed('');
    api
      .get<Guide>(`/api/scripture-turns/${encodeURIComponent(turnId)}/guide?lang=${want}&ui=${i18n.language.startsWith('fr') ? 'fr' : 'en'}`)
      .then(async (g) => {
        // The words of that language may not be on the phone yet.
        if (g.lang) await i18n.loadLanguages(g.lang).catch(() => {});
        if (alive) setGuide(g);
      })
      .catch((e) => alive && setFailed(e instanceof ApiError && e.message ? e.message : appT('daily.load_failed')));
    return () => {
      alive = false;
    };
  }, [turnId, want, i18n, appT]);
  const when = guide && new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Douala' }).format(new Date(guide.startsAt));
  return (
    <PageShell minimal>
      <ReadingSheet lang={guide?.lang} back={guide ? <Link to={`/member/chats/group/${guide.communityId}`}>← {t('scripture.to_group')}</Link> : <Link to="/member/chats">← {t('scripture.to_group')}</Link>}>
        <article className="mx-auto max-w-2xl px-4 pb-10">
          {failed && <p role="alert" className="mt-4 rounded-lg bg-red-50 px-4 py-3 text-base text-red-700">{failed}</p>}
          {!guide && !failed && <p className="pt-4 text-slate-500">{t('common.loading')}</p>}
          {guide && (
            <>
              <header className="reading-head">
                <p className="reading-kicker">{guide.book} · {guide.number}</p>
                <h1>{guide.title}</h1>
                <p className="reading-meta">{guide.scripture}</p>
                <p className="reading-meta">{t('scripture.you_teach_on', { when })}</p>
              </header>
              {guide.greeting && <p className="mt-4 text-lg font-bold text-[color:var(--wine-deep)]" data-testid="guide-greeting">{guide.greeting}</p>}
              <ReadingText body={guide.body} />
              <section className="reading-box reading-today" data-testid="guide-how">
                <p className="reading-label">🎙 {t('scripture.how_title')}</p>
                <ol className="reading-how">
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <li key={n}>
                      {t(`scripture.how_${n}`)}
                      {n === 3 && <span className="mt-1.5 flex flex-wrap items-center gap-2" data-testid="how-keep-buttons"><YellowPill><LineIcon name="mic" className="h-4 w-4" /> {t('scripture.record_keep_short')}</YellowPill> <ArrowDot /> <YellowPill>{t('scripture.keep_short')}</YellowPill></span>}
                      {n === 4 && <span className="mt-1.5 flex flex-wrap items-center gap-2" data-testid="how-live-buttons"><MicDot /> <ArrowDot /></span>}
                    </li>
                  ))}
                </ol>
              </section>
            </>
          )}
        </article>
      </ReadingSheet>
    </PageShell>
  );
}
