import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { NotificationBell } from '../components/NotificationBell';
import { MemberNav } from '../components/member/MemberNav';
import { api, ApiError } from '../lib/api';

interface ContactRow {
  id: string;
  name: string;
  email: string | null;
  whatsapp: string | null;
  topic: 'SUPPORT' | 'ACADEMY' | 'JOINING' | 'OTHER';
  message: string;
  language: 'en' | 'fr';
  createdAt: string;
  answeredAt: string | null;
  whatsappUrl: string | null;
  signupUrl: string | null;
}
interface ContactList {
  waiting: ContactRow[];
  answered: ContactRow[];
}

const when = (iso: string, fr: boolean) =>
  new Date(iso).toLocaleString(fr ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// For the founder: the messages visitors sent from the Contact page. Each one: answer on WhatsApp (a greeting already
// written), send the sign-up link to someone who wants to join, or answer by email; then "Answered".
export function MemberContactMessagesPage() {
  const { t, i18n } = useTranslation();
  const fr = i18n.language.startsWith('fr');
  const [data, setData] = useState<ContactList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'waiting' | 'answered'>('waiting');
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    api.get<ContactList>('/api/member/contact/messages').then(setData).catch((err) => setError(err instanceof ApiError && err.status === 403 ? t('contactLeaders.only_leaders') : t('contactLeaders.failed')));
  }, [t]);

  async function mark(id: string, answered: boolean) {
    setBusy(id);
    try {
      setData(await api.post<ContactList>(`/api/member/contact/messages/${id}/answered`, { answered }));
    } catch {
      setError(t('contactLeaders.failed'));
    } finally {
      setBusy(null);
    }
  }

  const rows = data ? data[tab] : [];
  return (
    <PageShell minimal>
      <section className="mx-auto max-w-2xl space-y-4 px-4 py-6">
        <div className="flex items-center justify-between">
          <Link to="/member/me" className="text-sm text-brand-700 hover:underline">← {t('contactLeaders.back')}</Link>
          <NotificationBell />
        </div>
        <h1 className="text-2xl font-bold text-brand-900">📨 {t('contactLeaders.inbox_title')}</h1>
        <p className="text-sm text-slate-600">{t('contactLeaders.inbox_help')}</p>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {!data && !error && <p className="text-center text-slate-400">{t('common.loading')}</p>}
        {data && (
          <>
            <div className="flex gap-2" role="tablist">
              {(['waiting', 'answered'] as const).map((k) => (
                <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`flex-1 rounded-lg px-3 py-2 text-sm font-semibold ${tab === k ? 'bg-brand-700 text-white' : 'bg-slate-100 text-slate-700'}`}>
                  {t(`contactLeaders.tab_${k}`, { count: data[k].length })}
                </button>
              ))}
            </div>
            {rows.length === 0 && <p className="card text-sm text-slate-600">{tab === 'waiting' ? t('contactLeaders.none_waiting') : t('contactLeaders.none_answered')}</p>}
            <ul className="space-y-3">
              {rows.map((m) => (
                <li key={m.id} className="card space-y-2" data-testid={`contact-${m.id}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-brand-900">{m.name}</span>
                    <span className="text-xs text-slate-500">{when(m.createdAt, fr)}</span>
                  </div>
                  <span className="inline-block rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-800">{t(`contactLeaders.topic_${m.topic}`)}</span>
                  <p className="whitespace-pre-wrap text-slate-800">{m.message}</p>
                  <p className="text-xs text-slate-500">
                    {[m.whatsapp ? `WhatsApp ${m.whatsapp}` : null, m.email, m.language === 'fr' ? 'Français' : 'English'].filter(Boolean).join(' · ')}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {m.whatsappUrl && (
                      <a href={m.whatsappUrl} target="_blank" rel="noopener noreferrer" className="rounded-lg bg-[#25D366] px-3 py-1.5 text-sm font-bold text-white no-underline" data-testid="contact-whatsapp">
                        WhatsApp
                      </a>
                    )}
                    {m.signupUrl && (
                      <a href={m.signupUrl} target="_blank" rel="noopener noreferrer" className="rounded-lg border border-[#25D366] px-3 py-1.5 text-sm font-bold text-[#128C7E] no-underline" data-testid="contact-signup">
                        {t('contactLeaders.send_signup')}
                      </a>
                    )}
                    {m.email && (
                      <a href={`mailto:${m.email}`} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 no-underline">
                        {t('contactLeaders.email_button')}
                      </a>
                    )}
                    {tab === 'waiting' ? (
                      <button type="button" className="btn-secondary px-3 py-1.5 text-sm" disabled={busy === m.id} onClick={() => void mark(m.id, true)} data-testid="contact-answered">
                        ✓ {t('contactLeaders.mark_answered')}
                      </button>
                    ) : (
                      <button type="button" className="text-sm text-slate-500 underline" disabled={busy === m.id} onClick={() => void mark(m.id, false)}>
                        {t('contactLeaders.mark_waiting')}
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
        <MemberNav />
      </section>
    </PageShell>
  );
}

/** On the founder's Me page: the way into the visitors' messages, with how many are waiting. Hidden for everyone else. */
export function ContactMessagesMeLink() {
  const { t } = useTranslation();
  const [waiting, setWaiting] = useState<number | null>(null);
  useEffect(() => {
    api.get<ContactList>('/api/member/contact/messages').then((r) => setWaiting(r.waiting.length)).catch(() => setWaiting(null));
  }, []);
  if (waiting === null) return null;
  return (
    <section className="card" data-testid="contact-inbox-me">
      <h2 className="mb-2 font-semibold text-brand-900">📨 {t('contactLeaders.inbox_title')}</h2>
      <Link to="/member/contact-messages" className="text-sm font-medium text-brand-700 underline">
        {waiting > 0 ? t('contactLeaders.inbox_waiting', { count: waiting }) : t('contactLeaders.inbox_none')}
      </Link>
    </section>
  );
}
