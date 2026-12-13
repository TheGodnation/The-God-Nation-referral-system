import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GuideLink } from '../member/GuideLink';
import { LOOK_FOR_QUESTION_AFTER_MS } from '../member/NotificationsAskScreen';
import { checkPushOnThisDevice, enablePushNotifications, prefetchPushKey, type PushDeviceStatus } from '../../lib/push';

// On the assembly's page, for every member: whether notifications are on on THIS phone. If they are on, a short green line (nothing to
// ask). If not, a plain reason to turn them on and one button, "Check my notifications"; checking again shows the three steps and the
// "Turn on now" button (or, where the phone does not allow it from here, what to do instead). Asked by the central admin on 13 December 2026.
export function MyNotificationsBox() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<PushDeviceStatus | null>(null);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [lookHint, setLookHint] = useState(false);
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (hintTimer.current) clearTimeout(hintTimer.current);
  }, []);

  useEffect(() => {
    let alive = true;
    void checkPushOnThisDevice().then((s) => {
      if (!alive) return;
      setStatus(s);
      // Ready before the tap, so "Turn on now" never waits for the server's key.
      if (s === 'not_subscribed') void prefetchPushKey().catch(() => {});
    });
    return () => {
      alive = false;
    };
  }, []);

  if (status === null) return null;

  async function check() {
    setBusy(true);
    const s = await checkPushOnThisDevice();
    setStatus(s);
    setChecked(true);
    setBusy(false);
  }

  async function turnOn() {
    setBusy(true);
    setFailed(false);
    setLookHint(false);
    hintTimer.current = setTimeout(() => setLookHint(true), LOOK_FOR_QUESTION_AFTER_MS);
    const result = await enablePushNotifications({
      onGranted: () => {
        if (hintTimer.current) clearTimeout(hintTimer.current);
        setLookHint(false);
        setStatus('subscribed');
      },
    });
    if (hintTimer.current) clearTimeout(hintTimer.current);
    setLookHint(false);
    setBusy(false);
    if (result.ok) setStatus('subscribed');
    else if (result.reason === 'denied') setStatus('denied');
    else {
      setStatus('not_subscribed');
      setFailed(true);
    }
  }

  if (status === 'subscribed') {
    return (
      <section className="mx-3 rounded-3xl border-[2.5px] border-green-500 bg-gradient-to-b from-green-50 to-white p-4 shadow-[0_10px_26px_rgba(15,34,96,0.10)]" data-testid="my-notifications-on">
        <div className="flex items-center gap-3">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-green-200 to-green-500 text-2xl" aria-hidden="true">✅</span>
          <div className="min-w-0">
            <span className="block text-[11px] font-extrabold uppercase tracking-wide text-green-700">{t('myNotifications.kicker')}</span>
            <b className="block font-serif text-[17px] leading-tight text-slate-900">{t('myNotifications.on_title')}</b>
          </div>
        </div>
      </section>
    );
  }

  const blocked = status === 'denied';
  const special = status === 'ios_needs_home_screen' || status === 'ios_too_old' || status === 'unsupported';
  const specialBody =
    status === 'ios_needs_home_screen' ? t('notifications.ios_home_screen_body') : status === 'ios_too_old' ? t('notifications.ios_too_old_body') : t('notifications.unsupported_body');
  const steps = [t('myNotifications.step1'), t('myNotifications.step2'), t('myNotifications.step3')];

  return (
    <section className="mx-3 rounded-3xl border-[2.5px] border-amber-400 bg-gradient-to-b from-amber-50 to-white p-4 shadow-[0_10px_26px_rgba(15,34,96,0.10)]" data-testid="my-notifications-off">
      <div className="flex items-center gap-3">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-200 to-amber-500 text-2xl" aria-hidden="true">🔔</span>
        <div className="min-w-0">
          <span className="block text-[11px] font-extrabold uppercase tracking-wide text-amber-700">{t('myNotifications.kicker')}</span>
          <b className="block font-serif text-[17px] leading-tight text-slate-900">{checked && !blocked && !special ? t('myNotifications.lets_turn_on') : t('myNotifications.off_title')}</b>
        </div>
      </div>

      {!checked && (
        <>
          <p className="mt-3 text-[14.5px] leading-relaxed text-slate-700">
            <strong className="text-brand-900">{t('myNotifications.turn_on')}</strong> {t('myNotifications.why')}
          </p>
          <p className="mt-2 text-[14.5px] leading-relaxed text-slate-700">{t('myNotifications.if_off_pre')} <strong className="text-brand-900">{t('myNotifications.not_know')}</strong> {t('myNotifications.if_off_post')}</p>
          <button type="button" disabled={busy} onClick={() => void check()} className="mt-3 w-full rounded-2xl bg-gradient-to-b from-brand-500 to-brand-600 py-3 text-[16px] font-extrabold text-white shadow-md disabled:opacity-60" data-testid="my-notifications-check">
            🔔 {t('myNotifications.check')}
          </button>
          <p className="mt-1.5 text-center text-[12.5px] font-bold text-slate-500">{t('myNotifications.takes_a_second')}</p>
        </>
      )}

      {checked && status === 'not_subscribed' && (
        <>
          <ol className="mt-3 rounded-2xl border border-amber-200 bg-white px-3 py-1" data-testid="my-notifications-steps">
            {steps.map((s, i) => (
              <li key={i} className="flex items-center gap-2.5 border-b border-amber-100 py-2 text-[14px] font-bold text-slate-800 last:border-0">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-900 text-[12px] font-black text-amber-300">{i + 1}</span>
                {s}
              </li>
            ))}
          </ol>
          {failed && <p className="mt-2 text-sm text-red-700">{t('notifications.enable_failed')}</p>}
          {busy && lookHint && <p className="mt-2 text-sm text-amber-900" data-testid="my-notifications-look">{t('notifyAsk.look_for_question')}</p>}
          <button type="button" disabled={busy} onClick={() => void turnOn()} className="mt-3 w-full rounded-2xl bg-gradient-to-b from-brand-500 to-brand-600 py-3 text-[16px] font-extrabold text-white shadow-md disabled:opacity-60" data-testid="my-notifications-turn-on">
            🔔 {busy ? t('notifications.enabling') : t('myNotifications.turn_on_now')}
          </button>
          <p className="mt-1.5 text-center text-[12.5px] font-bold text-slate-500">{t('myNotifications.nothing_appears')}</p>
          <p className="mt-1 text-center">
            <GuideLink href="/notifications-guide/" className="text-[13px] font-semibold text-brand-700 underline">{t('notifications.need_help')}</GuideLink>
          </p>
        </>
      )}

      {checked && blocked && (
        <>
          <p className="mt-3 text-[14.5px] leading-relaxed text-slate-700">{t('notifications.blocked_body')}</p>
          <GuideLink href="/phone-settings-guide/" className="mt-3 block w-full rounded-2xl bg-gradient-to-b from-brand-500 to-brand-600 py-3 text-center text-[16px] font-extrabold text-white no-underline shadow-md">
            {t('notifications.blocked_button')}
          </GuideLink>
        </>
      )}

      {checked && special && <p className="mt-3 text-[14.5px] leading-relaxed text-slate-700">{specialBody}</p>}
    </section>
  );
}
