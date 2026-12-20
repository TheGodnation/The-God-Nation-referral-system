import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { checkPushOnThisDevice, enablePushNotifications, prefetchPushKey } from '../../lib/push';

const KEY = 'godnation:notifyAsk:v2';
/** When the browser's own "Allow?" question has not been answered after this long, the member is shown where to find it (a
 * computer's browser often shows it only as a small bell next to the web address). */
export const LOOK_FOR_QUESTION_AFTER_MS = 5000;
/** The screen comes this many seconds after the member is inside the app (a moment to look around first). */
export const SHOW_AFTER_SECONDS = 25;
const DAY_MS = 24 * 60 * 60 * 1000;
/** How long to wait before showing it again, by how many times it was already shown: right away the first time, then after 1 day,
 * 3 days and 7 days, and after that once a week for as long as notifications are still off. */
export const WAIT_DAYS_BY_TIMES_SHOWN = [0, 1, 3, 7];
const WEEKLY_AFTER_THAT_DAYS = 7;
/** Pages where nothing may interrupt (an exam, a payment, a gift). */
const QUIET_PAGES = /(exam|assessment|pay|give|gift|order|checkout|complete-profile)/i;

interface Seen {
  count: number;
  last: number;
}
function readSeen(): Seen {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (parsed && Number.isFinite(parsed.count) && Number.isFinite(parsed.last)) return parsed as Seen;
  } catch {
    /* no storage or unreadable */
  }
  return { count: 0, last: 0 };
}
function noteShown(): void {
  try {
    const s = readSeen();
    localStorage.setItem(KEY, JSON.stringify({ count: s.count + 1, last: Date.now() }));
  } catch {
    /* ignore */
  }
}
/** Whether it is time to show the screen again. With no storage it is never shown (it would come at every visit). */
export function askIsDue(now = Date.now()): boolean {
  try {
    localStorage.getItem(KEY);
  } catch {
    return false;
  }
  const s = readSeen();
  if (s.count === 0) return true;
  const days = s.count < WAIT_DAYS_BY_TIMES_SHOWN.length ? WAIT_DAYS_BY_TIMES_SHOWN[s.count] : WEEKLY_AFTER_THAT_DAYS;
  return now - s.last >= days * DAY_MS;
}

/** Someone is typing, recording or in the middle of something that must not be interrupted. */
function busyNow(lastInputAt: number): boolean {
  if (QUIET_PAGES.test(window.location.pathname)) return true;
  if (document.querySelector('[data-testid="recording-bar"]')) return true;
  return Date.now() - lastInputAt < 6000;
}

