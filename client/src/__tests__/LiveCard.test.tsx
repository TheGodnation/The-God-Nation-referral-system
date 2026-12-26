import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

let current: { id: string; title: string; hostName: string; doorOpen: boolean; startedAt: string } | null = null;
const start = vi.hoisted(() => vi.fn());
const providers = vi.hoisted(() => vi.fn());
vi.mock('../lib/liveEvent', async (orig) => ({ ...(await orig<typeof import('../lib/liveEvent')>()), useCurrentLive: () => ({ event: current, canStart }), liveApi: { start, providers } }));

let canStart = false;
async function card(allowed: boolean) {
  canStart = allowed;
  const { LiveCard } = await import('../components/chat/LiveCard');
  return render(
    <MemoryRouter initialEntries={['/chat']}>
      <Routes>
        <Route path="/chat" element={<LiveCard communityId="g1" />} />
        <Route path="/member/live/:id" element={<div data-testid="live-page" />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  current = null;
  start.mockReset().mockResolvedValue({ id: 'e9' });
  providers.mockReset().mockResolvedValue({ providers: [{ id: 'livekit', label: 'LiveKit', configured: true, isDefault: true }, { id: 'agora', label: 'Agora', configured: false, isDefault: false }, { id: 'daily', label: 'Daily', configured: false, isDefault: false }] });
});

describe('the LIVE card in an assembly chat', () => {
  it('shows nothing to a member when nothing is live, and a join card when it is', async () => {
    await card(false);
    expect(screen.queryByTestId('live-card')).toBeNull();
    expect(screen.queryByText(/Start a live event/)).toBeNull();
  });

  it('opens straight on the form when the phone app asks to start one, but never for someone who may not', async () => {
    window.history.replaceState({}, '', '/chat?web=1&live=start');
    try {
      const first = await card(true);
      expect(screen.getByLabelText('Title of the live event')).toBeInTheDocument();
      first.unmount();
      await card(false);
      expect(screen.queryByLabelText('Title of the live event')).toBeNull();
    } finally {
      window.history.replaceState({}, '', '/');
    }
  });

  it('links a member to the live event, saying whether the door is open', async () => {
    current = { id: 'e1', title: 'Evening prayer', hostName: 'Evangelist Stanley', doorOpen: true, startedAt: '2026-12-26T20:00:00Z' };
    await card(false);
    const link = screen.getByTestId('live-card');
    expect(link.getAttribute('href')).toBe('/member/live/e1');
    expect(link.textContent).toContain('Evening prayer');
    expect(link.textContent).toContain('the door is open');
  });

  it('lets the National Coordinator start one with a title, and opens it', async () => {
    await card(true);
    fireEvent.click(screen.getByRole('button', { name: /Start a live event/ }));
    await waitFor(() => expect(providers).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20)); // the answer is kept as the choice
    fireEvent.change(screen.getByLabelText('Title of the live event'), { target: { value: 'Evening prayer' } });
    fireEvent.click(screen.getByRole('button', { name: /Go live now/ }));
    await waitFor(() => expect(start).toHaveBeenCalledWith('g1', 'Evening prayer', 'livekit'));
    await waitFor(() => expect(screen.getByTestId('live-page')).toBeTruthy());
  });

  it('offers a choice of sound service only when more than one is set up, and starts with the one picked', async () => {
    providers.mockResolvedValue({ providers: [{ id: 'livekit', label: 'LiveKit', configured: true, isDefault: true }, { id: 'agora', label: 'Agora', configured: true, isDefault: false }, { id: 'daily', label: 'Daily', configured: false, isDefault: false }] });
    await card(true);
    fireEvent.click(screen.getByRole('button', { name: /Start a live event/ }));
    const select = (await screen.findByLabelText('Sound service')) as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.value)).toEqual(['livekit', 'agora']);
    fireEvent.change(select, { target: { value: 'agora' } });
    fireEvent.click(screen.getByRole('button', { name: /Go live now/ }));
    await waitFor(() => expect(start).toHaveBeenCalledWith('g1', 'Live event', 'agora'));
  });
});
