import { useTranslation } from 'react-i18next';
import { REACTION_EMOJI, type ReactionKind } from './GatheringCard';

const KINDS: ReactionKind[] = ['AMEN', 'POWER', 'GLORY', 'LOVE'];

/**
 * The four reaction buttons (Amen, Power, Glory, Love), always with a sentence that says who they are for: "React to Marie's
 * sharing", "React to the closing word", "React to the whole room". What was already given to it shows under each button.
 */
export function ReactionPanel({ what, counts, onReact, tone = 'dark' }: { what: string; counts?: Record<ReactionKind, number>; onReact: (kind: ReactionKind) => void; tone?: 'dark' | 'gold' | 'light' }) {
  const { t } = useTranslation();
  const light = tone === 'light';
  return (
    <div className={`mt-3 border-t pt-3 ${tone === 'gold' ? 'border-gold-400/30' : tone === 'light' ? 'border-indigo-100' : 'border-white/15'}`} data-testid="room-reactions-panel">
      <p className={`mb-2 text-[12.5px] font-extrabold ${light ? 'text-slate-900' : 'text-white'}`} data-testid="react-target">
        {t('room.react_to')} <span className={light ? 'text-brand-700' : 'text-gold-400'}>{what}</span>
      </p>
      <div className="flex justify-between gap-2" data-testid="room-reactions">
        {KINDS.map((k) => (
          <button key={k} type="button" onClick={() => onReact(k)} className={`flex flex-1 flex-col items-center justify-center rounded-2xl py-2 text-[22px] active:scale-95 ${light ? 'bg-white shadow-sm' : 'bg-white/10'}`} data-testid={`react-${k}`}>
            {REACTION_EMOJI[k]}
            <small className={`text-[9.5px] font-extrabold uppercase ${light ? 'text-slate-500' : 'text-indigo-200'}`}>{t(`room.react_${k.toLowerCase()}`)}</small>
            {counts && counts[k] > 0 && <em className={`text-[11px] font-extrabold not-italic ${light ? 'text-amber-700' : 'text-gold-400'}`}>{counts[k]}</em>}
          </button>
        ))}
      </div>
    </div>
  );
}
