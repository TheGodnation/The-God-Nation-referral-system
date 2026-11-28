import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { ContinueIfSignedIn } from '../components/ContinueIfSignedIn';
import { StayConnected } from '../components/StayConnected';
import { usePublicSettings } from '../lib/usePublicSettings';
import { GraduationCapIcon, GlobeIcon } from '../components/Icons';
import { SOCIAL_ICONS, configuredSocials } from '../components/socialPlatforms';
import { MottoCard } from '../components/MottoCard';
import { DiscoverSlides } from '../components/DiscoverSlides';

function Label({ children, light = false }: { children: ReactNode; light?: boolean }) {
  return (
    <p className={`flex items-center gap-2 text-xs font-bold uppercase tracking-widest ${light ? 'text-gold-400' : 'text-brand-600'}`}>
      <span aria-hidden className={`inline-block h-px w-6 ${light ? 'bg-gold-400' : 'bg-brand-600'}`} />
      {children}
    </p>
  );
}

function JoinButton({ className = '' }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <Link to="/member/join" className={`inline-flex items-center justify-center rounded-lg bg-gold-500 px-6 py-3 font-bold text-brand-950 shadow-lg shadow-black/10 hover:bg-gold-400 ${className}`}>
      {t('homePage.join')} <span aria-hidden className="ml-2">→</span>
    </Link>
  );
}

