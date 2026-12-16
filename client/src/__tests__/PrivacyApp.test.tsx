import { describe, it, expect, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PrivacyAppPage } from '../pages/PrivacyAppPage';
import { privacyPath } from '../lib/storeApp';
import i18n from '../i18n';

// The privacy policy of the Google Play app (the central admin, 16 December 2026): only what the app does, with one line pointing to the
// website's full policy; the Privacy links inside the Play app open it.
afterEach(() => {
  sessionStorage.clear();
  i18n.changeLanguage('en');
});

describe('Privacy policy of the Play app', () => {
  it('covers what the app collects, the helpers, deletion and age 13 and over, and says nothing about payments, giving, earnings or ads tracking', () => {
    render(<MemoryRouter><PrivacyAppPage /></MemoryRouter>);
    const page = screen.getByTestId('privacy-app');
    expect(page).toHaveTextContent('Privacy Policy: The God Nation app (Google Play)');
    for (const part of ['1. What we collect', 'WhatsApp number', 'voice notes', 'Render hosts the app', 'Cloudflare R2', 'Resend', 'Google Gemini', 'Prayer requests are never sent to them', 'Me → Edit profile → Delete my account', 'thegodnationacademy.org/delete-account', 'contact@thegodnationacademy.org']) {
      expect(page, part).toHaveTextContent(part);
    }
    expect(page).toHaveTextContent('The app is for people aged 13 and over. If you are under 18, use it with the permission of a parent or guardian.');
    expect(page).toHaveTextContent('We do not sell your information. The app has no ads');
    expect(page.textContent ?? '').not.toMatch(/Mobile Money|payment|giving|referral earnings|payout|King's Token|Meta|TikTok|hashed/i);
    // One honest line to the website's full policy.
    expect(page).toHaveTextContent("The ministry's website has extra features that are not in this app");
    expect(screen.getByTestId('privacy-app-full')).toHaveAttribute('href', '/privacy');
  });

  it('is also written in French', async () => {
    await i18n.changeLanguage('fr');
    render(<MemoryRouter><PrivacyAppPage /></MemoryRouter>);
    const page = screen.getByTestId('privacy-app');
    expect(page).toHaveTextContent('Politique de confidentialité : application The God Nation (Google Play)');
    expect(page).toHaveTextContent('personnes de 13 ans et plus');
    expect(page).toHaveTextContent('Moi → Modifier le profil → Supprimer mon compte');
    expect(page.textContent ?? '').not.toMatch(/Mobile Money|\bpaiements?\b|\bdons\b|\bgains\b|\bMeta\b|TikTok|hachés?/i);
  });

  it('inside the Play app the Privacy links open it; elsewhere they open the website\'s full policy', () => {
    expect(privacyPath()).toBe('/privacy');
    sessionStorage.setItem('godnation:store-app', '1');
    expect(privacyPath()).toBe('/privacy-app');
  });
});
