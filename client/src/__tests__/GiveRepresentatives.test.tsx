import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { GivePage } from '../pages/GivePage';
import { GiftDeskCard, GiftDeskMeLink, MemberGiftDeskPage, MemberGiftOrderPage } from '../pages/MemberGiftOrderPage';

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

const reps = {
  instructions: 'MTN MoMo: 677 00 00 00',
  representatives: [
    { id: 'a1', name: 'Rita Representative', label: 'Douala', photoUrl: null, online: true, hasWhatsApp: true, whatsappUrl: 'https://wa.me/237677000001?text=Hello%20Rita' },
    { id: 'a2', name: 'Nora Nonumber', label: null, photoUrl: null, online: true, hasWhatsApp: false, whatsappUrl: null },
  ],
  campaigns: [],
};

describe('the public support page', () => {
  it('shows how to give, then the representatives: a tap opens WhatsApp with a message already written; nothing to fill in', async () => {
    mockFetch({ '/api/give/representatives': () => ({ status: 200, body: reps }) });
    render(<MemoryRouter><GivePage /></MemoryRouter>);
    expect(await screen.findByTestId('give-how')).toHaveTextContent('MTN MoMo: 677 00 00 00');
    expect(screen.getByTestId('give-lead')).toHaveTextContent('After giving, write to one of our online representatives. They will confirm once they have received it.');
    expect(screen.getByRole('heading', { name: 'Support The God Nation' })).toBeInTheDocument();
    expect(screen.getByTestId('give-rep-a1').getAttribute('href')).toBe('https://wa.me/237677000001?text=Hello%20Rita');
    expect(screen.queryByTestId('give-rep-a2')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(calls.some((c) => c.url.includes('/api/give/representatives?lang=en'))).toBe(true);
  });
});

const order = (over: Record<string, unknown> = {}) => ({
  id: 'o1', code: 'G-4821', status: 'OPEN', kind: 'FREE_WILL', amountPlanned: 5000, amountReceived: null, createdAt: '2026-12-02T09:00:00Z', visitor: true,
  giver: { name: 'Victor Visitor', phone: '+237690112233' }, agent: { name: 'Rita Representative', photoUrl: null, online: true },
  youAreAgent: true, whatsappUrl: 'https://wa.me/237690112233?text=Hello', messages: [], ...over,
});

describe('the gift page and the desk', () => {
  it('the representative answers a member and taps "Received" with the amount and what it was for', async () => {
    mockFetch({
      '/api/member/gift-orders/o1/received': (b) => ({ status: 200, body: order({ status: 'RECEIVED', amountReceived: b.amount }) }),
      '/api/member/gift-orders/o1': () => ({ status: 200, body: order() }),
    });
    render(
      <MemoryRouter initialEntries={['/member/gift-orders/o1']}>
        <Routes><Route path="/member/gift-orders/:id" element={<MemberGiftOrderPage />} /></Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('gift-order-head')).toHaveTextContent('Support from Victor Visitor');
    expect(screen.getByTestId('gift-whatsapp').getAttribute('href')).toBe('https://wa.me/237690112233?text=Hello');
    fireEvent.change(screen.getByLabelText('What is it for?'), { target: { value: 'TITHE' } });
    fireEvent.change(screen.getByLabelText('Amount received, in FCFA'), { target: { value: '7500' } });
    fireEvent.click(screen.getByTestId('gift-received-button'));
    expect(await screen.findByTestId('gift-received')).toHaveTextContent('Received: 7');
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ amount: 7500, kind: 'TITHE' });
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
    expect(await screen.findByTestId('gift-order-head')).toHaveTextContent('Support: chat with Rita Representative');
    expect(screen.queryByTestId('gift-confirm')).toBeNull();
    fireEvent.change(screen.getByTestId('gift-message'), { target: { value: 'How do I give?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(screen.getByTestId('gift-chat')).toHaveTextContent('How do I give?'));
  });

  it('the desk lists the members waiting, and a representative records support from WhatsApp', async () => {
    mockFetch({
      '/api/member/gift-orders/record': () => ({ status: 201, body: { ok: true } }),
      '/api/member/gift-orders/desk': () => ({
        status: 200,
        body: { isDesk: true, allRepresentatives: false, canRecord: true, open: [{ id: 'o1', code: 'G-4821', status: 'OPEN', giverName: 'Victor Visitor', visitor: true, agentName: 'Rita', amountPlanned: 5000, amountReceived: null, createdAt: '2026-12-02T09:00:00Z', decidedAt: null }], recent: [] },
      }),
    });
    render(<MemoryRouter><MemberGiftDeskPage /></MemoryRouter>);
    expect(await screen.findByTestId('gift-desk-G-4821')).toHaveTextContent('Victor Visitor (visitor)');
    expect(screen.getByText('Members waiting (1)')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('record-support-open'));
    fireEvent.change(screen.getByLabelText('Their name'), { target: { value: 'Paul Visitor' } });
    fireEvent.change(screen.getByLabelText('Amount received, in FCFA'), { target: { value: '3000' } });
    fireEvent.click(screen.getByTestId('record-support-save'));
    expect(await screen.findByText('Recorded. Thank you!')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ name: 'Paul Visitor', amount: 3000, kind: 'FREE_WILL' });
  });
});

describe('the Support desk on the Chats and Me pages', () => {
  const desk = (open: number) => ({ isDesk: true, allRepresentatives: true, canRecord: true, open: Array.from({ length: open }, (_, i) => ({ id: `o${i}` })), recent: [] });

  it('on Chats: nothing when nobody is waiting; one thin line when members are waiting', async () => {
    mockFetch({ '/api/member/gift-orders/desk': () => ({ status: 200, body: desk(0) }) });
    const { unmount } = render(<MemoryRouter><GiftDeskCard /></MemoryRouter>);
    await waitFor(() => expect(calls.some((c) => c.url.includes('/desk'))).toBe(true));
    expect(screen.queryByTestId('gift-desk-card')).toBeNull();
    unmount();
    mockFetch({ '/api/member/gift-orders/desk': () => ({ status: 200, body: desk(2) }) });
    render(<MemoryRouter><GiftDeskCard /></MemoryRouter>);
    expect(await screen.findByTestId('gift-desk-card')).toHaveTextContent('2 members waiting for support confirmation');
  });

  it('on Me: always the way into the desk for a representative', async () => {
    mockFetch({ '/api/member/gift-orders/desk': () => ({ status: 200, body: desk(0) }) });
    render(<MemoryRouter><GiftDeskMeLink /></MemoryRouter>);
    expect(await screen.findByTestId('gift-desk-me')).toHaveTextContent('Open the desk: record support received on WhatsApp');
  });
});

