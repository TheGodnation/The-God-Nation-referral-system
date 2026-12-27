import { privacyPath } from '../lib/storeApp';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { noteSignIn } from '../lib/accountDeletion';
import { useMemberAuth } from '../lib/MemberAuthContext';
import { GoogleOrOpenInBrowser } from '../components/GoogleOrOpenInBrowser';
import { recordStep } from '../lib/trackVisit';
import { startDetails } from '../lib/startDetails';
import { Trans, useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { PlayStoreButton } from '../components/PlayStoreButton';
import { ContinueIfSignedIn } from '../components/ContinueIfSignedIn';
import { PasswordInput } from '../components/PasswordInput';
import { WhatsAppNeeded } from '../components/WhatsAppNeeded';
import { emailIsWellFormed } from '../lib/emailShape';
import { PhoneInput } from '../components/PhoneInput';
import { api, ApiError } from '../lib/api';
import { CodeEntry } from '../components/member/CodeEntry';
import { useEmailTypoCheck } from '../components/EmailTypoHint';
import { usePublicSettings } from '../lib/usePublicSettings';
import { adsConfigured, getFbp, newAdEventId, trackAd } from '../lib/adsTracking';

// Step 1 of joining the community: email, phone and a password. The server
// always gives the same reply (it never says whether someone is already
// known), so after submitting we simply tell the visitor to check their
// email. Step 2 (name + location) happens after they click the emailed
// link/code — from then on they sign back in with this password; a code is
// never sent again just to sign in.
export function MemberSignupPage() {
  return (
    <ContinueIfSignedIn sendStaff={false}>
      <MemberSignupPageInner />
    </ContinueIfSignedIn>
  );
}

function MemberSignupPageInner() {
  const { t, i18n } = useTranslation();
  // Counted for the growth report: someone opened the sign-up form (once per visitor per day, on the server).
  useEffect(() => recordStep('signup_open'), []);
  const [email, setEmail] = useState('');
  // Someone who came through "Start here" has already typed their number.
  const [startWhatsapp] = useState(() => startDetails().whatsapp);
  const [whatsapp, setWhatsapp] = useState(startWhatsapp);
  const [password, setPassword] = useState('');
  const [consentWhatsapp, setConsentWhatsapp] = useState(false);
  const [consentAds, setConsentAds] = useState(false);
  // Required (Google Play asks apps where people post to have them accept terms first): never ticked in advance.
  const [acceptTerms, setAcceptTerms] = useState(false);
  // The community is for people aged 13 and over (the central admin, 16 December 2026): a tick, never pre-ticked.
  const [confirmAge, setConfirmAge] = useState(false);
  const settings = usePublicSettings();
  const showAds = adsConfigured(settings.ads);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const emailTypo = useEmailTypoCheck(email, setEmail);
  const navigate = useNavigate();
  const { refresh } = useMemberAuth();
  // The private "Start here" link carries a key (?g=…): someone being guided personally goes straight in, with no emailed code.
  // It is kept for this visit only, so the person can move between the guide and this page.
  const [params] = useSearchParams();
  const fromLink = params.get('g');
  let guidedKey = fromLink;
  try {
    if (fromLink) sessionStorage.setItem('godnation:guided', fromLink);
    else guidedKey = sessionStorage.getItem('godnation:guided');
  } catch {
    /* no storage: the key in the address is still used */
  }

  // "Continue with Google" (see GoogleAccess): signed in already, so go straight into the app.
  async function finishGoogle(res: unknown) {
    noteSignIn(res);
    await refresh();
    navigate('/member/chats', { replace: true });
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!emailIsWellFormed(email.trim())) {
      setError(t('memberSignup.error_email'));
      return;
    }
    if (!whatsapp.trim()) {
      setError(t('memberSignup.error_phone'));
      return;
    }
    if (password.length < 8) {
      setError(t('memberSignup.error_password'));
      return;
    }
    if (!acceptTerms) {
      setError(t('memberSignup.error_terms'));
      return;
    }
    if (!confirmAge) {
      setError(t('memberSignup.error_age'));
      return;
    }
    if (!emailTypo.confirmBeforeSubmit()) return;
    setSubmitting(true);
    try {
      const language = i18n.language?.startsWith('fr') ? 'fr' : 'en';
      const ads = showAds && consentAds;
      const adEventId = newAdEventId();
      const res = await api.post<{ member?: unknown } | null>('/api/member/auth/signup', {
        email: email.trim(), whatsapp: whatsapp.trim(), password, language, consentWhatsapp, acceptTerms: true,
        ...(ads ? { consentAds: true, adEventId, fbp: getFbp() } : {}),
        ...(guidedKey ? { guidedKey } : {}),
      });
      trackAd('Lead', adEventId);
      // Joined through the private link: already signed in, so go straight on (the details form comes next, as ever).
      if (res && typeof res === 'object' && 'member' in res && res.member) {
        await finishGoogle(res);
        return;
      }
      setSent(true);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'INVALID_PHONE') setError(t('memberSignup.error_phone'));
      else if (err instanceof ApiError && err.code === 'INVALID_PASSWORD') setError(t('memberSignup.error_password'));
      else if (err instanceof ApiError && err.code === 'INVALID_INPUT') setError(t('memberSignup.error_email'));
      else if (err instanceof ApiError && err.code === 'TERMS_REQUIRED') setError(t('memberSignup.error_terms'));
      else setError(t('memberSignup.error_generic'));
    } finally {
      setSubmitting(false);
    }
  }

  const form = (
    <form onSubmit={onSubmit} className="space-y-2.5" noValidate>
      <div>
        <p className="mb-1.5 text-[14px] leading-snug text-slate-600" data-testid="signup-email-check">{t('memberSignup.email_check')}</p>
        <label className="sr-only" htmlFor="signup-email">
          {t('memberSignup.email_label')}
        </label>
        <input
          id="signup-email"
          type="email"
          className="input"
          placeholder={t('memberSignup.email_placeholder') ?? 'you@example.com'}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          onBlur={emailTypo.onBlur}
          required
          autoComplete="email"
        />
        {emailTypo.hint}
      </div>
      <div>
        <WhatsAppNeeded guided={Boolean(guidedKey)} />
        <label className="sr-only" htmlFor="signup-phone">
          {t('memberSignup.phone_label')}
        </label>
        <PhoneInput id="signup-phone" initial={startWhatsapp} onChange={setWhatsapp} required />
      </div>
      <div>
        <label className="sr-only" htmlFor="signup-password">
          {t('memberSignup.password_label')}
        </label>
        <PasswordInput id="signup-password" value={password} onChange={setPassword} autoComplete="new-password" placeholder={t('memberSignup.password_placeholder') ?? ''} />
      </div>

      <label className="flex items-start gap-2 text-xs leading-4 text-slate-700" data-testid="signup-terms">
        <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={acceptTerms} onChange={(e) => setAcceptTerms(e.target.checked)} required aria-required="true" />
        <span>
          <Trans
            i18nKey="memberSignup.accept_terms"
            components={{
              terms: <Link to="/terms" target="_blank" rel="noopener" className="font-medium text-brand-700 underline" />,
              privacy: <Link to={privacyPath()} target="_blank" rel="noopener" className="font-medium text-brand-700 underline" />,
            }}
          />
        </span>
      </label>

      <label className="flex items-start gap-2 text-xs leading-4 text-slate-700" data-testid="signup-age">
        <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={confirmAge} onChange={(e) => setConfirmAge(e.target.checked)} required aria-required="true" />
        <span>{t('memberSignup.confirm_age')}</span>
      </label>

      <div className="space-y-1.5" data-testid="signup-consent">
        <label className="flex items-start gap-2 text-xs leading-4 text-slate-700">
          <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={consentWhatsapp} onChange={(e) => setConsentWhatsapp(e.target.checked)} />
          <span>{t('memberSignup.consent_whatsapp')}</span>
        </label>
        {showAds && (
          <label className="flex items-start gap-2 text-xs leading-4 text-slate-700">
            <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={consentAds} onChange={(e) => setConsentAds(e.target.checked)} data-testid="signup-consent-ads" />
            <span>{t('memberSignup.consent_ads')}</span>
          </label>
        )}
      </div>

      {error && (
        <div role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
          {error}
        </div>
      )}

      <button type="submit" className="btn-primary w-full" disabled={submitting}>
        {submitting ? t('memberSignup.submitting') : guidedKey ? t('memberSignup.submit_guided') : t('memberSignup.submit')}
      </button>
    </form>
  );

  return (
    <PageShell whatsapp minimal compact>
      <section className="mx-auto max-w-sm px-4 py-3">
        <h1 className="text-xl font-bold leading-tight text-brand-900">{t('memberSignup.title')}</h1>
        <p className="mb-2.5 mt-0.5 text-xs text-slate-500">{t('memberSignup.subtitle')}</p>
        {!sent && <PlayStoreButton />}

        {sent ? (
          <>
            <div role="status" className="mt-4 space-y-2 rounded-lg bg-green-50 px-4 py-3 text-sm text-green-800">
              <p className="font-medium">{t('memberSignup.sent_title')}</p>
              <p>{t('memberSignup.sent_message', { email: email.trim() })}</p>
            </div>
            <CodeEntry email={email.trim()} onChangeEmail={() => setSent(false)} />
          </>
        ) : (
          <GoogleOrOpenInBrowser
            onSignedIn={(res) => void finishGoogle(res)}
            onCodeRequired={(codeAddress) => {
              setEmail(codeAddress);
              setSent(true);
            }}
          >
            {form}
          </GoogleOrOpenInBrowser>
        )}

        <p className="mt-3 text-center text-sm text-slate-500">
          {t('memberSignup.have_account')}{' '}
          <Link to="/member/login" className="font-medium text-brand-700 underline">
            {t('memberSignup.sign_in_link')}
          </Link>
        </p>
      </section>
    </PageShell>
  );
}
