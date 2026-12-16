import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { JoinedTodayPanel } from '../components/admin/JoinedTodayPanel';

// "Joined today": the central admin sees who came in, how, who invited them, follows them up on WhatsApp, and deletes an account
// that is not genuine.
const calls: { url: string; method: string; body: any }[] = [];
const ROW = { personId: 'p1', name: 'Tina Ndoh', email: 'tina@example.com', whatsapp: '+237 670 000 001', joinedAt: new Date().toISOString(), place: 'Douala', via: 'google', invitedBy: 'Grace Ngwa', detailsDone: true, lastSeenAt: null };
const ROW2 = { personId: 'p2', name: null, email: 'blank@example.com', whatsapp: null, joinedAt: new Date().toISOString(), place: null, via: 'open', invitedBy: null, detailsDone: false, lastSeenAt: null };

function mock(items: unknown[]) {
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const body = method === 'GET' ? { today: items.length, week: items.length + 3, items } : undefined;
    return Promise.resolve({ ok: true, status: method === 'DELETE' ? 204 : 200, headers: { get: () => (method === 'DELETE' ? null : 'application/json') }, json: async () => body, text: async () => '' });
  }));
}
afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
});

describe('JoinedTodayPanel', () => {
  it('lists the newcomers with how they joined, who invited them and a WhatsApp button, and counts today and the week', async () => {
    mock([ROW, ROW2]);
    render(<JoinedTodayPanel base="/api/x" />);
    const row = await screen.findByTestId('joined-p1');
    expect(row).toHaveTextContent('Tina Ndoh');
    expect(row).toHaveTextContent('Joined with Google');
    expect(row).toHaveTextContent('Douala');
    expect(row).toHaveTextContent('invited by Grace Ngwa');
    expect(row).toHaveTextContent('details filled');
    expect(screen.getByTestId('joined-wa-p1')).toHaveAttribute('href', 'https://wa.me/237670000001');
    // No name yet, no number: still shown, with no WhatsApp button.
    expect(screen.getByTestId('joined-p2')).toHaveTextContent('Name not given yet');
    expect(screen.getByTestId('joined-p2')).toHaveTextContent('Joined with the form');
    expect(screen.queryByTestId('joined-wa-p2')).toBeNull();
    expect(screen.getByTestId('joined-range-1')).toHaveTextContent('Today (2)');
    expect(screen.getByTestId('joined-range-7')).toHaveTextContent('Last 7 days (5)');
    expect(calls[0].url).toBe('/api/x?days=1');
    fireEvent.click(screen.getByTestId('joined-range-7'));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/x?days=7')).toBe(true));
  });

  it('says so when nobody has joined', async () => {
    mock([]);
    render(<JoinedTodayPanel base="/api/x" />);
    expect(await screen.findByTestId('joined-empty')).toHaveTextContent('Nobody has joined today yet.');
  });

  it('deletes only after the person is confirmed, with the delete choice', async () => {
    mock([ROW]);
    render(<JoinedTodayPanel base="/api/x" />);
    fireEvent.click(await screen.findByTestId('joined-delete-p1'));
    expect(screen.getByTestId('joined-delete-box')).toHaveTextContent('Delete Tina Ndoh for good?');
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    fireEvent.click(screen.getByTestId('delete-mode-NEVER'));
    fireEvent.change(screen.getByTestId('delete-note'), { target: { value: 'false account' } });
    fireEvent.click(screen.getByTestId('joined-delete-confirm'));
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE')).toBe(true));
    const del = calls.find((c) => c.method === 'DELETE')!;
    expect(del.url).toBe('/api/x/p1');
    expect(del.body).toEqual({ mode: 'NEVER', note: 'false account' });
  });
});
