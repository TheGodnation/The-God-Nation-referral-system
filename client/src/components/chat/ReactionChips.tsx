import { useTranslation } from 'react-i18next';
import { REACTION_EMOJI, type ReactionKind } from './GatheringCard';

const KINDS: ReactionKind[] = ['AMEN', 'POWER', 'GLORY', 'LOVE'];

/**
 * Four small chips under a voice (🙏 Amen, 🔥 Power, 🙌 Glory, ❤️ Love), always visible: tap one to give it to that voice. What it
 * has received shows as a number, and what this person gave shows lit.
 */
export function ReactionChips({ counts, mine, onReact, testId }: { counts?: Record<ReactionKind, number>; mine?: ReactionKind[]; onReact: (kind: ReactionKind) => void; testId: string }) {
  const { t } = useTranslation();
  return (
    <div className="mt-1.5 flex gap-1.5" data-testid={`${testId}-chips`}>
      {KINDS.map((k) => {
        const lit = Boolean(mine?.includes(k));
        const n = counts?.[k] ?? 0;
        return (
          <button
            key={k}
            type="button"
            onClick={() => onReact(k)}
            aria-pressed={lit}
            aria-label={`${t(`room.react_${k.toLowerCase()}`)}${n > 0 ? ` ${n}` : ''}`}
            className={`flex min-w-0 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-full border px-1 py-1 text-[11.5px] font-bold active:scale-95 ${lit ? 'border-gold-400 bg-amber-50 text-amber-900' : 'border-slate-200 bg-slate-50 text-slate-700'}`}
            data-testid={`${testId}-${k}`}
          >
            <span aria-hidden="true">{REACTION_EMOJI[k]}</span>
            <span className="truncate">{t(`room.react_${k.toLowerCase()}`)}</span>
            {n > 0 && <b className="text-amber-700">{n}</b>}
          </button>
        );
      })}
    </div>
  );
}
