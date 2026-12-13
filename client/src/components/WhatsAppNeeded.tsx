import { useTranslation } from 'react-i18next';

// Above the WhatsApp number box on the join pages (asked by the central admin on 13 December 2026): in bold, why the number is
// needed, so nobody takes the box for an ordinary phone field and skips the point of it.
export function WhatsAppNeeded() {
  const { t } = useTranslation();
  return (
    <div className="mb-1.5" data-testid="whatsapp-needed">
      <p className="flex items-center gap-1.5 text-[15.5px] font-extrabold leading-tight text-brand-900" aria-hidden="true">
        <span className="text-[#25D366]">●</span>
        {t('memberSignup.whatsapp_title')}
      </p>
      <p className="mt-0.5 text-[13px] leading-[1.15rem] text-slate-700" data-testid="whatsapp-why">{t('memberSignup.whatsapp_why')}</p>
    </div>
  );
}
