import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { DailyRecordsPanel } from '../components/admin/DailyRecordsPanel';

// The reward teachers (central admin): his own short list (pick from the practising teachers, or add any member), and on each day the
// teacher he names, with "Taught" / "Did not teach".
const calls: { url: string; method: string; body: any }[] = [];
function mockFetch(routes: Record<string, (body: any) => unknown>) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      const key = Object.keys(routes).sort((a, b) => b.length - a.length).find((k) => {
        const [m, path] = k.split(' ');
        return m === method && url.includes(path);
      });
      return Promise.resolve({ ok: Boolean(key), status: key ? 200 : 404, headers: { get: () => 'application/json' }, json: async () => (key ? routes[key](body) : { error: 'x' }) });
    }),
  );
}
afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
});

const DAYS = { audience: 40, days: [{ id: 'd1', dayNumber: 1, dateLine: 'Day 1', hookTitle: 'You Were Made to Rule', postedAt: '2026-12-01T06:20:00Z', postedVia: 'AUTO', read: 3, answered: 2, early: 2, averageScore: 4, tokens: 20, ratings: { EXCELLENT: 1, VERY_GOOD: 0, GOOD: 0, KEEP_GOING: 0, POOR: 0 } }] };

describe('Reward teachers', () => {
  it('shows his list, offers the practising teachers to pick from, and adds one', async () => {
    let teachers: { personId: string; name: string }[] = [];
    let candidates = [{ personId: 'p1', name: 'Practising Pat' }, { personId: 'p2', name: 'Practising Quinn' }];
    mockFetch({
      'GET /records/teachers': () => ({ teachers, candidates }),
      'POST /records/teachers': (b) => {
        const c = candidates.find((x) => x.personId === b.personId)!;
        teachers = [...teachers, c];
        candidates = candidates.filter((x) => x.personId !== b.personId);
        return { teachers, candidates };
      },
      'DELETE /records/teachers/p1': () => {
        candidates = [...candidates, { personId: 'p1', name: 'Practising Pat' }];
        teachers = [];
        return { teachers, candidates };
      },
      'GET /records': () => DAYS,
    });
    render(<DailyRecordsPanel base="/records" />);
    fireEvent.click(await screen.findByTestId('daily-records-teachers-tab'));
    const box = await screen.findByTestId('reward-teachers');
    expect(box).toHaveTextContent('No reward teachers yet');
    expect(box).toHaveTextContent('Practising Pat');
    expect(box).toHaveTextContent('Practising Quinn');
    // Only the one he picks is added; the other practising teacher is not a reward teacher.
    fireEvent.click(screen.getByTestId('reward-teacher-add-p1'));
    await waitFor(() => expect(screen.getByTestId('reward-teacher-remove-p1')).toBeInTheDocument());
    expect(screen.queryByTestId('reward-teacher-remove-p2')).toBeNull();
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ personId: 'p1' });
    fireEvent.click(screen.getByTestId('reward-teacher-remove-p1'));
    await waitFor(() => expect(screen.queryByTestId('reward-teacher-remove-p1')).toBeNull());
  });

  it('on a day: names one of the reward teachers, then confirms "Taught"; the reward is shown as theirs', async () => {
    let teacher: any = { named: null, decision: null, decidedAt: null, rewardOwner: { personId: 'a1', name: 'Evangelist Author' }, rewardAmount: 25, blockClosed: false };
    mockFetch({
      'GET /records/teachers': () => ({ teachers: [{ personId: 'p9', name: 'Chosen Cleo' }], candidates: [] }),
      'PUT /records/d1/teacher': (b) => {
        teacher = { ...teacher, named: b.personId ? { personId: b.personId, name: 'Chosen Cleo' } : null };
        return teacher;
      },
      'POST /records/d1/teacher-decision': (b) => {
        teacher = b.decision === 'TAUGHT' ? { ...teacher, decision: 'TAUGHT', rewardOwner: { personId: 'p9', name: 'Chosen Cleo' } } : { ...teacher, decision: 'NOT_TAUGHT', rewardOwner: { personId: 'a1', name: 'Evangelist Author' } };
        return teacher;
      },
      'GET /records/d1': () => ({ id: 'd1', dayNumber: 1, hookTitle: 'You Were Made to Rule', postedAt: '2026-12-01T06:20:00Z', postedVia: 'AUTO', people: [], notRead: [], teacher }),
      'GET /records': () => DAYS,
    });
    render(<DailyRecordsPanel base="/records" />);
    fireEvent.click(await screen.findByTestId('daily-record-day-1'));
    const boxEl = await screen.findByTestId('day-teacher-box');
    expect(boxEl).toHaveTextContent("The reward (25) is Evangelist Author's.");
    // Taught needs a named teacher first.
    expect(within(boxEl).getByTestId('day-teacher-taught')).toBeDisabled();
    await waitFor(() => expect(within(boxEl).getByRole('option', { name: 'Chosen Cleo' })).toBeInTheDocument());
    fireEvent.change(within(boxEl).getByTestId('day-teacher-select'), { target: { value: 'p9' } });
    await waitFor(() => expect(within(boxEl).getByTestId('day-teacher-taught')).not.toBeDisabled());
    // Naming pays nothing yet.
    expect(boxEl).toHaveTextContent("Evangelist Author's");
    fireEvent.click(within(boxEl).getByTestId('day-teacher-taught'));
    await waitFor(() => expect(boxEl).toHaveTextContent("The reward (25) is Chosen Cleo's."));
    expect(boxEl).toHaveTextContent('Confirmed: taught by Chosen Cleo.');
    expect(within(boxEl).getByTestId('day-teacher-select')).toBeDisabled();
    fireEvent.click(within(boxEl).getByTestId('day-teacher-not-taught'));
    await waitFor(() => expect(boxEl).toHaveTextContent("Evangelist Author's"));
  });

  it('says when the day\'s token block is closed and disables the taps', async () => {
    mockFetch({
      'GET /records/teachers': () => ({ teachers: [{ personId: 'p9', name: 'Chosen Cleo' }], candidates: [] }),
      'GET /records/d1': () => ({ id: 'd1', dayNumber: 1, hookTitle: 'T', postedAt: '2026-12-01T06:20:00Z', postedVia: 'AUTO', people: [], notRead: [], teacher: { named: { personId: 'p9', name: 'Chosen Cleo' }, decision: null, decidedAt: null, rewardOwner: { personId: 'a1', name: 'Evangelist Author' }, rewardAmount: 25, blockClosed: true } }),
      'GET /records': () => DAYS,
    });
    render(<DailyRecordsPanel base="/records" />);
    fireEvent.click(await screen.findByTestId('daily-record-day-1'));
    const boxEl = await screen.findByTestId('day-teacher-box');
    expect(boxEl).toHaveTextContent("token block is closed");
    expect(within(boxEl).getByTestId('day-teacher-taught')).toBeDisabled();
  });
});
