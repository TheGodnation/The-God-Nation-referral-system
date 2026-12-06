import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TokenText } from '../components/TokenText';
import { KingsTokensInfoPage } from '../pages/KingsTokensInfoPage';

// Every mention of King's Tokens opens the page that explains them; the page shows today's amounts from the server.

afterEach(() => vi.unstubAllGlobals());

describe('King\'s Tokens mentions', () => {
  it('turns each mention into a link to the explanation page, in English and French', () => {
    render(
      <MemoryRouter>
        <p data-testid="en"><TokenText text="Answer them and earn King's Tokens, double King's Tokens today." /></p>
        <p data-testid="fr"><TokenText text="Vous gagnez des Jetons du Roi." /></p>
        <p data-testid="none"><TokenText text="Nothing to link here." /></p>
      </MemoryRouter>,
    );
    const links = screen.getAllByTestId('kings-tokens-link');
    expect(links).toHaveLength(3);
    expect(links[0]).toHaveAttribute('href', '/kings-tokens');
    expect(screen.getByTestId('en')).toHaveTextContent("Answer them and earn King's Tokens, double King's Tokens today.");
    expect(screen.getByTestId('none').querySelector('a')).toBeNull();
  });
});

describe('the explanation page', () => {
  it('shows what each activity earns today, the day\'s limit, the halving and the 1 billion', async () => {
    const rules = { rates: { dailyEarly: 10, dailyNormal: 5, exam: 5, teacher: 200, gathering: 200, invite: 400, book: 200 }, memberCeiling: 167693.36, nextHalving: { block: 1462, on: '2030-12-01T00:00:00.000Z' }, maxSupply: 1_000_000_000, spendEnabled: false };
    vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => (String(url).includes('/api/token-rules') ? rules : { content: {} }) })));
    render(<MemoryRouter><KingsTokensInfoPage /></MemoryRouter>);
    const rates = await screen.findByTestId('kings-info-rates');
    expect(rates).toHaveTextContent('10 / 5');
    expect(rates).toHaveTextContent('200 + 200');
    expect(rates).toHaveTextContent('200 per book');
    // Paying books with tokens is off: that part is not shown.
    expect(screen.queryByText('Using your tokens')).toBeNull();
    expect(screen.getByTestId('kings-info')).toHaveTextContent('shared out fairly');
    expect(screen.getByTestId('kings-info')).toHaveTextContent('167,693');
    expect(screen.getByTestId('kings-info')).toHaveTextContent('each person\'s share will become much smaller');
    expect(screen.getByTestId('kings-info')).toHaveTextContent('1 December 2030');
  });
});
