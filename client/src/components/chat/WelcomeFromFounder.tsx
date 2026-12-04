import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { plainPreview } from '../../lib/richText';

// For a brand-new member: the founder's welcome message, right under the banner, before everything else. It shows while that
// private chat still has unread messages, so it goes away by itself once the member has opened it.
export function WelcomeFromFounder({ conversationId, preview }: { conversationId: string; preview: string | null }) {
  const { t } = useTranslation();
  return (
    <Link
      to={`/member/chats/private/${conversationId}`}
      className="mb-4 block rounded-3xl border-2 border-gold-400 bg-amber-50/70 p-4 shadow-[0_8px_22px_rgba(224,176,39,0.22)] transition active:scale-[0.99]"
      data-testid="welcome-from-founder"
    >
      <p className="text-[13px] font-extrabold tracking-wide text-amber-900">{t('chatsPage.welcome_card_title')}</p>
      <div className="mt-2 flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate rounded-2xl bg-white px-3 py-2 text-[14.5px] text-slate-800" data-testid="welcome-preview">
          {preview ? plainPreview(preview) : '…'}
        </span>
        <span className="shrink-0 rounded-full bg-gradient-to-b from-brand-500 to-brand-600 px-3.5 py-1.5 text-[13.5px] font-extrabold text-white shadow-md">{t('chatsPage.welcome_card_button')}</span>
      </div>
    </Link>
  );
}
