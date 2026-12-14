import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { TeachingPartsSheet } from '../components/chat/TeachingPartsSheet';
import type { SeriesLite } from '../lib/teachingParts';

// The list of parts: by hand (Send on the next part) or by itself (a start time and a gap), and the two can be mixed.
const calls: { url: string; method: string; body: any }[] = [];
const part = (n: number, released = false) => ({ id: `p${n}`, partNumber: n, languages: ['en', 'fr'] as ('en' | 'fr')[], ready: true, complete: true, released });
const base = (over: Partial<SeriesLite> = {}): SeriesLite => ({ id: 's1', title: 'The foundation', mode: 'MANUAL', status: 'DRAFT', releasedCount: 0, startsAt: null, gapMinutes: 5, allGroups: false, communityIds: ['g1'], homeCommunityId: 'g1', hasNext: true, parts: [part(1), part(2)], ...over });
let current: SeriesLite = base();

function mockFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      if (method === 'PATCH') current = { ...current, ...body };
      else if (url.endsWith('/schedule')) current = { ...current, status: 'SCHEDULED' };
      else if (url.endsWith('/send-next')) current = { ...current, status: 'RUNNING', releasedCount: current.releasedCount + 1, parts: current.parts.map((p) => (p.partNumber === current.releasedCount + 1 ? { ...p, released: true } : p)) };
      return Promise.resolve({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => current });
    }),
  );
}
function Host() {
  const [s, setS] = useState(current);
  return <TeachingPartsSheet communityId="g1" items={[s]} onChanged={(n) => { current = n; setS(n); }} onClose={() => {}} />;
}
afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
});

describe('The list of parts: how it goes out', () => {
  it('by hand: nothing goes out by itself, and Send works on the first part with no scheduling step', async () => {
    current = base();
    mockFetch();
    render(<Host />);
    expect(screen.getByTestId('parts-mode-manual')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('parts-how')).toHaveTextContent('Nothing goes out by itself');
    fireEvent.click(screen.getByTestId('parts-send-1'));
    await waitFor(() => expect(screen.getByTestId('parts-send-2')).toBeInTheDocument());
    expect(calls.map((c) => c.url)).toEqual(['/api/member/teaching-series/s1/send-next']);
  });

  it('by itself: asks for a start time and a gap, then sets it going; Send stays off until it is started', async () => {
    current = base();
    mockFetch();
    render(<Host />);
    fireEvent.click(screen.getByTestId('parts-mode-auto'));
    await waitFor(() => expect(calls[0]).toMatchObject({ method: 'PATCH', body: { mode: 'AUTOMATIC' } }));
    expect(await screen.findByTestId('parts-auto')).toBeInTheDocument();
    expect(screen.getByTestId('parts-send-1')).toBeDisabled();
    expect(screen.getByTestId('parts-start-it')).toBeDisabled();
    const d = new Date(Date.now() + 3 * 3600_000);
    const pad = (n: number) => String(n).padStart(2, '0');
    const local = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    fireEvent.change(screen.getByTestId('parts-start'), { target: { value: local } });
    fireEvent.change(screen.getByTestId('parts-gap'), { target: { value: '10' } });
    fireEvent.click(screen.getByTestId('parts-start-it'));
    expect(await screen.findByTestId('parts-auto-on')).toHaveTextContent('one part every 10 minutes');
    const patch = calls.filter((c) => c.method === 'PATCH').pop()!;
    expect(patch.body.gapMinutes).toBe(10);
    expect(new Date(patch.body.startsAt).getTime()).toBe(new Date(local).getTime());
    expect(calls.some((c) => c.url.endsWith('/schedule'))).toBe(true);
    // Once it is going, Send by hand still works.
    await waitFor(() => expect(screen.getByTestId('parts-send-1')).not.toBeDisabled());
  });

  it('while it goes out by itself you can still send the next part yourself, and change the gap', async () => {
    current = base({ mode: 'AUTOMATIC', status: 'RUNNING', releasedCount: 1, gapMinutes: 5, parts: [part(1, true), part(2)] });
    mockFetch();
    render(<Host />);
    expect(screen.getByTestId('parts-auto-on')).toHaveTextContent('one part every 5 minutes after the last one');
    expect(screen.queryByTestId('parts-start')).toBeNull();
    fireEvent.change(screen.getByTestId('parts-gap'), { target: { value: '15' } });
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ gapMinutes: 15 }));
    fireEvent.click(screen.getByTestId('parts-send-2'));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/send-next'))).toBe(true));
  });

  it('can go back to sending by hand', async () => {
    current = base({ mode: 'AUTOMATIC', status: 'RUNNING', releasedCount: 1, parts: [part(1, true), part(2)] });
    mockFetch();
    render(<Host />);
    fireEvent.click(screen.getByTestId('parts-mode-manual'));
    await waitFor(() => expect(calls[0]).toMatchObject({ method: 'PATCH', body: { mode: 'MANUAL' } }));
  });
});
