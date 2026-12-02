import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { GivePage } from '../pages/GivePage';
import { MemberGiftDeskPage, MemberGiftOrderPage } from '../pages/MemberGiftOrderPage';

// Giving through a representative: the public page (a visitor gives a name and a WhatsApp number, then opens WhatsApp with the
// representative; their gift is shown back to them), the gift's page where the representative taps "Gift received", and the desk.
const auth = vi.hoisted(() => ({ member: null as null | { personId: string }, loading: false }));
vi.mock('../lib/MemberAuthContext', () => ({ useMemberAuth: () => auth }));

const calls: { url: string; method: string; body: any }[] = [];
function mockFetch(handlers: Record<string, (body?: any) => { status: number; body: unknown }>) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(init.body as string) : undefined;
      calls.push({ url, method: init?.method ?? 'GET', body });
      const key = Object.keys(handlers).sort((a, b) => b.length - a.length).find((k) => url.includes(k));
      const res = key ? handlers[key](body) : { status: 404, body: { error: 'nope' } };
      return Promise.resolve({ ok: res.status < 300, status: res.status, headers: { get: () => 'application/json' }, json: async () => res.body });
    }),
  );
}
beforeEach(() => {
  localStorage.clear();
  auth.member = null;
});
afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
});

const reps = { representatives: [{ id: 'a1', name: 'Rita Representative', label: 'Douala', photoUrl: null, online: true, hasWhatsApp: true }], campaigns: [] };

describe('the public giving page', () => {
  it('a visitor chooses a representative, gives a name and a WhatsApp number, and opens WhatsApp with the gift number', async () => {
    mockFetch({
      '/api/give/representatives': () => ({ status: 200, body: reps }),
      '/api/give/orders/tok1': () => ({ status: 200, body: { code: 'G-4821', status: 'OPEN', agentName: 'Rita Representative', amountReceived: null, whatsappUrl: 'https://wa.me/2376?text=x' } }),
      '/api/give/orders': () => ({ status: 201, body: { code: 'G-4821', token: 'tok1', agentName: 'Rita Representative', whatsappUrl: 'https://wa.me/237677000001?text=Hello' } }),
    });
    render(<MemoryRouter><GivePage /></MemoryRouter>);
    expect(await screen.findByTestId('give-lead')).toHaveTextContent('Choose one of our online representatives. They will tell you how to give, and confirm when your gift has reached the ministry.');
    fireEvent.click(await screen.findByTestId('give-rep-a1'));
    expect(screen.getByTestId('give-start')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Victor Visitor' } });
    fireEvent.change(screen.getByLabelText('Your WhatsApp number'), { target: { value: '690112233' } });
    fireEvent.click(screen.getByTestId('give-start'));
    expect(await screen.findByTestId('give-code')).toHaveTextContent('G-4821');
    expect(screen.getByTestId('give-whatsapp').getAttribute('href')).toBe('https://wa.me/237677000001?text=Hello');
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.body).toMatchObject({ agentId: 'a1', kind: 'FREE_WILL', name: 'Victor Visitor', phone: '+237690112233', language: 'en' });
    expect(JSON.parse(localStorage.getItem('godnation:myGifts') ?? '[]')).toEqual(['tok1']);
  });

  it('shows a returning visitor what became of their gift', async () => {
    localStorage.setItem('godnation:myGifts', JSON.stringify(['tok2']));
    mockFetch({
      '/api/give/representatives': () => ({ status: 200, body: reps }),
      '/api/give/orders/tok2': () => ({ status: 200, body: { code: 'G-7777', status: 'RECEIVED', agentName: 'Rita Representative', amountReceived: 10000, whatsappUrl: null } }),
    });
    render(<MemoryRouter><GivePage /></MemoryRouter>);
    expect(await screen.findByTestId('give-mine')).toHaveTextContent('G-7777');
    expect(screen.getByTestId('give-mine')).toHaveTextContent('Received: 10 000 FCFA. Thank you!'.replace(' ', ' '));
  });
});

