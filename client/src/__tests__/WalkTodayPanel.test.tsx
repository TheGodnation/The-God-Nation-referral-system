import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { WalkTodayPanel } from '../components/admin/WalkTodayPanel';

// The founder's page of the day: counts, the switch for his automatic messages, and encouragement that is sent only after he confirms.
const json = (body: unknown, status = 200) => Promise.resolve({ ok: status < 300, status, headers: { get: () => 'application/json' }, json: async () => body });
const TODAY = {
  messagesOn: true,
  started: 12,
  passedToday: [
    { personId: 'p1', name: 'Grace Mbah', books: [2] },
    { personId: 'p2', name: 'Paul Tabe', books: [6, 5] },
  ],
  waitingNext: 3,
  quiet: [{ personId: 'q1', name: 'Joel Essomba', book: 3, days: 9 }],
};
const posts: { url: string; body: any }[] = [];
function stub() {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        const body = init.body ? JSON.parse(init.body as string) : {};
        posts.push({ url, body });
        if (url.includes('/walk/settings')) return json({ messagesOn: body.on });
        if (url.includes('/walk/encourage')) return json({ sent: body.personIds.length });
      }
      if (url.includes('/walk/today')) return json(TODAY);
      return json({});
    }),
  );
}
afterEach(() => {
  vi.unstubAllGlobals();
  posts.length = 0;
});

describe('My students · today', () => {
  it('shows the counts, who passed (with the books) and who has been quiet', async () => {
    stub();
    render(<WalkTodayPanel />);
    const panel = await screen.findByTestId('walk-today');
    expect(panel).toHaveTextContent('12');
    expect(within(screen.getByTestId('walk-passed')).getByText('Grace Mbah')).toBeInTheDocument();
    expect(screen.getByTestId('walk-passed')).toHaveTextContent('Book 5, 6 passed');
    expect(screen.getByTestId('walk-quiet')).toHaveTextContent('Joel Essomba');
    expect(screen.getByTestId('walk-quiet')).toHaveTextContent('Book 3 · 9 days');
  });

  it('shows the message first and sends nothing until he confirms; cancelling sends nothing', async () => {
    stub();
    render(<WalkTodayPanel />);
    fireEvent.click(await screen.findByTestId('walk-encourage'));
    expect(screen.getByTestId('walk-confirm')).toHaveTextContent('I am walking with you');
    expect(posts).toHaveLength(0);
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.queryByTestId('walk-confirm')).toBeNull();
    expect(posts).toHaveLength(0);

    fireEvent.click(screen.getByTestId('walk-encourage'));
    fireEvent.click(screen.getByTestId('walk-send'));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].url).toContain('/walk/encourage');
    expect(posts[0].body.personIds).toEqual(['p1', 'p2']);
    expect(await screen.findByText('Sent to 2 people.')).toBeInTheDocument();
  });

  it('the messages switch is on, and one tap switches it off', async () => {
    stub();
    render(<WalkTodayPanel />);
    const toggle = await screen.findByTestId('walk-toggle');
    expect(toggle).toHaveTextContent('ON');
    fireEvent.click(toggle);
    await waitFor(() => expect(screen.getByTestId('walk-toggle')).toHaveTextContent('OFF'));
    expect(posts[0].body).toEqual({ on: false });
  });
});
