import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AlertsPanel } from '../components/admin/AlertsPanel';

// The National Coordinator's "Send an alert" screen: choose who, write, preview and count, test, send now or later.
const calls: { url: string; method: string; body: any }[] = [];

function mockFetch(routes: Record<string, (body: any) => { status?: number; body: unknown }>) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      const key = Object.keys(routes).sort((a, b) => b.length - a.length).find((k) => {
        const [m, path] = k.split(' ');
        return m === method && url.startsWith(path);
      });
      const res = key ? routes[key](body) : { status: 404, body: { error: 'not found' } };
      const status = res.status ?? 200;
      return Promise.resolve({ ok: status < 300, status, headers: { get: () => 'application/json' }, json: async () => res.body });
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  calls.length = 0;
});

const ROUTES = {
  'GET /api/admin/alerts/groups': () => ({ body: { items: [{ id: 'g1', name: 'Headquarters' }] } }),
  'GET /api/admin/alerts': () => ({ body: { items: [{ id: 'a1', titleEn: 'Old alert', bodyEn: 'Waiting one', audience: 'EVERYONE', groupName: null, status: 'SCHEDULED', scheduledFor: '2027-01-01T10:00:00Z', sentAt: null, reachable: 0, delivered: 0 }] } }),
  'POST /api/admin/alerts/preview': () => ({ body: { people: 300, reachable: 120, groupName: null, titleEn: 'Tonight', titleFr: 'Ce soir', bodyEn: 'Meditation at 8', bodyFr: 'Méditation à 20 h', translated: true } }),
  'POST /api/admin/alerts/test': () => ({ body: { devices: 1, sent: 1 } }),
  'POST /api/admin/alerts/a1/cancel': () => ({ body: { status: 'CANCELLED' } }),
  'POST /api/admin/alerts': () => ({ status: 201, body: { id: 'a2', status: 'SENT', reachable: 120, delivered: 118 } }),
};

async function write() {
  render(<AlertsPanel />);
  fireEvent.change(screen.getByTestId('alert-title'), { target: { value: 'Tonight' } });
  fireEvent.change(screen.getByTestId('alert-body'), { target: { value: 'Meditation at 8' } });
}

describe('Send an alert (admin screen)', () => {
  it('cannot send before the preview; the preview shows the count and the French version', async () => {
    mockFetch(ROUTES);
    await write();
    expect(screen.queryByTestId('alert-send')).toBeNull();
    fireEvent.click(screen.getByTestId('alert-check'));
    expect(await screen.findByTestId('alert-count')).toHaveTextContent('120 people');
    expect(screen.getByText('Ce soir')).toBeInTheDocument();
    expect(screen.getByTestId('alert-send')).toHaveTextContent('Send now to 120 people');
    // Changing the words asks for a new preview.
    fireEvent.change(screen.getByTestId('alert-title'), { target: { value: 'Tonight!' } });
    expect(screen.queryByTestId('alert-send')).toBeNull();
  });

  it('asks a final question and sends now to the chosen people', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
    mockFetch(ROUTES);
    await write();
    fireEvent.click(screen.getByTestId('alert-who-LEADERS'));
    fireEvent.click(screen.getByTestId('alert-check'));
    fireEvent.click(await screen.findByTestId('alert-send'));
    expect(confirm).toHaveBeenCalledWith('Send this alert now to 120 people?');
    expect(calls.some((c) => c.method === 'POST' && c.url === '/api/admin/alerts')).toBe(false);
    fireEvent.click(screen.getByTestId('alert-send'));
    await waitFor(() => expect(screen.getByTestId('alert-note')).toHaveTextContent('Sent to 120 people.'));
    const sent = calls.find((c) => c.method === 'POST' && c.url === '/api/admin/alerts')!;
    expect(sent.body).toMatchObject({ audience: 'LEADERS', title: 'Tonight', body: 'Meditation at 8', url: '/member/chats', titleFr: 'Ce soir' });
    expect(sent.body.sendAt).toBeUndefined();
  });

  it('keeps it for later at the chosen time, needs a group for "one group", and can test on the coordinator only', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mockFetch(ROUTES);
    await write();
    fireEvent.click(screen.getByTestId('alert-who-GROUP'));
    expect(screen.getByTestId('alert-check')).toBeDisabled();
    await screen.findByText('Headquarters');
    fireEvent.change(screen.getByTestId('alert-group'), { target: { value: 'g1' } });
    fireEvent.click(screen.getByTestId('alert-check'));
    await screen.findByTestId('alert-preview');
    fireEvent.click(screen.getByTestId('alert-test'));
    await waitFor(() => expect(screen.getByTestId('alert-note')).toHaveTextContent('Test sent'));
    fireEvent.click(screen.getByTestId('alert-when-later'));
    fireEvent.change(screen.getByTestId('alert-when'), { target: { value: '2027-02-01T18:30' } });
    fireEvent.click(screen.getByTestId('alert-send'));
    await waitFor(() => expect(screen.getByTestId('alert-note')).toHaveTextContent('Saved'));
    const sent = calls.find((c) => c.method === 'POST' && c.url === '/api/admin/alerts')!;
    expect(sent.body.communityId).toBe('g1');
    expect(new Date(sent.body.sendAt).getTime()).toBe(new Date('2027-02-01T18:30').getTime());
  });

  it('lists what was sent and what waits, and cancels a waiting one', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mockFetch(ROUTES);
    render(<AlertsPanel />);
    expect(await screen.findByText('Old alert')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('alert-cancel-a1'));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/admin/alerts/a1/cancel')).toBe(true));
  });
});