const order = (over: Record<string, unknown> = {}) => ({
  id: 'o1', code: 'G-4821', status: 'OPEN', kind: 'FREE_WILL', amountPlanned: 5000, amountReceived: null, createdAt: '2026-12-02T09:00:00Z', visitor: true,
  giver: { name: 'Victor Visitor', phone: '+237690112233' }, agent: { name: 'Rita Representative', photoUrl: null, online: true },
  youAreAgent: true, whatsappUrl: 'https://wa.me/237690112233?text=Hello', messages: [], ...over,
});

describe('the gift page and the desk', () => {
  it('the representative writes to the visitor on WhatsApp and taps "Gift received" with the amount', async () => {
    mockFetch({
      '/api/member/gift-orders/o1/received': (b) => ({ status: 200, body: order({ status: 'RECEIVED', amountReceived: b.amount }) }),
      '/api/member/gift-orders/o1': () => ({ status: 200, body: order() }),
    });
    render(
      <MemoryRouter initialEntries={['/member/gift-orders/o1']}>
        <Routes><Route path="/member/gift-orders/:id" element={<MemberGiftOrderPage />} /></Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('gift-order-head')).toHaveTextContent('Gift from Victor Visitor');
    expect(screen.getByTestId('gift-whatsapp').getAttribute('href')).toBe('https://wa.me/237690112233?text=Hello');
    expect(screen.getByTestId('gift-chat')).toHaveTextContent('This giver is a visitor: write to them on WhatsApp.');
    expect((screen.getByLabelText('Amount received, in FCFA') as HTMLInputElement).value).toBe('5000');
    fireEvent.change(screen.getByLabelText('Amount received, in FCFA'), { target: { value: '7500' } });
    fireEvent.click(screen.getByTestId('gift-received-button'));
    expect(await screen.findByTestId('gift-received')).toHaveTextContent('Gift received: 7 500 FCFA'.replace(' ', ' '));
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ amount: 7500 });
  });

  it('a member chats with the representative from the gift page', async () => {
    let messages: any[] = [];
    mockFetch({
      '/api/member/gift-orders/o1/messages': (b) => {
        messages = [{ id: 'm1', mine: true, senderName: 'Grace', body: b.body, createdAt: '2026-12-02T09:01:00Z' }];
        return { status: 200, body: order({ youAreAgent: false, visitor: false, messages }) };
      },
      '/api/member/gift-orders/o1': () => ({ status: 200, body: order({ youAreAgent: false, visitor: false, messages }) }),
    });
    render(
      <MemoryRouter initialEntries={['/member/gift-orders/o1']}>
        <Routes><Route path="/member/gift-orders/:id" element={<MemberGiftOrderPage />} /></Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('gift-order-head')).toHaveTextContent('Giving with Rita Representative');
    expect(screen.queryByTestId('gift-confirm')).toBeNull();
    fireEvent.change(screen.getByTestId('gift-message'), { target: { value: 'How do I give?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(screen.getByTestId('gift-chat')).toHaveTextContent('How do I give?'));
  });

  it('the desk lists the gifts waiting and the latest closed ones', async () => {
    mockFetch({
      '/api/member/gift-orders/desk': () => ({
        status: 200,
        body: { isDesk: true, allRepresentatives: false, open: [{ id: 'o1', code: 'G-4821', status: 'OPEN', giverName: 'Victor Visitor', visitor: true, agentName: 'Rita', amountPlanned: 5000, amountReceived: null, createdAt: '2026-12-02T09:00:00Z', decidedAt: null }], recent: [] },
      }),
    });
    render(<MemoryRouter><MemberGiftDeskPage /></MemoryRouter>);
    expect(await screen.findByTestId('gift-desk-G-4821')).toHaveTextContent('G-4821 · Victor Visitor (visitor)');
    expect(screen.getByText('Waiting (1)')).toBeInTheDocument();
  });
});
