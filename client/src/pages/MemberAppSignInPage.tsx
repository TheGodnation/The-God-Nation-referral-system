import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { GoogleAccess } from '../components/GoogleAccess';
import { CodeEntry } from '../components/member/CodeEntry';
import { api } from '../lib/api';
import { useMemberAuth } from '../lib/MemberAuthContext';
import { noteSignIn } from '../lib/accountDeletion';

// The phone app opens this page in the phone's own browser, where "Continue with Google" works (Google refuses it inside an app).
// Once signed in here, one tap hands the sign-in back to the app: a short code that only the app which asked can use (server
// routes/mobileAuth.ts, /auth/handover). `c` is the SHA-256 of that app's secret, `s` which of the two apps asked.

const APPS = ['godnation', 'godnationtest'];

export function MemberAppSignInPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const challenge = params.get('c') ?? '';
  const scheme = params.get('s') ?? 'godnation';
  const { member, loading, refresh, logout } = useMemberAuth();
  const [busy, setBusy] = useState(false);
  const [back, setBack] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [codeEmail, setCodeEmail] = useState('');
  const asked = /^[a-f0-9]{64}$/.test(challenge) && APPS.includes(scheme);

  async function hand() {
    setBusy(true);
    setError(false);
    try {
      const r = await api.post<{ code: string }>('/api/mobile/auth/handover', { challenge });
      const link = `${scheme}://signin?code=${encodeURIComponent(r.code)}`;
      setBack(link);
      window.location.assign(link);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <PageShell minimal compact>
      <section className="mx-auto max-w-sm px-4 py-6 text-center">
        <h1 className="text-xl font-bold text-brand-900">{t('appSignIn.title')}</h1>
        {!asked ? (
          <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{t('appSignIn.bad')}</p>
        ) : loading ? null : member ? (
          <div className="mt-4 space-y-3">
            <p className="text-base text-slate-800">{t('appSignIn.signed', { name: member.name })}</p>
            {back ? (
              <a href={back} className="btn-primary block w-full">{t('appSignIn.again')}</a>
            ) : (
              <button type="button" className="btn-primary w-full" onClick={() => void hand()} disabled={busy}>
                {busy ? t('appSignIn.opening') : t('appSignIn.open')}
              </button>
            )}
            <p className="text-xs text-slate-500">{t('appSignIn.help')}</p>
            {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{t('appSignIn.failed')}</p>}
            <button type="button" className="text-sm text-slate-500 underline" onClick={() => { setBack(null); void logout(); }}>
              {t('appSignIn.other')}
            </button>
          </div>
        ) : codeEmail ? (
          <div className="mt-4 text-left">
            <p role="status" className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">🔐 {t('memberLogin.device_code_note', { email: codeEmail })}</p>
            <CodeEntry email={codeEmail} to={`/member/app-sign-in?c=${challenge}&s=${scheme}`} onChangeEmail={() => setCodeEmail('')} />
          </div>
        ) : (
          <div className="mt-4">
            <GoogleAccess onSignedIn={(res) => { noteSignIn(res); void refresh(); }} onCodeRequired={setCodeEmail} />
          </div>
        )}
      </section>
    </PageShell>
  );
}
