import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { noteSignIn } from '../lib/accountDeletion';
import { useMemberAuth } from '../lib/MemberAuthContext';
import { GoogleOrOpenInBrowser } from '../components/GoogleOrOpenInBrowser';
import { recordStep } from '../lib/trackVisit';
import { Trans, useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { ContinueIfSignedIn } from '../components/ContinueIfSignedIn';
import { PasswordInput } from '../components/PasswordInput';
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
  const [whatsapp, setWhatsapp] = useState('');
  const [password, setPassword] = useState('');
  const [consentWhatsapp, setConsentWhatsapp] = useState(false);
  const [consentAds, setConsentAds] = useState(false);
  // Required (Google Play asks apps where people post to have them accept terms first): never ticked in advance.
  const [acceptTerms, setAcceptTerms] = useState(false);
  const settings = usePublicSettings();
  const showAds = adsConfigured(settings.ads);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const emailTypo = useEmailTypoCheck(email, setEmail);
  const navigate = useNavigate();
  const { refresh } = useMemberAuth();

  // "Continue with Google" (see GoogleAccess): signed in already, so go straight into the app.
  async function finishGoogle(res: unknown) {
    noteSignIn(res);
    await refresh();
    navigate('/member/chats', { replace: true });
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !/^\S+@\S+\.\S+$/.test(email.trim())) {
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
    if (!emailTypo.confirmBeforeSubmit()) return;
    setSubmitting(true);
    try {
      const language = i18n.language?.startsWith('fr') ? 'fr' : 'en';
      const ads = showAds && consentAds;
      const adEventId = newAdEventId();
      await api.post('/api/member/auth/signup', {
        email: email.trim(), whatsapp: whatsapp.trim(), password, language, consentWhatsapp, acceptTerms: true,
        ...(ads ? { consentAds: true, adEventId, fbp: getFbp() } : {}),
      });
      trackAd('Lead', adEventId);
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

  return (
    <PageShell whatsapp minimal>
      <section className="mx-auto max-w-sm px-4 py-5">
        <h1 className="text-xl font-bold text-brand-900">{t('memberSignup.title')}</h1>
        <p className="mt-1 text-xs text-slate-500">{t('memberSignup.subtitle')}</p>
        {!sent && (
          <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900" data-testid="signup-code-notice">
            ✉️ {t('memberSignup.code_notice')}
          </p>
        )}

        {sent ? (
          <>
            <div role="status" className="mt-6 space-y-2 rounded-lg bg-green-50 px-4 py-3 text-sm text-green-800">
              <p className="font-medium">{t('memberSignup.sent_title')}</p>
              <p>{t('memberSignup.sent_message', { email: email.trim() })}</p>
            </div>
            <CodeEntry email={email.trim()} onChangeEmail={() => setSent(false)} />
          </>
        ) : (
          <>
          <form onSubmit={onSubmit} className="mt-3 space-y-3" noValidate>
            <div>
              <label className="label" htmlFor="signup-email">
                {t('memberSignup.email_label')}
              </label>
              <input
                id="signup-email"
                type="email"
                className="input"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onBlur={emailTypo.onBlur}
                required
                autoComplete="email"
              />
              {emailTypo.hint}
            </div>
            <div>
              <label className="label" htmlFor="signup-phone">
                {t('memberSignup.phone_label')}
              </label>
              <PhoneInput id="signup-phone" onChange={setWhatsapp} required />
              <p className="mt-0.5 text-[11px] leading-4 text-slate-500">{t('memberSignup.phone_hint')}</p>
            </div>
            <div>
              <label className="label" htmlFor="signup-password">
                {t('memberSignup.password_label')}
              </label>
              <PasswordInput id="signup-password" value={password} onChange={setPassword} autoComplete="new-password" />
              <p className="mt-0.5 text-[11px] leading-4 text-slate-500">{t('memberSignup.password_hint')}</p>
            </div>

            <label className="flex items-start gap-2 rounded-lg border border-brand-100 bg-brand-50 px-3 py-2 text-xs text-slate-800" data-testid="signup-terms">
              <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={acceptTerms} onChange={(e) => setAcceptTerms(e.target.checked)} required aria-required="true" />
              <span>
                <Trans
                  i18nKey="memberSignup.accept_terms"
                  components={{
                    terms: <Link to="/terms" target="_blank" rel="noopener" className="font-medium text-brand-700 underline" />,
                    privacy: <Link to="/privacy" target="_blank" rel="noopener" className="font-medium text-brand-700 underline" />,
                  }}
                />
              </span>
            </label>

            <div className="space-y-1.5 rounded-lg bg-slate-50 px-3 py-2" data-testid="signup-consent">
              <label className="flex items-start gap-2 text-xs text-slate-700">
                <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={consentWhatsapp} onChange={(e) => setConsentWhatsapp(e.target.checked)} />
                <span>{t('memberSignup.consent_whatsapp')}</span>
              </label>
              {showAds && (
                <label className="flex items-start gap-2 text-sm text-slate-700">
                  <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={consentAds} onChange={(e) => setConsentAds(e.target.checked)} data-testid="signup-consent-ads" />
                  <span>{t('memberSignup.consent_ads')}</span>
                </label>
              )}
            </div>

            {error && (
              <div role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
                {error}
              </div>
            )}

            <button type="submit" className="btn-primary w-full" disabled={submitting}>
              {submitting ? t('memberSignup.submitting') : t('memberSignup.submit')}
            </button>
          </form>
          <div className="mt-4">
            <GoogleOrOpenInBrowser
              onSignedIn={(res) => void finishGoogle(res)}
              onCodeRequired={(codeAddress) => {
                setEmail(codeAddress);
                setSent(true);
              }}
            />
          </div>
          </>
        )}

        <p className="mt-4 text-center text-sm text-slate-500">
          {t('memberSignup.have_account')}{' '}
          <Link to="/member/login" className="font-medium text-brand-700 underline">
            {t('memberSignup.sign_in_link')}
          </Link>
        </p>
      </section>
    </PageShell>
  );
}
