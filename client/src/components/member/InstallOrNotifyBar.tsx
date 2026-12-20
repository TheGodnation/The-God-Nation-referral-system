import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { checkPushOnThisDevice, type PushDeviceStatus } from '../../lib/push';
import { useInstallPrompt } from '../../lib/installPrompt';
import { EnableNotificationsBanner } from './EnableNotificationsBanner';

const HIDDEN_KEY = 'installStripHidden'; // sessionStorage: hidden (✕) for the rest of this visit

function readHidden(): boolean {
  try {
    return sessionStorage.getItem(HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
}

const isIphone = () => typeof navigator !== 'undefined' && /iPhone|iPod/i.test(navigator.userAgent);

// The thin bar at the top of Chats and Updates. Where the app can be installed right now (Android with the browser's install
// prompt, or an iPhone in Safari) it says "Install the app", on the same single line the notifications bar used. Everywhere
// else (already installed, the Play app, a browser that cannot install) the notifications bar stays exactly as it was.
// On Android the button opens the browser's own install question. On iPhone nothing can be installed from a website, so the button
// opens the 3-step card below; it is only ever opened by the member (never by itself, because installing there means leaving and
// signing in again, and that is better done once the member is settled in the community).
export function InstallOrNotifyBar(props: { className?: string; compact?: boolean }) {
  const { t } = useTranslation();
  const { installed, canPrompt, ios, inAppBrowser, install } = useInstallPrompt();
  const [iosStatus, setIosStatus] = useState<PushDeviceStatus | null>(null);
  const [hidden, setHidden] = useState(readHidden);
  const [cardOpen, setCardOpen] = useState(false);

  useEffect(() => {
    if (!ios) return;
    let cancelled = false;
    void checkPushOnThisDevice().then((s) => {
      if (!cancelled) setIosStatus(s);
    });
    return () => {
      cancelled = true;
    };
  }, [ios]);

  // An iPhone: wait for the check, so the old bar does not flash before this one.
  if (ios && !installed && !inAppBrowser && iosStatus === null) return null;
  const canInstall = !installed && !inAppBrowser && (ios ? iosStatus === 'ios_needs_home_screen' : canPrompt);
  if (!canInstall) return <EnableNotificationsBanner {...props} />;
  if (hidden) return null;

  function close() {
    setHidden(true);
    try {
      sessionStorage.setItem(HIDDEN_KEY, '1');
    } catch {
      /* private mode */
    }
  }

  const compact = !!props.compact;
  return (
    <>
      <div className={`${props.className ?? 'mb-4'} flex items-start gap-2 rounded-lg bg-brand-50 px-3 ${compact ? 'py-1' : 'py-1.5'} text-sm text-brand-900`} data-testid="install-strip">
        <img src="/icons/icon-192.png" alt="" className={`${compact ? 'mt-0.5 h-5 w-5' : 'mt-0.5 h-6 w-6'} rounded`} />
        <p className={`min-w-0 flex-1 self-center font-semibold text-brand-900 ${compact ? 'line-clamp-2 text-xs leading-4' : 'text-sm leading-[1.1rem]'}`}>{t('installStrip.text')}</p>
        <button
          type="button"
          className={`btn-primary self-center whitespace-nowrap ${compact ? 'min-h-0 px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-sm'}`}
          data-testid="install-strip-button"
          onClick={() => (ios ? setCardOpen(true) : void install())}
        >
          {t('installStrip.button')}
        </button>
        <button type="button" aria-label={t('installStrip.close') ?? ''} className="self-center px-1 leading-6 text-brand-700" onClick={close}>
          ✕
        </button>
      </div>
      {cardOpen && <IosInstallCard onClose={() => setCardOpen(false)} />}
    </>
  );
}

/** The iPhone card: three numbered steps. One tap on the big button opens the iPhone's own Share menu (where "Add to Home Screen" is);
 * a bouncing arrow points at Safari's Share button for anyone who prefers it. The card stays open whatever happens in the Share menu
 * (cancelled, or left for another app), so the member comes back to exactly where they were. A tap outside, Back or Esc closes it. */
export function IosInstallCard({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [shared, setShared] = useState(false);
  const pushedEntry = useRef(false);
  const canShare = typeof navigator !== 'undefined' && typeof (navigator as { share?: unknown }).share === 'function';

  // One history step is added while the card is open, so the phone's Back gesture closes the card and stays on this page.
  useEffect(() => {
    try {
      window.history.pushState({ gnInstallCard: true }, '');
      pushedEntry.current = true;
    } catch {
      pushedEntry.current = false;
    }
    const onBack = () => {
      pushedEntry.current = false;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('popstate', onBack);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('popstate', onBack);
      window.removeEventListener('keydown', onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function close() {
    if (pushedEntry.current) {
      pushedEntry.current = false;
      try {
        if ((window.history.state as { gnInstallCard?: boolean } | null)?.gnInstallCard) window.history.back();
      } catch {
        /* ignore */
      }
    }
    onClose();
  }

  async function openShare() {
    setShared(true);
    try {
      await navigator.share({ title: 'The God Nation', url: `${window.location.origin}/member/chats` });
    } catch {
      /* cancelled, or left for another app: the card simply stays where it was */
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/20 p-5 backdrop-blur-[2px]" onClick={(e) => e.target === e.currentTarget && close()} role="dialog" aria-modal="true" aria-labelledby="ios-install-title" data-testid="ios-install">
      <div className="max-h-full w-full max-w-sm overflow-y-auto rounded-3xl bg-gradient-to-b from-white via-brand-50 to-white px-5 pb-4 pt-5 shadow-2xl" data-testid="ios-install-card">
        <h1 id="ios-install-title" className="text-center text-[19.5px] font-extrabold leading-tight tracking-tight text-brand-950">
          {t('installIos.title')}
        </h1>
        <p className="mt-2 text-center text-[13.5px] leading-snug text-slate-600">{t('installIos.intro')}</p>
        <ol className="mt-3 space-y-2 text-[13.5px] leading-snug text-slate-700">
          <li className="flex items-start gap-2.5">
            <Num n={1} />
            <span>{canShare ? t('installIos.step1') : t('installIos.step1_manual')}</span>
          </li>
          <li className="flex items-start gap-2.5">
            <Num n={2} />
            <span>{t('installIos.step2')}</span>
          </li>
          <li className="ml-[30px] flex items-center gap-2" data-testid="ios-install-line">
            <span className="flex flex-1 items-center justify-between rounded-xl border-[3px] border-amber-400 bg-amber-50 px-3 py-2 font-extrabold text-brand-950">
              {t('installIos.line')}
              <span aria-hidden>⊞</span>
            </span>
            <span className="whitespace-nowrap text-xs font-extrabold text-amber-700">◀ {t('installIos.this_one')}</span>
          </li>
          <li className="flex items-start gap-2.5">
            <Num n={3} />
            <span>
              {t('installIos.step3_before')}
              <strong>{t('installIos.step3_add')}</strong>
              {t('installIos.step3_after')}
            </span>
          </li>
        </ol>
        {canShare && (
          <button type="button" className="mt-3.5 flex w-full items-center justify-center gap-2 rounded-xl bg-brand-700 px-4 py-3.5 text-sm font-extrabold uppercase tracking-wide text-white shadow-lg shadow-brand-900/20" onClick={() => void openShare()} data-testid="ios-install-share">
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
              <path d="M12 3v12M8 7l4-4 4 4" stroke="#fff" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" stroke="#fff" strokeWidth="2.4" fill="none" strokeLinecap="round" />
            </svg>
            {t('installIos.button')}
          </button>
        )}
        {shared && (
          <p className="mt-2 text-center text-[12.5px] font-semibold leading-snug text-brand-800" data-testid="ios-install-after">
            {t('installIos.after')}
          </p>
        )}
        <button type="button" className="mt-2 block w-full py-1.5 text-center text-sm font-semibold text-slate-500" onClick={close} data-testid="ios-install-later">
          {t('installIos.later')}
        </button>
      </div>
      {isIphone() && (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 flex flex-col items-center" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 12px)' }} aria-hidden data-testid="ios-install-arrow">
          <span className="mb-0.5 rounded-lg bg-amber-400 px-2.5 py-0.5 text-xs font-extrabold text-brand-950">{t('installIos.share_label')}</span>
          <svg className="animate-bounce" width="28" height="30" viewBox="0 0 28 30">
            <path d="M14 2v22M5 16l9 9 9-9" stroke="#e0b027" strokeWidth="4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
      )}
    </div>
  );
}

function Num({ n }: { n: number }) {
  return <i className="flex h-[21px] w-[21px] flex-none items-center justify-center rounded-full bg-brand-700 text-xs font-extrabold not-italic text-white">{n}</i>;
}
