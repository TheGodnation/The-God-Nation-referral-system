import { describe, it, expect, afterEach } from 'vitest';
import i18n from '../i18n';
import { storeWords } from '../i18n/storeWording';

// The Play version says "study points", never "King's Tokens" (the website and web app are unchanged).
afterEach(() => {
  sessionStorage.clear();
  void i18n.changeLanguage('en');
});

describe('Study points in the Play version', () => {
  it('replaces the reward\'s name, in English and French, keeping a capital at the start of a sentence', () => {
    expect(storeWords("You earned 12 King's Tokens for this exam.")).toBe('You earned 12 study points for this exam.');
    expect(storeWords("King's Tokens are a reward. Your King's Token balance.")).toBe('Study points are a reward. Your study point balance.');
    expect(storeWords('Vous avez gagné 12 Jetons du Roi pour cet examen.')).toBe('Vous avez gagné 12 points d’étude pour cet examen.');
    expect(storeWords('Jetons du Roi : mode d’emploi')).toBe('Points d’étude : mode d’emploi');
  });

  it('only the reward texts lose "tokens"; a sign-in or reset token keeps its word', () => {
    expect(storeWords('{{count}} tokens earned', 'clinicPage.tokens_earned')).toBe('{{count}} points earned');
    expect(storeWords('{{count}} jetons gagnés', 'clinicPage.tokens_earned')).toBe('{{count}} points d’étude gagnés');
    expect(storeWords('This reset link is missing its token.', 'resetPassword.no_token_error')).toBe('This reset link is missing its token.');
    expect(storeWords('Il manque le jeton de réinitialisation', 'resetPassword.no_token_error')).toBe('Il manque le jeton de réinitialisation');
  });

  it('applies to every text in the Play version only', async () => {
    expect(i18n.t('tokens_earned_placeholder', { defaultValue: "You earned King's Tokens" })).toBe("You earned King's Tokens");
    expect(i18n.t('gathering.tokens_earned_probe', { defaultValue: "You earned King's Tokens" })).toBe("You earned King's Tokens");
    sessionStorage.setItem('godnation:store-app', '1');
    expect(i18n.t('gathering.tokens_earned_probe', { defaultValue: "You earned King's Tokens" })).toBe('You earned study points');
  });
});
