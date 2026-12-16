import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import i18n from '../i18n';
import { PrivacyPage } from '../pages/PrivacyPage';

// The public privacy policy Google Play requires: in both languages, naming
// what the app really uses, and pointing to deletion and contact.
afterEach(async () => {
  vi.unstubAllGlobals();
  await act(async () => {
    await i18n.changeLanguage('en');
  });
});

function show() {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ content: {} }) })));
  return render(<MemoryRouter><PrivacyPage /></MemoryRouter>);
}

describe('Privacy policy', () => {
  it('lists what is collected, the services used, and how to delete an account', async () => {
    show();
    expect(screen.getByRole('heading', { level: 1, name: 'Privacy Policy' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '1. What we collect' })).toBeInTheDocument();
    expect(screen.getByText(/Anthropic Claude first and, when it is not available, Google Gemini/)).toBeInTheDocument();
    // Private messages are not translated any more, so the policy says nothing about translating.
    expect(screen.queryByText(/translat/i)).toBeNull();
    expect(screen.getByText(/Prayer requests are never sent to these services/)).toBeInTheDocument();
    expect(screen.queryByText(/never receives private messages/)).toBeNull();
    expect(screen.getByText('Last updated: 16 December 2026')).toBeInTheDocument();
    // The age: adults aged 18 and over (the central admin, 16 December 2026).
    expect(screen.getByText(/The app is for adults aged 18 and over/)).toBeInTheDocument();
    expect(screen.getByText(/We do not sell your information/)).toBeInTheDocument();
    expect(screen.getByText(/Follow-up conversations between a leader and a member may be reviewed by the central administration for care and quality/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Delete my account' })).toHaveAttribute('href', '/delete-account');
    expect(screen.getByText(/contact@thegodnationacademy\.org/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the contact page' })).toHaveAttribute('href', '/contact');
  });

  it('is in French too, with every section', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Français' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Politique de confidentialité' })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(10);
    expect(screen.getByText(/Nous ne vendons pas vos informations/)).toBeInTheDocument();
    expect(screen.queryByText(/traduit|traduire/i)).toBeNull();
    expect(screen.getByText(/Les conversations de suivi entre un responsable et un membre peuvent être consultées par l'administration centrale/)).toBeInTheDocument();
  });
});
