import { isStoreApp } from '../lib/storeApp';

// In the Google Play version, the reward is called "study points" everywhere (decided by the founder on 15 December 2026), never
// "King's Tokens". Applied to every translated text on the way out, only in that version; the website and the web app are unchanged.

// Texts about the reward that say only "tokens" / "jetons" (never the login or setup tokens, which keep their words).
const LOWERCASE_KEYS = /^(tokenRanking\.|clinicPage\.tokens_earned|daily\.earned_double|daily\.list_double)/;

const cap = (word: string, at: number, text: string) => {
  const startOfSentence = at === 0 || /[.!?:]\s*$/.test(text.slice(0, at)) || /\n\s*$/.test(text.slice(0, at));
  return startOfSentence ? word.charAt(0).toUpperCase() + word.slice(1) : word;
};

export function storeWords(value: string, key = ''): string {
  let out = value
    .replace(/King['’]s Tokens/g, (m, at: number, text: string) => cap('study points', at, text))
    .replace(/King['’]s Token/g, (m, at: number, text: string) => cap('study point', at, text))
    .replace(/Jetons du Roi/g, (m, at: number, text: string) => cap('points d’étude', at, text))
    .replace(/Jeton du Roi/g, (m, at: number, text: string) => cap('point d’étude', at, text));
  if (LOWERCASE_KEYS.test(key)) {
    out = out
      .replace(/\b(Tokens|tokens)\b/g, (m, w: string, at: number, text: string) => cap('points', at, text))
      .replace(/\b(Token|token)\b/g, (m, w: string, at: number, text: string) => cap('point', at, text))
      .replace(/\b[Jj]etons\b/g, (m, at: number, text: string) => cap('points d’étude', at, text))
      .replace(/\b[Jj]eton\b/g, (m, at: number, text: string) => cap('point d’étude', at, text));
  }
  return out;
}

export const storeWordingProcessor = {
  type: 'postProcessor' as const,
  name: 'storeWording',
  process(value: string, key: string | string[]) {
    if (typeof value !== 'string' || !isStoreApp()) return value;
    return storeWords(value, Array.isArray(key) ? String(key[0] ?? '') : String(key ?? ''));
  },
};
