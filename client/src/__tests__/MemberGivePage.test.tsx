import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MemberGivePage } from '../pages/MemberGivePage';

// "Give": choose one of the online representatives (they say how to give and confirm when the gift has reached the ministry),
// help-one-another campaigns with their public report (Anonymous givers shown as such), and my own gifts.
const calls: { url: string; method: string; body: any }[] = [];
function mockFetch(handlers: Record<string, () => { status: number; body: unknown }>) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(init.body as string) : undefined });
      const key = Object.keys(handlers).sort((a, b) => b.length - a.length).find((k) => url.includes(k));
      const res = key ? handlers[key]() : { status: 404, body: { error: 'nope' } };
      return Promise.resolve({ ok: res.status < 300, status: res.status, headers: { get: () => 'application/json' }, json: async () => res.body });
    }),
  );
}
afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
});

const reps = {
  representatives: [
    { id: 'a1', name: 'Rita Representative', label: 'Douala', photoUrl: null, online: true, hasWhatsApp: true },
    { id: 'a2', name: 'Otto Offline', label: null, photoUrl: null, online: false, hasWhatsApp: true },
  ],
  campaigns: [],
  mine: [{ id: 'o1', code: 'G-1234', status: 'OPEN', agentName: 'Rita Representative', createdAt: '2026-12-01T10:00:00Z' }],
};
const info = {
  instructions: 'Send Mobile Money to 6xx xx xx xx.',
  minimum: 100,
  maximum: 10000000,
  campaigns: [{ id: 'c1', titleEn: 'Help Brother Paul', titleFr: 'Aidons le frère Paul', descriptionEn: 'Hospital bills', descriptionFr: null, targetAmount: 100000, raised: 50000, giftCount: 2 }],
  mine: [{ id: 'g1', kind: 'TITHE', campaignTitleEn: null, campaignTitleFr: null, amount: 20000, status: 'CONFIRMED', anonymous: false, createdAt: '2026-11-01T10:00:00Z' }],
};
const show = () =>
  render(
    <MemoryRouter initialEntries={['/member/give']}>
      <Routes>
        <Route path="/member/give" element={<MemberGivePage />} />
        <Route path="/member/gift-orders/:id" element={<p>gift page</p>} />
      </Routes>
    </MemoryRouter>,
  );
const base = () => ({
  '/api/member/giving/info': () => ({ status: 200, body: info }),
  '/api/member/gift-orders/representatives': () => ({ status: 200, body: reps }),
});

describe('MemberGivePage — what it says', () => {
  it('shows how to give first (the numbers), then "After giving, write to one of our online representatives. They will confirm once they have received it."', async () => {
    mockFetch(base());
    const { container } = show();
    expect(await screen.findByTestId('give-how')).toHaveTextContent('Send Mobile Money to 6xx xx xx xx.');
    expect(screen.getByTestId('give-lead')).toHaveTextContent('After giving, write to one of our online representatives. They will confirm once they have received it.');
    expect(screen.getByText(/Giving consists of weekly freewill offerings/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Support', level: 1 })).toBeInTheDocument();
    expect(container.textContent ?? '').not.toMatch(/gift number/i);
  });

  it('is in French too', async () => {
    mockFetch(base());
    const { default: i18n } = await import('../i18n');
    await i18n.changeLanguage('fr');
    show();
    expect(await screen.findByTestId('give-lead')).toHaveTextContent("Après avoir donné, écrivez à l'un de nos représentants en ligne. Il confirmera dès qu'il l'aura reçu.");
    await i18n.changeLanguage('en');
  });
});

describe('MemberGivePage', () => {
  it('shows the representatives (online first), the chats in progress, the campaigns and my gifts with their status', async () => {
    mockFetch(base());
    show();
    expect(await screen.findByTestId('give-rep-a1')).toHaveTextContent('Rita Representative');
    expect(screen.getByTestId('give-rep-a1')).toHaveTextContent('Online');
    expect(screen.getByTestId('give-rep-a2')).toHaveTextContent('Offline');
    expect(screen.getByText('Chat with Rita Representative')).toBeInTheDocument();
    expect(screen.getByText('Help Brother Paul')).toBeInTheDocument();
    expect(screen.getByText('Received, thank you')).toBeInTheDocument();
  });

  it('a tap on a representative opens the chat with them, with nothing to fill in', async () => {
    mockFetch({ ...base(), '/api/member/gift-orders': () => ({ status: 201, body: { id: 'o9' } }) });
    show();
    fireEvent.click(await screen.findByTestId('give-rep-a1'));
    expect(await screen.findByText('gift page')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ agentId: 'a1' });
  });

  it('opens a campaign report: names, and Anonymous for those who asked', async () => {
    mockFetch({
      ...base(),
      '/api/member/giving/campaigns/c1/report': () => ({
        status: 200,
        body: { campaign: info.campaigns[0], gifts: [{ id: 'a', name: 'Open Olivia', amount: 20000, date: '2026-11-01' }, { id: 'b', name: null, amount: 30000, date: '2026-11-02' }] },
      }),
    });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'See who gave' }));
    expect(await screen.findByText('Open Olivia')).toBeInTheDocument();
    expect(screen.getByText('Anonymous', { selector: 'span' })).toBeInTheDocument();
  });
});
