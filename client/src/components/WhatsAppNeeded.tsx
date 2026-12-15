import { useTranslation } from 'react-i18next';

// Above the WhatsApp number box on the join pages (asked by the central admin on 13 December 2026): one bold sentence, nothing else.
export function WhatsAppNeeded({ guided = false }: { guided?: boolean }) {
  const { t } = useTranslation();
  return (
    <p className="mb-1.5 text-[15px] font-extrabold leading-snug text-brand-900" data-testid="whatsapp-why">
      {guided ? t('memberSignup.whatsapp_guided') : t('memberSignup.whatsapp_why')}
    </p>
  );
}
