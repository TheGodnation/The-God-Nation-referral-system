import type { ScoreLabel } from '../chat/types';

// Shared bits of the Dominion Clinic daily teaching: the colour of each rating, and how a time is shown.

export const LABEL_TONE: Record<ScoreLabel, string> = {
  EXCELLENT: 'bg-green-600 text-white',
  VERY_GOOD: 'bg-emerald-500 text-white',
  GOOD: 'bg-sky-500 text-white',
  KEEP_GOING: 'bg-amber-500 text-white',
  POOR: 'bg-slate-500 text-white',
};

/** "Thursday 07:25" in the reader's own language and time. */
export function whenText(iso: string, language: string): string {
  return new Date(iso).toLocaleString(language.startsWith('fr') ? 'fr-FR' : 'en-GB', { weekday: 'long', hour: '2-digit', minute: '2-digit' });
}

/** Tokens shown without needless decimals. */
export const tokenText = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
