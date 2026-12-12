import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RepRings, leaderScore } from '../components/leader/RepRings';
import { buildTasks } from '../components/leader/LeaderToday';

// The representative's rings, and the weekly report as the last card of Start.

const calls: { url: string; method: string }[] = [];
afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
});
const json = (body: unknown) => Promise.resolve({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => body });

describe('Representative rings', () => {
  it('scores: report on time and latest instruction done', () => {
    expect(leaderScore('GREEN', true)).toBe(100);
    expect(leaderScore('GREEN', false)).toBe(50);
    expect(leaderScore('RED', false)).toBe(0);
    expect(leaderScore('RED', null)).toBe(0);
    expect(leaderScore('NEW', null)).toBeNull();
  });

  it('draws a ring around each leader; "Remind" reminds the late reports and the latest instruction', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? 'GET' });
      if (url.startsWith('/api/member/rep-weekly-reports/overview')) return json({ leaders: [{ personId: 'a', name: 'John Fon', colour: 'GREEN' }, { personId: 'b', name: 'Ruth Bih', colour: 'RED' }] });
      if (url === '/api/member/rep-instructions/') return json({ items: [{ id: 'i1', title: 'Call your new members', createdAt: '2026-12-10T10:00:00Z', total: 2, done: 1 }] });
      if (url === '/api/member/rep-instructions/i1') return json({ recipients: [{ personId: 'a', status: 'DONE' }, { personId: 'b', status: 'WAITING' }] });
      return json({});
    }));
    const open = vi.fn();
    render(<MemoryRouter><RepRings onOpenSection={open} /></MemoryRouter>);
    await waitFor(() => expect(screen.getByTestId('rep-ring-a')).toHaveAttribute('data-score', '100'));
    expect(screen.getByTestId('rep-ring-b')).toHaveAttribute('data-score', '0');
    expect(screen.getByText(/Call your new members/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('rep-remind'));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/member/rep-instructions/i1/remind' && c.method === 'POST')).toBe(true));
    expect(calls.some((c) => c.url === '/api/member/rep-weekly-reports/remind' && c.method === 'POST')).toBe(true);
    fireEvent.click(screen.getByTestId('rep-new-instruction'));
    expect(open).toHaveBeenCalledWith('repInstructions');
  });
});

describe('Start: the weekly report', () => {
  it('comes as the last card when this week’s report is still to send', () => {
    const tasks = buildTasks([], 1, 5, true);
    expect(tasks.map((t) => t.type)).toEqual(['instructions', 'report']);
    expect(buildTasks([], 0, 5, false)).toEqual([]);
  });
});
