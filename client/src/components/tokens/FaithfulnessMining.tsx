import { useTranslation } from 'react-i18next';

// Faithfulness Mining: how members earn King's Tokens under Proof of Faithfulness (wording approved by the central admin on
// 3 December 2026). No machines, no money: participation in the community's learning.
const STEPS = [
  { key: 'participation', icon: '📖' },
  { key: 'proof', icon: '✅' },
  { key: 'earned', icon: '👑' },
  { key: 'block', icon: '🔏' },
] as const;

export function FaithfulnessMining() {
  const { t } = useTranslation();
  return (
    <section className="card space-y-3" data-testid="faithfulness-mining">
      <div>
        <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-gold-500">{t('tokens.mining_kicker')}</p>
        <h2 className="text-lg font-bold text-brand-900">⛏️ {t('tokens.mining_title')}</h2>
      </div>
      <p className="text-sm leading-relaxed text-slate-700">{t('tokens.mining_intro')}</p>
      <ol className="space-y-2">
        {STEPS.map((s, i) => (
          <li key={s.key} className="flex gap-3 rounded-lg bg-slate-50 p-2.5">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-900 text-sm font-bold text-gold-400">{i + 1}</span>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-brand-900"><span aria-hidden="true">{s.icon}</span> {t(`tokens.mining_${s.key}_title`)}</p>
              <p className="text-sm text-slate-600">{t(`tokens.mining_${s.key}`)}</p>
            </div>
          </li>
        ))}
      </ol>
      <p className="text-sm text-slate-700">{t('tokens.mining_earners')}</p>
    </section>
  );
}