// A card (over the page, which stays clearly visible behind it, only lightly dimmed and softly blurred) that asks, simply and warmly, to turn on notifications: the first thing to do, before even installing the app.
// It comes a few seconds after the member is inside the community (they are looking around: the best moment), on any page, and
// waits while they type or record. There is no "Not now", Back or close button: a tap outside the card (or the phone's Back gesture,
// or Esc) closes it, so nobody is ever stuck. If it is closed it comes back after 1 day, 3 days and 7 days, and then once a week until notifications are on. It is only shown when turning on is possible
// right here (a blocked or unsupported phone gets the usual bar with its own guidance).
export function NotificationsAskScreen() {
  const { t } = useTranslation();
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [lookHint, setLookHint] = useState(false);
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastInputAt = useRef(0);
  const shownThisVisit = useRef(false);
  const pushedEntry = useRef(false);
  useEffect(() => () => {
    if (hintTimer.current) clearTimeout(hintTimer.current);
  }, []);

  // Counts the seconds the app is on screen; at 25 it looks whether the screen is due and whether this is a good moment.
  useEffect(() => {
    const onInput = () => {
      lastInputAt.current = Date.now();
    };
    document.addEventListener('input', onInput, true);
    document.addEventListener('keydown', onInput, true);
    let seconds = 0;
    let checking = false;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible' || shownThisVisit.current || checking) return;
      seconds += 1;
      if (seconds < SHOW_AFTER_SECONDS || busyNow(lastInputAt.current) || !askIsDue()) return;
      checking = true;
      void checkPushOnThisDevice().then((s) => {
        checking = false;
        if (s !== 'not_subscribed' || shownThisVisit.current || busyNow(lastInputAt.current)) return;
        shownThisVisit.current = true;
        noteShown();
        void prefetchPushKey().catch(() => {});
        setShow(true);
      });
    }, 1000);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('input', onInput, true);
      document.removeEventListener('keydown', onInput, true);
    };
  }, []);

  // The phone's Back gesture (and Esc) closes it: one history step is added while it is open, so Back stays on this page.
  useEffect(() => {
    if (!show) return;
    try {
      window.history.pushState({ gnNotifyAsk: true }, '');
      pushedEntry.current = true;
    } catch {
      pushedEntry.current = false;
    }
    const onBack = () => {
      pushedEntry.current = false;
      setShow(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeScreen();
    };
    window.addEventListener('popstate', onBack);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('popstate', onBack);
      window.removeEventListener('keydown', onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show]);

  function closeScreen() {
    setShow(false);
    if (pushedEntry.current) {
      pushedEntry.current = false;
      try {
        if ((window.history.state as { gnNotifyAsk?: boolean } | null)?.gnNotifyAsk) window.history.back();
      } catch {
        /* ignore */
      }
    }
  }

  if (!show) return null;

  async function yes() {
    setBusy(true);
    setFailed(false);
    setLookHint(false);
    hintTimer.current = setTimeout(() => setLookHint(true), LOOK_FOR_QUESTION_AFTER_MS);
    let closed = false;
    // The moment "Allow" is given the screen goes away: connecting this device finishes behind it (if that fails, the notifications
    // bar offers it again, and an allowed device is reconnected quietly on the next visit).
    const result = await enablePushNotifications({
      onGranted: () => {
        closed = true;
        if (hintTimer.current) clearTimeout(hintTimer.current);
        closeScreen();
      },
    });
    if (hintTimer.current) clearTimeout(hintTimer.current);
    if (closed) return;
    setBusy(false);
    setLookHint(false);
    if (result.ok || result.reason === 'denied') closeScreen();
    else setFailed(true);
  }

  return (
    // The page stays clearly visible behind (lightly dimmed and softly blurred); a tap outside the card closes it. No Back or close button is drawn.
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/20 p-5 backdrop-blur-[2px]" onClick={(e) => e.target === e.currentTarget && closeScreen()} role="dialog" aria-modal="true" aria-labelledby="notify-ask-title" data-testid="notify-ask">
      <div className="max-h-full w-full max-w-sm overflow-y-auto rounded-3xl bg-gradient-to-b from-white via-brand-50 to-white px-6 pb-6 pt-6 shadow-2xl" data-testid="notify-ask-card">
        <div className="flex justify-center" aria-hidden>
          <svg width="190" height="190" viewBox="0 0 300 300" xmlns="http://www.w3.org/2000/svg">
            <circle cx="150" cy="150" r="140" fill="#eef4ff" stroke="#d9e6ff" strokeWidth="3" />
            <g transform="translate(88 52)">
              <rect width="118" height="196" rx="20" fill="#122a78" />
              <rect x="8" y="14" width="102" height="170" rx="12" fill="#f8fbff" />
              <rect x="44" y="5" width="30" height="5" rx="2.5" fill="#0a1740" />
              <rect x="16" y="30" width="62" height="24" rx="10" fill="#d9e6ff" />
              <rect x="40" y="66" width="62" height="24" rx="10" fill="#16349a" />
              <rect x="16" y="102" width="70" height="24" rx="10" fill="#d9e6ff" />
              <circle cx="92" cy="114" r="7" fill="#e0b027" />
              <rect x="30" y="146" width="58" height="22" rx="11" fill="#2a5cf0" />
            </g>
            <g transform="translate(176 40)">
              <circle cx="40" cy="40" r="40" fill="#fff" stroke="#f2c94c" strokeWidth="3" />
              <path d="M40 14c-9 0-16 7-16 17v10l-6 9h44l-6-9V31c0-10-7-17-16-17z" fill="#f2c94c" stroke="#e0b027" strokeWidth="2" />
              <path d="M33 56a7 7 0 0 0 14 0z" fill="#e0b027" />
              <path d="M12 30c-4 5-4 11 0 16M68 30c4 5 4 11 0 16" stroke="#e0b027" strokeWidth="3" fill="none" strokeLinecap="round" />
            </g>
          </svg>
        </div>
        <h1 id="notify-ask-title" className="mt-3 text-center text-2xl font-extrabold leading-tight tracking-tight text-brand-950">
          {t('notifyAsk.title')}
        </h1>
        <p className="mt-3 text-center text-[15.5px] leading-relaxed text-slate-600">{t('notifyAsk.body')}</p>
        <div className="mt-6">
          {failed && <p role="alert" className="mb-3 text-center text-sm text-red-700">{t('notifications.enable_failed')}</p>}
          {busy && lookHint && (
            <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-center text-sm text-amber-900" data-testid="notify-ask-look">
              {t('notifyAsk.look_for_question')}
            </p>
          )}
          <button type="button" className="w-full rounded-xl bg-brand-700 px-4 py-4 text-base font-extrabold uppercase tracking-wide text-white shadow-lg shadow-brand-900/20 disabled:opacity-60" disabled={busy} onClick={() => void yes()} data-testid="notify-ask-yes">
            {busy ? t('notifications.enabling') : t('notifyAsk.yes')}
          </button>
        </div>
      </div>
    </div>
  );
}
