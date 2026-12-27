import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ContinueIfSignedIn } from '../components/ContinueIfSignedIn';
import { LanguageSwitcher } from '../components/LanguageSwitcher';
import { PhoneInput } from '../components/PhoneInput';
import { newAdEventId, trackAd } from '../lib/adsTracking';
import { api, ApiError, ensureCsrfReady } from '../lib/api';
import { keepStartDetails, startDetails } from '../lib/startDetails';
import { recordStep } from '../lib/trackVisit';
import { useDocumentMeta } from '../lib/useDocumentMeta';

// "Start here" (/start): the page the ads lead to (docs/ADS_LANDING_PAGE_DESIGN.md). It asks two things first, a first name and a
// WhatsApp number, so that a visitor who leaves afterwards can still be written to: the number is kept only when they tick the box
// (the server refuses it otherwise). Then the ordinary way in goes on: account, app on the phone, notifications, assembly.
export function StartPage() {
  return (
    <ContinueIfSignedIn sendStaff={false}>
      <Start />
    </ContinueIfSignedIn>
  );
}

function Start() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [kept] = useState(startDetails);
  const [name, setName] = useState(kept.name);
  const [whatsapp, setWhatsapp] = useState(kept.whatsapp);
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useDocumentMeta(t('startPage.title'), t('startPage.body'));
  useEffect(() => {
    void ensureCsrfReady();
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!name.trim()) return setError(t('stayConnected.error_name'));
    if (!whatsapp.trim()) return setError(t('stayConnected.error_phone'));
    setBusy(true);
    try {
      // Without the tick nothing is sent: the person simply goes on.
      if (agree) {
        await api.post('/api/leads', { name: name.trim(), whatsapp: whatsapp.trim(), language: i18n.language?.startsWith('fr') ? 'fr' : 'en', consentWhatsapp: true });
        trackAd('Lead', newAdEventId());
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'INVALID_PHONE') {
        setBusy(false);
        return setError(t('stayConnected.error_phone'));
      }
      // Anything else (a weak network...) must not stop somebody who wants to join.
    }
    keepStartDetails({ name: name.trim(), whatsapp: whatsapp.trim() });
    recordStep('join_tap');
    navigate('/member/join');
  }

  return (
    <main className="min-h-[100dvh] bg-slate-50 pb-10" data-testid="start-page">
      <div className="relative isolate overflow-hidden bg-brand-950 px-5 pb-8 pt-4 text-white">
        <img src="/site/hero-team.jpg" alt="" className="absolute inset-0 -z-20 h-full w-full object-cover object-[88%_30%]" />
        <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-b from-black/50 via-brand-950/60 to-brand-950" />
        <div className="mx-auto max-w-md">
          <div className="flex items-center justify-between gap-3">
            <p className="flex items-center gap-2 whitespace-nowrap text-sm font-bold [text-shadow:0_1px_6px_rgba(0,0,0,0.9)]">
              <img src="/icons/icon-192.png" alt="" className="h-8 w-8 rounded-lg" />
              THE GOD NATION
            </p>
            <LanguageSwitcher />
          </div>
          <h1 className="mt-20 text-3xl font-extrabold leading-tight [text-shadow:0_2px_12px_rgba(0,0,0,0.85)]">{t('startPage.title')}</h1>
          <p className="mt-2 text-base font-semibold leading-relaxed [text-shadow:0_1px_8px_rgba(0,0,0,0.95)]">{t('startPage.body')}</p>
        </div>
      </div>
      <form onSubmit={submit} noValidate className="mx-auto -mt-3 max-w-md space-y-4 rounded-t-3xl bg-slate-50 px-5 pt-6">
        <div>
          <label className="label text-base" htmlFor="start-name">{t('startPage.name')}</label>
          <input id="start-name" className="input text-lg" value={name} onChange={(e) => setName(e.target.value)} autoComplete="given-name" maxLength={100} />
        </div>
        <div>
          <label className="label text-base" htmlFor="start-phone">{t('stayConnected.phone_label')}</label>
          <PhoneInput id="start-phone" initial={kept.whatsapp} onChange={setWhatsapp} />
        </div>
        <label className="flex items-start gap-2.5 text-sm text-slate-700">
          <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          <span>
            {t('stayConnected.consent')}
            <span className="block text-xs text-slate-500">{t('stayConnected.consent_note')}</span>
          </span>
        </label>
        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{error}</p>}
        <button type="submit" disabled={busy} className="w-full rounded-xl bg-gold-500 px-6 py-4 text-lg font-extrabold text-brand-950 shadow-md disabled:opacity-60" data-testid="start-continue">
          {t('startPage.continue')} <span aria-hidden>→</span>
        </button>
        <p className="text-center text-sm text-slate-600">{t('startPage.next')}</p>
        <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-3 pt-1 text-sm font-semibold">
          <Link to="/contact" className="text-brand-700 underline">{t('startPage.talk')}</Link>
          <Link to="/member/login" className="text-brand-700 underline">{t('startPage.sign_in')}</Link>
        </div>
      </form>
    </main>
  );
}
