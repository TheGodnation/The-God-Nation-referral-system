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
  it('describes giving as weekly freewill offerings and others for the work in the media, with the call to help; no word about leaders', async () => {
    mockFetch(base());
    const { container } = show();
    await screen.findByText('Rita Representative');
    expect(screen.getByText(/Giving consists of weekly freewill offerings, and others given to support the work we are doing in reaching people with the Gospel through the media\./)).toBeInTheDocument();
    expect(screen.getByText('Help us penetrate the digital media space, make disciples and take the Gospel to the ends of the earth.')).toBeInTheDocument();
    expect(screen.getByText('Choose one of our online representatives. They will tell you how to give, and confirm when your gift has reached the ministry.')).toBeInTheDocument();
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/leaders do not see/i);
    expect(text).not.toMatch(/Send Mobile Money/);
  });

  it('lists the categories after choosing a representative: the freewill gift first, then offering, tithes, seed faith, thanksgiving, first fruits, other, then help one another', async () => {
    mockFetch(base());
    show();
    fireEvent.click(await screen.findByTestId('give-rep-a1'));
    const select = screen.getByLabelText('What is it for?') as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(['FREE_WILL', 'OFFERING', 'TITHE', 'SEED_FAITH', 'THANKSGIVING', 'FIRST_FRUITS', 'OTHER', 'CAMPAIGN']);
  });

  it('is in French too', async () => {
    mockFetch(base());
    const { default: i18n } = await import('../i18n');
    await i18n.changeLanguage('fr');
    show();
    expect(await screen.findByText(/Choisissez l'un de nos représentants en ligne/)).toBeInTheDocument();
    expect(screen.getByText(/Donner, ce sont les offrandes volontaires de chaque semaine/)).toBeInTheDocument();
    await i18n.changeLanguage('en');
  });
});

describe('MemberGivePage', () => {
  it('shows the representatives (online first), the gifts in progress, the campaigns and my gifts with their status', async () => {
    mockFetch(base());
    show();
    expect(await screen.findByText('Rita Representative')).toBeInTheDocument();
    expect(screen.getByTestId('give-rep-a1')).toHaveTextContent('Online');
    expect(screen.getByTestId('give-rep-a2')).toHaveTextContent('Offline');
    expect(screen.getByText('G-1234 · Rita Representative')).toBeInTheDocument();
    expect(screen.getByText('Help Brother Paul')).toBeInTheDocument();
    expect(screen.getByText('Received, thank you')).toBeInTheDocument();
  });

  it('starts a gift with the chosen representative and opens its page', async () => {
    mockFetch({ ...base(), '/api/member/gift-orders': () => ({ status: 201, body: { id: 'o9', code: 'G-9999', whatsappUrl: 'https://wa.me/237600' } }) });
    show();
    fireEvent.click(await screen.findByTestId('give-rep-a1'));
    fireEvent.change(screen.getByLabelText('What is it for?'), { target: { value: 'TITHE' } });
    fireEvent.change(screen.getByLabelText('Amount you plan to give, in FCFA (optional)'), { target: { value: '5000' } });
    fireEvent.click(screen.getByTestId('give-start'));
    expect(await screen.findByText('gift page')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ agentId: 'a1', kind: 'TITHE', amount: 5000 });
  });

  it('gives to a campaign and can ask to appear as Anonymous', async () => {
    mockFetch({ ...base(), '/api/member/gift-orders': () => ({ status: 201, body: { id: 'o9' } }) });
    show();
    fireEvent.click(await screen.findByTestId('give-rep-a1'));
    fireEvent.change(screen.getByLabelText('What is it for?'), { target: { value: 'CAMPAIGN' } });
    fireEvent.change(screen.getByLabelText('Which campaign?'), { target: { value: 'c1' } });
    fireEvent.click(screen.getByLabelText('Show me as Anonymous in the public report'));
    fireEvent.click(screen.getByTestId('give-start'));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ agentId: 'a1', kind: 'CAMPAIGN', campaignId: 'c1', anonymous: true });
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