// The public front door ("/"): who we are, what we do, and how to join, in a
// few short sections. Referral attribution is silent — this page never shows
// who referred the visitor, and everyone sees the same page.
export function HomePage() {
  const { t } = useTranslation();
  const settings = usePublicSettings();
  // YouTube is not listed on the home page (the founder's choice).
  const socials = configuredSocials(settings).filter((s) => s.key !== 'youtube');

  return (
    <ContinueIfSignedIn>
    <PageShell homeNav>
      {/* Hero: the team photo behind the words, clear to see; a light shade and a shadow on the letters keep them easy to read. */}
      <section id="top" className="relative isolate overflow-hidden bg-brand-950 px-4 pb-10 pt-12 text-white sm:py-20" data-testid="home-hero">
        <img src="/site/hero-team.jpg" alt="" className="absolute inset-0 -z-20 h-full w-full object-cover object-[50%_35%]" data-testid="home-hero-photo" />
        <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-b from-black/45 via-black/25 to-black/55 sm:bg-gradient-to-r sm:from-black/70 sm:via-black/40 sm:to-transparent" />
        <div className="relative mx-auto max-w-6xl">
          <p className="text-xs font-extrabold uppercase tracking-widest text-gold-400 [text-shadow:0_1px_6px_rgba(0,0,0,0.9)]">{t('homePage.eyebrow')}</p>
          <h1 className="mt-4 max-w-2xl text-4xl font-extrabold leading-tight tracking-tight text-white [text-shadow:0_2px_12px_rgba(0,0,0,0.85)] sm:text-6xl">
            {t('homePage.title_a')} <span className="text-gold-400">{t('homePage.title_b')}</span>
          </h1>
          <p className="mt-5 max-w-xl text-base font-semibold text-white [text-shadow:0_1px_8px_rgba(0,0,0,0.95)] sm:text-lg">{t('homePage.support')}</p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <JoinButton />
            <Link to="/member/login" className="inline-flex items-center justify-center rounded-lg border-2 border-white bg-black/30 px-6 py-3 font-semibold text-white backdrop-blur-sm hover:bg-black/45">
              {t('homePage.sign_in')}
            </Link>
          </div>
        </div>
      </section>

      {/* Our motto: close up against the top and the pictures, the way the pictures sit against one another (no gaps). */}
      <section id="motto" className="scroll-mt-16 bg-white pt-1 sm:px-4 sm:pt-4">
        <div className="mx-auto max-w-3xl">
          <MottoCard flush />
        </div>
      </section>

      {/* Right after the motto: twelve slides, one under the other, each a different side of the movement (no heading of its own) */}
      <section id="offer" className="scroll-mt-16 bg-white px-4 py-1 sm:py-4">
        <div className="mx-auto max-w-3xl">
          <DiscoverSlides />
        </div>
      </section>

      {/* Learn. Grow. Lead. — right after the last picture, with the way in */}
      <section id="leadership" className="scroll-mt-16 bg-slate-50 px-4 py-10 sm:py-14">
        <div className="mx-auto grid max-w-6xl gap-8 lg:grid-cols-[1.4fr_1fr] lg:items-center">
          <div>
            <Label>{t('homePage.leadership_label')}</Label>
            <h2 className="mt-3 text-3xl font-extrabold tracking-tight text-brand-900 sm:text-4xl">{t('homePage.leadership_title')}</h2>
            <p className="mt-4 text-slate-600">{t('homePage.leadership_body')}</p>
            <div className="mt-6 flex flex-col gap-3 sm:flex-row" data-testid="leadership-join">
              <JoinButton />
              <Link to="/member/login" className="inline-flex items-center justify-center rounded-lg border border-brand-700 px-6 py-3 font-semibold text-brand-700 hover:bg-brand-50">
                {t('homePage.sign_in')}
              </Link>
            </div>
          </div>
          <div className="flex items-center gap-4 rounded-2xl bg-gradient-to-br from-brand-900 to-brand-700 p-6 text-white">
            <GraduationCapIcon className="h-12 w-12 shrink-0 text-gold-400" />
            <p className="text-xl font-bold italic leading-snug">{t('homePage.leadership_tag')}</p>
          </div>
        </div>
      </section>

      {/* Global mission */}
      <section id="mission" className="scroll-mt-16 bg-gradient-to-br from-brand-900 to-brand-950 px-4 py-10 text-white sm:py-14">
        <div className="mx-auto grid max-w-6xl gap-8 lg:grid-cols-[1.4fr_1fr] lg:items-center">
          <div>
            <Label light>{t('homePage.mission_label')}</Label>
            <h2 className="mt-3 text-3xl font-extrabold tracking-tight sm:text-4xl">{t('homePage.mission_title')}</h2>
            <p className="mt-4 text-brand-100">{t('homePage.mission_body')}</p>
            <Link to="/member/join" className="mt-5 inline-block font-semibold text-gold-400 hover:underline">
              {t('homePage.mission_link')} →
            </Link>
          </div>
          <div className="flex items-center gap-4 lg:justify-end">
            <GlobeIcon className="h-16 w-16 shrink-0 text-gold-400/80" />
            <p className="text-lg font-semibold leading-snug text-gold-400">{t('homePage.mission_tag')}</p>
          </div>
        </div>
      </section>

      {/* Not ready to join: leave a number */}
      <section className="bg-slate-50 px-4 py-8">
        <StayConnected />
      </section>

      {/* Final invitation */}
      <section className="bg-white px-4 py-10 text-center">
        <div className="mx-auto max-w-2xl">
          <h2 className="text-2xl font-extrabold tracking-tight text-brand-900 sm:text-3xl">{t('homePage.final_title')}</h2>
          <p className="mt-3 text-slate-600">{t('homePage.final_body')}</p>
          <div className="mt-6 flex flex-col items-center gap-3">
            <JoinButton className="w-full max-w-xs" />
            <Link to="/member/login" className="text-sm font-semibold text-brand-700 hover:underline">
              {t('homePage.sign_in')}
            </Link>
          </div>
        </div>
      </section>

      {socials.length > 0 && (
        <section className="border-t border-slate-100 px-4 py-10 text-center">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-400">{t('homePage.connect')}</h2>
          <div className="mt-4 flex flex-wrap justify-center gap-3">
            {socials.map((s) => {
              const iconInfo = SOCIAL_ICONS[s.icon];
              return (
                <a key={s.key} href={s.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-full border border-slate-200 py-2 pl-2 pr-5 text-sm font-medium text-brand-700 hover:bg-brand-50">
                  {iconInfo && (
                    <span className="flex h-7 w-7 items-center justify-center rounded-full text-white" style={{ background: iconInfo.bg }}>
                      <iconInfo.Icon className="h-4 w-4" />
                    </span>
                  )}
                  {s.label}
                </a>
              );
            })}
          </div>
        </section>
      )}
    </PageShell>
    </ContinueIfSignedIn>
  );
}
