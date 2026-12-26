import { useTranslation } from 'react-i18next';
import type { Caption, CaptionChoice } from '../../lib/useLiveCaptions';

// The captions under the speaker: the words in the reader's language (large), the original in small italic letters, and a note that the
// translation is automatic. English, Français or Off at the top. See docs/live-events/captions-design.html.

export function CaptionPanel({ lines, choice, onChoice, compact = false }: { lines: Caption[]; choice: CaptionChoice; onChoice: (c: CaptionChoice) => void; compact?: boolean }) {
  const { t } = useTranslation();
  const chip = (c: CaptionChoice, label: string) => (
    <button key={c} type="button" onClick={() => onChoice(c)} aria-pressed={choice === c} className={`rounded-full border px-3 py-1 text-[11px] font-bold ${choice === c ? 'border-gold-400 bg-gold-400 text-brand-950' : 'border-white/30 bg-white/10 text-white/80'}`}>
      {label}
    </button>
  );
  const shown = lines.slice(-3);
  const newest = shown[shown.length - 1];
  return (
    <section aria-label={t('live.captions', 'Captions')} className="mx-4 mt-3" data-testid="live-captions">
      <div className="mb-2 flex items-center justify-center gap-1.5">
        <span className="text-[11px] font-bold text-white/70">{t('live.captions', 'Captions')}</span>
        {chip('en', 'English')}
        {chip('fr', 'Français')}
        {chip('off', t('live.captionsOff', 'Off'))}
      </div>
      {choice !== 'off' && (
        <div className={`rounded-2xl border border-white/15 bg-white/10 ${compact ? 'p-3' : 'p-4'}`}>
          {shown.length === 0 ? (
            <p className="text-center text-sm text-white/60">{t('live.captionsWaiting', 'The captions will appear here while someone speaks.')}</p>
          ) : (
            shown.map((c) => {
              const mainText = choice === 'fr' ? c.fr : c.en;
              const same = c.lang === choice;
              const isNewest = c === newest;
              return (
                <div key={c.id} className={isNewest ? 'mt-1' : 'mb-2 opacity-60'}>
                  <p className={`${isNewest ? (compact ? 'text-base' : 'text-xl') : 'text-sm'} font-bold leading-snug`}>{mainText}</p>
                  {!same && isNewest && <p className="mt-1 text-xs italic text-white/60">{c.original}</p>}
                </div>
              );
            })
          )}
          {shown.length > 0 && <p className="mt-2 text-[11px] text-white/50">✨ {t('live.captionsAuto', 'Automatic translation')}</p>}
        </div>
      )}
    </section>
  );
}
