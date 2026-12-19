import { describe, it, expect } from 'vitest';
import i18n from '../i18n';

// The reader's own language is loaded first; switching and the other language work without an English fallback for French.
describe('language loading', () => {
  it('has no English fallback for French readers, and English for anything else', () => {
    const fb = (i18n.options.fallbackLng as unknown as (code: string) => string[]);
    expect(fb('fr')).toEqual([]);
    expect(fb('fr-CM')).toEqual([]);
    expect(fb('de')).toEqual(['en']);
  });

  it('answers in the language asked for', async () => {
    await i18n.changeLanguage('fr');
    expect(i18n.t('hub.door_messages')).not.toBe('hub.door_messages');
    await i18n.changeLanguage('en');
    expect(i18n.t('hub.door_messages', { lng: 'fr' })).not.toBe(i18n.t('hub.door_messages', { lng: 'en' }));
  });
});
