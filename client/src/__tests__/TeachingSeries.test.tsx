import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { TeachingSeriesPanel } from '../components/admin/TeachingSeriesPanel';

const calls: { url: string; method: string; body: any }[] = [];
function mockFetch(routes: Record<string, (body: any) => { status?: number; body: unknown }>) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      const key = Object.keys(routes)
        .sort((a, b) => b.length - a.length)
        .find((k) => {
          const [m, path] = k.split(' ');
          return m === method && url.split('?')[0] === path;
        });
      const res = key ? routes[key](body) : { status: 404, body: {} };
      const status = res.status ?? 200;
      return Promise.resolve({ ok: status < 300, status, headers: { get: () => 'application/json' }, json: async () => res.body });
    }),
  );
}
afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
});

const BASE = '/api/member/teaching-series';
const draft = {
  id: 's1',
  title: 'The foundation',
  mode: 'AUTOMATIC',
  startsAt: null,
  gapMinutes: 5,
  allGroups: true,
  communityIds: [],
  homeCommunityId: 'g1',
  homeCommunityName: 'HQ Assembly',
  status: 'DRAFT',
  releasedCount: 0,
  parts: [
    { id: 'p1', partNumber: 1, languages: ['en', 'fr'], ready: true, complete: true, waitForBoth: false, released: false, clips: [] },
    { id: 'p2', partNumber: 2, languages: ['en'], ready: true, complete: false, waitForBoth: false, released: false, clips: [] },
  ],
  hasNext: true,
  canChange: true,
};

describe('Teaching in parts (profile)', () => {
  it('starts a new one with a title, then opens it', async () => {
    mockFetch({
      [`GET ${BASE}`]: () => ({ body: { items: [] } }),
      [`GET ${BASE}/groups`]: () => ({ body: { items: [{ id: 'g1', name: 'HQ Assembly' }] } }),
      [`POST ${BASE}`]: (b) => ({ status: 201, body: { ...draft, title: b.title, parts: [] } }),
    });
    render(<TeachingSeriesPanel />);
    fireEvent.click(await screen.findByTestId('series-new'));
    fireEvent.change(screen.getByTestId('series-title'), { target: { value: 'The foundation' } });
    fireEvent.click(screen.getByTestId('series-create'));
    expect(await screen.findByTestId('series-editor')).toHaveTextContent('The foundation');
    expect(calls.find((c) => c.method === 'POST' && c.url === BASE)?.body).toEqual({ title: 'The foundation', allGroups: true });
  });

  it('needs no topic: it can be created with the box left empty', async () => {
    mockFetch({
      [`GET ${BASE}`]: () => ({ body: { items: [] } }),
      [`GET ${BASE}/groups`]: () => ({ body: { items: [{ id: 'g1', name: 'HQ Assembly' }] } }),
      [`POST ${BASE}`]: (b) => ({ status: 201, body: { ...draft, title: b.title ?? '', parts: [] } }),
    });
    render(<TeachingSeriesPanel />);
    fireEvent.click(await screen.findByTestId('series-new'));
    expect(screen.getByTestId('series-create')).not.toBeDisabled();
    fireEvent.click(screen.getByTestId('series-create'));
    expect(await screen.findByTestId('series-editor')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST' && c.url === BASE)?.body).toEqual({ title: '', allGroups: true });
  });

  it('shows the parts with the languages recorded, the way it goes out, and where; scheduling is allowed once there is a part', async () => {
    mockFetch({
      [`GET ${BASE}`]: () => ({ body: { items: [draft] } }),
      [`GET ${BASE}/groups`]: () => ({ body: { items: [{ id: 'g1', name: 'HQ Assembly' }, { id: 'g2', name: 'Douala' }] } }),
      [`PATCH ${BASE}/s1`]: (b) => ({ body: { ...draft, ...b } }),
      [`POST ${BASE}/s1/schedule`]: () => ({ body: { ...draft, status: 'SCHEDULED' } }),
    });
    render(<TeachingSeriesPanel />);
    fireEvent.click(await screen.findByTestId('series-row'));
    const parts = await screen.findByTestId('series-parts');
    // A part with both languages: ready. A part with English only is ready too, with a way to add the French beside it.
    expect(within(parts).getByTestId('series-part-1')).toHaveTextContent('English and French are both recorded.');
    expect(within(parts).getByTestId('series-part-2')).toHaveTextContent('Ready ✓');
    expect(within(parts).getByTestId('series-part-2')).toHaveTextContent('Recorded: English. You can add French later.');
    expect(within(parts).getByTestId('series-add-2')).toHaveTextContent('Add French');
    // Manual: a note instead of the time and gap.
    fireEvent.click(screen.getByTestId('series-mode-MANUAL'));
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ mode: 'MANUAL' }));
    // Choosing one group.
    fireEvent.click(await screen.findByRole('button', { name: 'Douala' }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'PATCH').pop()?.body).toEqual({ allGroups: false, communityIds: ['g2'] }));
    fireEvent.click(screen.getByTestId('series-schedule'));
    await waitFor(() => expect(screen.getByTestId('series-send-next')).toBeInTheDocument());
  });

  it('once going out, it shows how many parts were sent and "Send next part" sends the next one', async () => {
    const running = { ...draft, status: 'RUNNING', releasedCount: 1, parts: draft.parts.map((p, i) => ({ ...p, released: i === 0 })) };
    mockFetch({
      [`GET ${BASE}`]: () => ({ body: { items: [running] } }),
      [`GET ${BASE}/groups`]: () => ({ body: { items: [] } }),
      [`GET ${BASE}/s1`]: () => ({ body: running }),
      [`POST ${BASE}/s1/send-next`]: () => ({ body: { ...running, status: 'DONE', releasedCount: 2, hasNext: false, canChange: false, parts: running.parts.map((p) => ({ ...p, released: true })) } }),
    });
    render(<TeachingSeriesPanel />);
    fireEvent.click(await screen.findByTestId('series-row'));
    expect(await screen.findByTestId('series-progress')).toHaveTextContent('1 of 2 parts sent');
    fireEvent.click(screen.getByTestId('series-send-next'));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url === `${BASE}/s1/send-next`)).toBe(true));
    await waitFor(() => expect(screen.queryByTestId('series-send-next')).toBeNull());
  });
});
