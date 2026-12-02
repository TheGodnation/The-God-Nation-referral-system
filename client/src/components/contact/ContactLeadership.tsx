import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';
import { useMemberAuth } from '../../lib/MemberAuthContext';

export type ContactTopic = 'SUPPORT' | 'ACADEMY' | 'JOINING' | 'OTHER';
export const CONTACT_TOPICS: ContactTopic[] = ['SUPPORT', 'ACADEMY', 'JOINING', 'OTHER'];

/** For a signed-in member: opens their private chat with the leadership team (the founder). */
export function useOpenLeadershipChat() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function open() {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ conversationId: string }>('/api/member/contact/leadership-chat', {});
      navigate(`/member/chats/private/${r.conversationId}`);
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'SELF' ? t('contactLeaders.you_are_leader') : t('contactLeaders.failed'));
    } finally {
      setBusy(false);
    }
  }
  return { open, busy, error };
}

/**
 * "Contact The God Nation leadership team": a member taps and a private chat with the founder opens; a visitor goes to the
 * Contact page (with what it is about already chosen).
 */
export function ContactLeadershipLink({ topic, card = false }: { topic?: ContactTopic; card?: boolean }) {
  const { t } = useTranslation();
  const { member } = useMemberAuth();
  const chat = useOpenLeadershipChat();
  const label = t('contactLeaders.link');
  const cls = card ? 'text-sm font-medium text-brand-700 underline' : 'font-semibold text-brand-700 underline';
  const body = member ? (
    <button type="button" className={cls} onClick={() => void chat.open()} disabled={chat.busy} data-testid="contact-leaders">
      {label}
    </button>
  ) : (
    <Link to={`/contact${topic ? `?topic=${topic}` : ''}`} className={cls} data-testid="contact-leaders">
      {label}
    </Link>
  );
  if (card) {
    return (
      <section className="card">
        <h2 className="mb-1 font-semibold text-brand-900">💬 {t('contactLeaders.title')}</h2>
        <p className="mb-2 text-sm text-slate-600">{t('contactLeaders.me_help')}</p>
        {body}
        {chat.error && <p role="alert" className="mt-1 text-sm text-red-700">{chat.error}</p>}
      </section>
    );
  }
  return (
    <p className="text-center text-sm text-slate-600">
      {t('contactLeaders.questions')} {body}
      {chat.error && <span role="alert" className="block text-red-700">{chat.error}</span>}
    </p>
  );
}
