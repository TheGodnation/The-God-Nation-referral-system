import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { DailyRecordsPanel } from '../components/admin/DailyRecordsPanel';

// The central admin's records of the daily teaching: each day, one day's people (and who has not read), and each member's month.
function mockFetch(routes: Record<string, unknown>) {
  vi.stubGlobal('fetch', vi.fn((url: string) => {
    const key = Object.keys(routes).sort((a, b) => b.length - a.length).find((k) => url.endsWith(k));
    return Promise.resolve({ ok: Boolean(key), status: key ? 200 : 404, headers: { get: () => 'application/json' }, json: async () => (key ? routes[key] : { error: 'x' }) });
  }));
}
afterEach(() => vi.unstubAllGlobals());

describe('DailyRecordsPanel', () => {
  it('lists the days, opens one with each person and who has not read, and shows the month by member', async () => {
    mockFetch({
      '/records': { audience: 40, days: [{ id: 'd1', dayNumber: 1, dateLine: 'Day 1', hookTitle: 'You Were Made to Rule', postedAt: '2026-12-01T19:05:00Z', postedVia: 'AUTO', read: 14, answered: 9, early: 7, averageScore: 3.8, tokens: 62, ratings: { EXCELLENT: 3, VERY_GOOD: 2, GOOD: 2, KEEP_GOING: 1, POOR: 1 } }] },
      '/records/d1': { id: 'd1', dayNumber: 1, hookTitle: 'You Were Made to Rule', postedAt: null, postedVia: 'AUTO', people: [{ personId: 'p1', name: 'Grace Ngwa', readAt: '2026-12-01T19:10:00Z', answered: true, correct: 5, label: 'EXCELLENT', tokens: 10, doubled: true, answeredAt: '2026-12-01T19:20:00Z' }, { personId: 'p2', name: 'Paul Tabi', readAt: '2026-12-01T20:00:00Z', answered: false, correct: null, label: null, tokens: null, doubled: false, answeredAt: null }], notRead: [{ personId: 'p3', name: 'Eric Fon' }] },
      '/records/members': { daysPosted: 1, members: [{ personId: 'p1', name: 'Grace Ngwa', read: 1, answered: 1, correct: 5, averageScore: 5, tokens: 10 }] },
    });
    render(<DailyRecordsPanel base="/records" />);
    const day = await screen.findByTestId('daily-record-day-1');
    expect(day).toHaveTextContent('14 of 40 read · 9 answered (7 early, double tokens)');
    expect(day).toHaveTextContent('Average 3.8/5');
    expect(day).toHaveTextContent('Excellent 3');
    fireEvent.click(day);
    const detail = await screen.findByTestId('daily-record-detail');
    expect(detail).toHaveTextContent('Grace Ngwa');
    expect(detail).toHaveTextContent('5/5 Excellent');
    expect(detail).toHaveTextContent('Read, not answered');
    expect(screen.getByTestId('daily-record-not-read')).toHaveTextContent('Eric Fon');
    fireEvent.click(screen.getByTestId('daily-records-members-tab'));
    expect(await screen.findByTestId('daily-records-month')).toHaveTextContent('Grace Ngwa');
  });
});
