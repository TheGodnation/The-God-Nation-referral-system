import { describe, it, expect } from 'vitest';
import en from '../i18n/en.json';
import fr from '../i18n/fr.json';

// A French reader downloads only the French file before the app opens (no English fallback), so every key must exist in both.
function keys(obj: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? keys(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`]));
}

describe('English and French texts', () => {
  it('have exactly the same keys', () => {
    const e = new Set(keys(en));
    const f = new Set(keys(fr));
    expect([...e].filter((k) => !f.has(k))).toEqual([]);
    expect([...f].filter((k) => !e.has(k))).toEqual([]);
  });
});
