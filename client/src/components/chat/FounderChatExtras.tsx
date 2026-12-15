import { useTranslation } from 'react-i18next';
import { useStoreApp } from '../../lib/storeApp';
import { JourneyDots, useMyJourney } from '../learn/JourneyDots';

// In a student's private chat with the founder: a thin "Your journey" line with the dots of the books, so the walk with the founder
// is always in view; and, until the person has written anything, four taps that fill the writing box with a first sentence.

export function WalkingStrip() {
  const { t } = useTranslation();
  const journey = useMyJourney();
  if (!journey) return null;
  return (
    <div className="shrink-0 border-b border-slate-200 bg-slate-50 px-3 pb-2.5 pt-2" data-testid="walking-strip">
      <small className="mb-1.5 block text-[11.5px] font-extrabold text-brand-900">{t('walk.journey', { done: journey.done, total: journey.total })}</small>
      <JourneyDots journey={journey} />
    </div>
  );
}

export function QuickAsk({ onPick }: { onPick: (text: string) => void }) {
  const { t } = useTranslation();
  const store = useStoreApp();
  const items: [string, string][] = [
    [t('walk.q_books'), t('walk.q_books_text')],
    [t('walk.q_start'), t('walk.q_start_text')],
    // The Play Store app shows nothing about payments.
    ...(!store ? [[t('walk.q_pay'), t('walk.q_pay_text')] as [string, string]] : []),
    [t('walk.q_other'), t('walk.q_other_text')],
  ];
  return (
    <div className="shrink-0 bg-white/95 px-3 pb-1 pt-2" data-testid="quick-ask">
      <small className="mb-1.5 block text-[11.5px] font-bold text-slate-500">{t('walk.ask_title')}</small>
      <div className="flex flex-wrap gap-1.5">
        {items.map(([label, text]) => (
          <button key={label} type="button" onClick={() => onPick(text)} className="rounded-full border border-brand-200 bg-brand-50 px-3 py-1.5 text-[13px] font-bold text-brand-900" data-testid="quick-ask-chip">
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
