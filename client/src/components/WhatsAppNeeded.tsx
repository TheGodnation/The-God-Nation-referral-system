import { useTranslation } from 'react-i18next';

// Above the WhatsApp number box on the join pages: one simple line (the central admin, 15 December 2026: no word about a code, not bold).
export function WhatsAppNeeded({ guided = false }: { guided?: boolean }) {
  const { t } = useTranslation();
  return (
    <p className="mb-1.5 text-[14px] leading-snug text-slate-600" data-testid="whatsapp-why">
      {guided ? t('memberSignup.whatsapp_guided') : t('memberSignup.whatsapp_why')}
    </p>
  );
}
