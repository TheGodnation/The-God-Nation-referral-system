import { isNativeShell, nativeGoogleSupported } from '../lib/nativeShell';
import { noteSignIn } from '../lib/accountDeletion';
import { useState } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { ContinueIfSignedIn } from '../components/ContinueIfSignedIn';
import { PasswordInput } from '../components/PasswordInput';
import { CodeEntry } from '../components/member/CodeEntry';
import { api, ApiError } from '../lib/api';
import { useMemberAuth } from '../lib/MemberAuthContext';
import { useEmailTypoCheck } from '../components/EmailTypoHint';
import { GoogleOrOpenInBrowser } from '../components/GoogleOrOpenInBrowser';

// Member sign-in: email + password, the ordinary way back in once someone
// has already signed up. "Forgot password, or never set one?" switches to
// the one other place a code is ever sent after sign-up — it always shows
// that link, never only when the password attempt fails, so offering it is
// never itself a sign of anything.
export function MemberLoginPage() {
  return (
    <ContinueIfSignedIn sendStaff={false}>
      <MemberLoginPageInner />
    </ContinueIfSignedIn>
  );
}

function MemberLoginPageInner() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { refresh } = useMemberAuth();

  // "Continue where you stopped" link (sent on WhatsApp to someone who did not finish registering): they already have an
  // account, so it starts on the email-code step with a welcome-back note, not on the password form.
  const [params] = useSearchParams();
  const continueMode = params.get('continue') === '1';
  const [mode, setMode] = useState<'password' | 'code-request' | 'code-entry' | 'device-code'>(continueMode ? 'code-request' : 'password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [codeEmail, setCodeEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const emailTypo = useEmailTypoCheck(email, setEmail);

  async function onSubmitPassword(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const clean = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(clean)) {
      setError(t('memberLogin.error_email'));
      return;
    }
    if (!emailTypo.confirmBeforeSubmit()) return;
    setSubmitting(true);
    try {
      const res = await api.post<{ codeRequired?: boolean }>('/api/member/auth/login', { email: clean, password });
      // A protected profile on a new phone: the code emailed to it too.
      if (res?.codeRequired) {
        setCodeEmail(clean);
        setMode('device-code');
        return;
      }
      noteSignIn(res);
      await refresh();
      navigate('/member/chats', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'INVALID_CREDENTIALS' ? t('memberLogin.error_credentials') : t('memberLogin.error_generic'));
    } finally {
      setSubmitting(false);
    }
  }

  // "Continue with Google" (see GoogleAccess): once the server has signed the person in, enter the app.
  async function finishGoogle(res: unknown) {
    noteSignIn(res);
    await refresh();
    navigate('/member/chats', { replace: true });
  }

  async function onRequestCode(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const clean = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(clean)) {
      setError(t('memberLogin.error_email'));
      return;
    }
    if (!emailTypo.confirmBeforeSubmit()) return;
    setSubmitting(true);
    try {
      await api.post('/api/member/auth/request-code', { email: clean });
      setCodeEmail(clean);
      setMode('code-entry');
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'INVALID_EMAIL' ? t('memberLogin.error_email') : t('memberLogin.error_generic'));
    } finally {
      setSubmitting(false);
    }
  }

  const emailForm = (
    <form onSubmit={mode === 'password' ? onSubmitPassword : onRequestCode} className="space-y-3" noValidate>
      <div>
        <label className="sr-only" htmlFor="member-email">
          {t('memberLogin.email_label')}
        </label>
        <input
          id="member-email"
          type="email"
          className="input"
          placeholder={t('memberLogin.email_placeholder') ?? ''}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          onBlur={emailTypo.onBlur}
          required
          autoComplete="email"
        />
        {emailTypo.hint}
      </div>

      {mode === 'password' && (
        <div>
          <label className="sr-only" htmlFor="member-password">
            {t('memberLogin.password_label')}
          </label>
          <PasswordInput id="member-password" value={password} onChange={setPassword} autoComplete="current-password" placeholder={t('memberLogin.password_label') ?? ''} />
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
          {error}
        </div>
      )}

      <button type="submit" className="btn-primary w-full" disabled={submitting}>
        {submitting
          ? t('memberLogin.submitting')
          : t(mode === 'password' ? 'memberLogin.submit' : 'memberLogin.submit_code')}
      </button>

      {mode === 'password' ? (
        <button type="button" className="block w-full text-center text-sm text-brand-700 underline" onClick={() => { setError(null); setMode('code-request'); }}>
          {t('memberLogin.forgot_password_link')}
        </button>
      ) : (
        <button type="button" className="block w-full text-center text-sm text-slate-500 underline" onClick={() => { setError(null); setMode('password'); }}>
          {t('memberLogin.back_to_password_link')}
        </button>
      )}
    </form>
  );

  return (
    <PageShell whatsapp minimal compact>
      <section className="mx-auto max-w-sm px-4 py-4">
        {continueMode && (
          <p role="status" className="mb-3 rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-900" data-testid="continue-banner">
            🙏 {t('memberLogin.continue_banner')}
          </p>
        )}
        <h1 className="text-xl font-bold leading-tight text-brand-900">{t('memberLogin.title')}</h1>
        <p className="mb-3 mt-0.5 text-xs text-slate-500">
          {t(mode === 'password' ? 'memberLogin.subtitle_password' : 'memberLogin.subtitle_code')}
        </p>

        {mode === 'device-code' ? (
          <div className="space-y-3">
            <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
              🔐 {t('memberLogin.device_code_note', { email: codeEmail })}
            </p>
            <CodeEntry email={codeEmail} onChangeEmail={() => setMode('password')} />
          </div>
        ) : mode === 'code-entry' ? (
          <CodeEntry email={codeEmail} onChangeEmail={() => setMode('password')} requirePassword />
        ) : mode === 'password' ? (
          <GoogleOrOpenInBrowser
            onSignedIn={(res) => void finishGoogle(res)}
            onCodeRequired={(codeAddress) => {
              setCodeEmail(codeAddress);
              setMode('device-code');
            }}
          >
            {emailForm}
          </GoogleOrOpenInBrowser>
        ) : (
          emailForm
        )}

        {isNativeShell() && !nativeGoogleSupported() && mode === 'password' && (
          <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600" data-testid="app-google-note">
            {t('memberLogin.app_google_note')}
          </p>
        )}

        <p className="mt-3 text-center text-sm text-slate-500">
          {t('memberLogin.new_here')}{' '}
          <Link to="/member/join" className="font-medium text-brand-700 underline">
            {t('memberLogin.join_link')}
          </Link>
        </p>
      </section>
    </PageShell>
  );
}
