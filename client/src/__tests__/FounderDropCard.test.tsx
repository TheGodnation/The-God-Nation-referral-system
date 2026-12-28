import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MemberAuthProvider } from '../lib/MemberAuthContext';
import { FounderDropCard } from '../components/FounderDropCard';

// The National Coordinator's drop-down card.
const json = (body: unknown) => Promise.resolve({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => body });
const card = { conversationId: 'c1', messageId: 'm1', body: 'Please lead the prayer on Thursday?', attachmentMimeType: null, name: 'Evangelist Stanley A. Ndoh', photoUrl: null };
let current: unknown = card;

const open = (path = '/member/updates') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <MemberAuthProvider>
        <FounderDropCard />
        <Routes>
          <Route path="/member/chats/private/:id" element={<p>PRIVATE CHAT OPENED</p>} />
          <Route path="*" element={<p>SOME PAGE</p>} />
        </Routes>
      </MemberAuthProvider>
    </MemoryRouter>,
  );

beforeEach(() => {
  localStorage.clear();
  current = card;
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      if (url.includes('/api/member/auth/me')) return json({ member: { name: 'Grace Mbah', email: 'g@x.com', preferredLanguage: 'en', profileComplete: true, termsAccepted: true, personId: 'p1' } });
      if (url.includes('/coordinator-card')) return json({ card: current });
      return json({ items: [] });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("The National Coordinator's card", () => {
  it('drops down on any page with their words, and "Read and reply" opens the chat', async () => {
    open();
    const shown = await screen.findByTestId('founder-card');
    expect(shown).toHaveTextContent('New message');
    expect(shown).toHaveTextContent('Evangelist Stanley A. Ndoh');
    expect(shown).toHaveTextContent('National Coordinator');
    expect(shown).toHaveTextContent('Please lead the prayer on Thursday?');
    fireEvent.click(screen.getByTestId('founder-card-read'));
    expect(await screen.findByText('PRIVATE CHAT OPENED')).toBeInTheDocument();
    expect(screen.queryByTestId('founder-card')).toBeNull();
  });

  it('once closed it stays closed for that message, and drops again for a new one', async () => {
    const first = open();
    fireEvent.click(await screen.findByTestId('founder-card-close'));
    expect(screen.queryByTestId('founder-card')).toBeNull();
    first.unmount();
    const second = open();
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/coordinator-card'), expect.anything()));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('founder-card')).toBeNull();
    second.unmount();
    current = { ...card, messageId: 'm2', body: 'One more thing' };
    open();
    expect(await screen.findByTestId('founder-card')).toHaveTextContent('One more thing');
  });

  it('stays away while a meeting is on, and when there is nothing to show', async () => {
    const live = open('/member/live/e1');
    await screen.findByText('SOME PAGE');
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByTestId('founder-card')).toBeNull();
    live.unmount();
    current = null;
    open();
    await screen.findByText('SOME PAGE');
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByTestId('founder-card')).toBeNull();
  });
});
