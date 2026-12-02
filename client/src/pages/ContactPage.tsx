import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { useDocumentMeta } from '../lib/useDocumentMeta';
import { api, ApiError } from '../lib/api';
import { useMemberAuth } from '../lib/MemberAuthContext';
import { CONTACT_TOPICS, useOpenLeadershipChat, type ContactTopic } from '../components/contact/ContactLeadership';

// "Contact The God Nation leadership team". A signed-in member is offered their private chat with the founder; a visitor fills
// a short form — name, WhatsApp number (email optional), what it is about, message — that lands in the founder's app with an
// alert (and the email, as before). The recipient is never client-controlled. A hidden honeypot field (`website`) keeps bots out.
export function ContactPage() {
  const { t, i18n } = useTranslation();
  const { member } = useMemberAuth();
  const chat = useOpenLeadershipChat();
  const [params] = useSearchParams();
  const preset = params.get('topic');
  const [name, setName] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [email, setEmail] = useState('');
  const [topic, setTopic] = useState<ContactTopic>(CONTACT_TOPICS.includes(preset as ContactTopic) ? (preset as ContactTopic) : 'OTHER');
  const [message, setMessage] = useState('');
  const [website, setWebsite] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  useDocumentMeta(t('contactLeaders.title'), t('contactLeaders.subtitle'));

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (whatsapp.replace(/\D/g, '').length < 8 && !email.trim()) return setError(t('contactLeaders.need_reach'));
    setSubmitting(true);
    try {
      await api.post('/api/contact', {
        name,
        whatsapp: whatsapp.trim(),
        email: email.trim(),
        topic,
        message,
        language: i18n.language.startsWith('fr') ? 'fr' : 'en',
        website,
      });
      setSent(true);
      setName('');
      setWhatsapp('');
      setEmail('');
      setMessage('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('contact.error_generic'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <PageShell whatsapp>
      <section className="mx-auto max-w-md px-4 py-12">
        <h1 className="text-2xl font-bold text-brand-900">{t('contactLeaders.title')}</h1>
        <p className="mt-2 text-sm text-slate-600">{t('contactLeaders.subtitle')}</p>

        {member ? (
          <div className="card mt-6 space-y-3" data-testid="contact-member">
            <p className="text-slate-700">{t('contactLeaders.member_text')}</p>
            <button type="button" className="btn-primary w-full py-3 text-lg font-bold" onClick={() => void chat.open()} disabled={chat.busy}>
              💬 {t('contactLeaders.member_button')}
            </button>
            {chat.error && <p role="alert" className="text-sm text-red-700">{chat.error}</p>}
          </div>
        ) : sent ? (
          <div role="status" className="mt-6 rounded-lg bg-green-50 px-4 py-3 text-sm font-medium text-green-800">
            {t('contactLeaders.success')}
          </div>
        ) : (
          <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
            <div className="absolute -left-[9999px]" aria-hidden="true">
              <label htmlFor="website">Website</label>
              <input id="website" name="website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
            </div>

            <div>
              <label className="label" htmlFor="contact-name">{t('contact.name_label')}</label>
              <input id="contact-name" className="input" value={name} onChange={(e) => setName(e.target.value)} required maxLength={200} autoComplete="name" />
            </div>

            <div>
              <label className="label" htmlFor="contact-whatsapp">{t('contactLeaders.whatsapp_label')}</label>
              <input id="contact-whatsapp" type="tel" inputMode="tel" className="input" placeholder="+237 6XX XX XX XX" value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} maxLength={40} autoComplete="tel" />
            </div>

            <div>
              <label className="label" htmlFor="contact-email">{t('contactLeaders.email_label')}</label>
              <input id="contact-email" type="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
            </div>

            <div>
              <label className="label" htmlFor="contact-topic">{t('contactLeaders.topic_label')}</label>
              <select id="contact-topic" className="input" value={topic} onChange={(e) => setTopic(e.target.value as ContactTopic)}>
                {CONTACT_TOPICS.map((k) => (
                  <option key={k} value={k}>{t(`contactLeaders.topic_${k}`)}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="label" htmlFor="contact-message">{t('contact.message_label')}</label>
              <textarea id="contact-message" className="input" rows={5} value={message} onChange={(e) => setMessage(e.target.value)} required maxLength={5000} />
            </div>

            {error && (
              <div role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
                {error}
              </div>
            )}

            <button type="submit" className="btn-primary w-full" disabled={submitting}>
              {submitting ? t('contact.submitting') : t('contact.submit')}
            </button>
          </form>
        )}
      </section>
    </PageShell>
  );
}
