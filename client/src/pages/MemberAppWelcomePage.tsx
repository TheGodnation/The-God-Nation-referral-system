import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ContinueIfSignedIn } from '../components/ContinueIfSignedIn';
import { LanguageSwitcher } from '../components/LanguageSwitcher';
import { recordStep } from '../lib/trackVisit';

// The first screen of the phone app for someone who has never signed in on this phone (they came from the Play Store): who we are
// in a few words, one big way to join, and the way in for people who are members already. It fits one screen, with the home page's
// own words and photo. The notification card comes later, once they are inside (see NotificationsAskScreen).
export function MemberAppWelcomePage() {
  return (
    <ContinueIfSignedIn sendStaff={false}>
      <Welcome />
    </ContinueIfSignedIn>
  );
}

function Welcome() {
  const { t } = useTranslation();
  return (
    <main className="relative isolate flex min-h-[100dvh] flex-col overflow-hidden bg-brand-950 px-5 pb-8 pt-4 text-white" data-testid="app-welcome">
      <img src="/site/hero-team.jpg" alt="" className="absolute inset-x-0 top-0 -z-20 h-[54%] w-full object-cover object-[88%_30%]" />
      {/* The photo fades into the blue, so the words are always easy to read whatever the size of the phone. */}
      <div aria-hidden className="absolute inset-x-0 top-0 -z-10 h-[54.5%] bg-gradient-to-b from-black/50 via-transparent to-brand-950" />
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 whitespace-nowrap text-sm font-bold tracking-tight [text-shadow:0_1px_6px_rgba(0,0,0,0.9)]">
          <img src="/icons/icon-192.png" alt="" className="h-8 w-8 rounded-lg" />
          THE GOD NATION
        </p>
        <LanguageSwitcher />
      </div>
      <div className="mx-auto mt-auto w-full max-w-md pt-24 [@media(max-height:680px)]:pt-14">
        <h1 className="text-4xl [@media(max-height:680px)]:text-3xl font-extrabold leading-tight tracking-tight [text-shadow:0_2px_12px_rgba(0,0,0,0.85)]">
          {t('homePage.title_a')} <span className="text-gold-400">{t('homePage.title_b')}</span>
        </h1>
        <p className="mt-3 text-base font-semibold leading-relaxed [text-shadow:0_1px_8px_rgba(0,0,0,0.95)]">{t('homePage.support')}</p>
        <Link to="/member/join" onClick={() => recordStep('join_tap')} className="mt-7 flex w-full items-center justify-center rounded-xl bg-gold-500 px-6 py-4 text-lg font-extrabold text-brand-950 shadow-lg shadow-black/30" data-testid="app-welcome-join">
          {t('homePage.join')} <span aria-hidden className="ml-2">→</span>
        </Link>
        <Link to="/member/login" className="mt-3 flex w-full items-center justify-center rounded-xl border-2 border-white bg-black/30 px-6 py-3 font-semibold text-white backdrop-blur-sm" data-testid="app-welcome-signin">
          {t('homePage.sign_in')}
        </Link>
      </div>
    </main>
  );
}
