import { useTranslation } from 'react-i18next';
import { WhatsAppIcon } from './Icons';
import { usePublicSettings } from '../lib/usePublicSettings';
import { withPrefilledMessage } from '../lib/whatsapp';

// The round green WhatsApp button in the corner of the public pages (home, teachings, announcements, articles, contact, join,
// sign-in…): one tap opens a WhatsApp chat with the ministry's contact (the "Support WhatsApp" set in Admin → Settings), with a
// first message already typed in the visitor's language. On a computer it also says "WhatsApp". Nothing shows until a number is set.
export function WhatsAppContactButton() {
  const { t } = useTranslation();
  const { supportWhatsappUrl } = usePublicSettings();
  if (!supportWhatsappUrl) return null;
  return (
    <a
      href={withPrefilledMessage(supportWhatsappUrl, t('assistance.public_message'))}
      target="_blank"
      rel="noreferrer"
      aria-label={t('assistance.public_aria') ?? ''}
      title={t('assistance.public_aria') ?? ''}
      data-testid="whatsapp-contact"
      className="fixed z-30 flex items-center gap-2 rounded-full border-2 border-white bg-[#25D366] p-3 font-bold text-white shadow-xl shadow-black/25 transition hover:bg-[#1ebe5b] focus:outline-none focus-visible:ring-4 focus-visible:ring-green-300 sm:py-3 sm:pl-3.5 sm:pr-5 print:hidden"
      style={{ right: '1rem', bottom: 'calc(env(safe-area-inset-bottom) + 1rem)' }}
    >
      <WhatsAppIcon className="h-7 w-7" />
      <span className="hidden sm:inline">WhatsApp</span>
    </a>
  );
}
