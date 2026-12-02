import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ContactPage } from '../pages/ContactPage';
import { MemberContactMessagesPage } from '../pages/MemberContactMessagesPage';

// "Contact The God Nation leadership team": the visitor's form (WhatsApp number, what it is about), the member's private chat
// with the founder, and the founder's list of visitors' messages (WhatsApp, sign-up link, Answered).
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
  auth.member = null;
});
afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
});

describe('the Contact page', () => {
  it('a visitor gives a WhatsApp number and what it is about; the leadership will answer on WhatsApp', async () => {
    mockFetch({ '/api/contact': () => ({ status: 201, body: { ok: true } }) });
    render(
      <MemoryRouter initialEntries={['/contact?topic=JOINING']}>
        <Routes><Route path="/contact" element={<ContactPage />} /></Routes>
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { name: 'Contact The God Nation leadership team' })).toBeInTheDocument();
    expect(screen.getByLabelText('What is it about?')).toHaveValue('JOINING');
    fireEvent.change(screen.getByLabelText('Full Name'), { target: { value: 'Paul Visitor' } });
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'How do I join?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send Message' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Please give your WhatsApp number');
    fireEvent.change(screen.getByLabelText('WhatsApp number'), { target: { value: '+237 690 11 22 33' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send Message' }));
    expect(await screen.findByText('Thank you. The leadership team will answer you on WhatsApp soon.')).toBeInTheDocument();
    expect(calls.find((c) => c.url.endsWith('/api/contact'))?.body).toMatchObject({ name: 'Paul Visitor', whatsapp: '+237 690 11 22 33', topic: 'JOINING', message: 'How do I join?' });
  });

  it('a member is offered the private chat with the leadership team', async () => {
    auth.member = { personId: 'me' };
    mockFetch({ '/api/member/contact/leadership-chat': () => ({ status: 200, body: { conversationId: 'conv-1' } }) });
    render(
      <MemoryRouter initialEntries={['/contact']}>
        <Routes>
          <Route path="/contact" element={<ContactPage />} />
          <Route path="/member/chats/private/:id" element={<p>chat opened</p>} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Write to the leadership team/ }));
    expect(await screen.findByText('chat opened')).toBeInTheDocument();
  });
});

describe('the founder\'s messages from visitors', () => {
  it('shows each message with WhatsApp and the sign-up link; "Answered" moves it to the answered list', async () => {
    const row = { id: 'c1', name: 'Paul Visitor', email: null, whatsapp: '+237690112233', topic: 'JOINING', message: 'How do I join?', language: 'en', createdAt: '2026-12-02T10:00:00Z', answeredAt: null, whatsappUrl: 'https://wa.me/237690112233?text=Hello', signupUrl: 'https://wa.me/237690112233?text=Join' };
    mockFetch({
      '/api/member/contact/messages/c1/answered': () => ({ status: 200, body: { waiting: [], answered: [{ ...row, answeredAt: '2026-12-02T11:00:00Z' }] } }),
      '/api/member/contact/messages': () => ({ status: 200, body: { waiting: [row], answered: [] } }),
    });
    render(<MemoryRouter><MemberContactMessagesPage /></MemoryRouter>);
    expect(await screen.findByText('How do I join?')).toBeInTheDocument();
    expect(screen.getByText('Joining The God Nation')).toBeInTheDocument();
    expect(screen.getByTestId('contact-whatsapp')).toHaveAttribute('href', 'https://wa.me/237690112233?text=Hello');
    expect(screen.getByTestId('contact-signup')).toHaveTextContent('Send the sign-up link');
    fireEvent.click(screen.getByTestId('contact-answered'));
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Answered (1)' })).toBeInTheDocument());
    expect(screen.getByText('No message waiting.')).toBeInTheDocument();
  });
});
