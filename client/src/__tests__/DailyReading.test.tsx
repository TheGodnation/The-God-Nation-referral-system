import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { MemberDailyReadingPage, ReadingText } from '../pages/MemberDailyReadingPage';
import { DailyReadingCard, DailyReadingPostButton } from '../components/chat/DailyReadingCard';
import type { DailyCardInfo } from '../components/chat/types';

// The Dominion Clinic daily teaching: the card in Headquarters (double tokens said clearly, who answered with their rating and
// tokens), the reading as written, the five questions with one try, and the result with the correct answers and reasons.

const calls: { url: string; method: string; body: any }[] = [];
function mockFetch(routes: Record<string, (body: any) => { status?: number; body: unknown }>) {
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, method, body });
    const key = Object.keys(routes).sort((a, b) => b.length - a.length).find((k) => {
      const [m, p] = k.split(' ');
      return m === method && url.startsWith(p);
    });
    const res = key ? routes[key](body) : { status: 404, body: { error: 'not found' } };
    const status = res.status ?? 200;
    return Promise.resolve({ ok: status < 300, status, headers: { get: () => 'application/json' }, json: async () => res.body });
  }));
}
afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
});

const later = (h: number) => new Date(Date.now() + h * 3600000).toISOString();
const card = (over: Partial<DailyCardInfo> = {}): DailyCardInfo => ({
  readingId: 'r1', dayNumber: 1, image: 'daily-images/day-1-wide.jpg', dateLine: 'Day 1 | Tuesday, 1 December 2026', hookTitle: 'You Were Made to Rule, and the Door Is Open',
  excerpt: 'In a village, there lived a family of farmers.',
  doubleUntil: later(70), openUntil: later(160), readCount: 3, answeredCount: 2,
  answerers: [
    { personId: 'p1', name: 'Grace Ngwa', photoUrl: null, correct: 5, label: 'EXCELLENT', tokens: 10 },
    { personId: 'p2', name: 'Paul Tabi', photoUrl: null, correct: 2, label: 'KEEP_GOING', tokens: 4 },
  ],
  mine: { read: false, answered: false, correct: null, tokens: null, canAnswer: true },
  ...over,
});

const READING = {
  id: 'r1', bookTitle: 'Dominion Clinic, December 2026', dayNumber: 1, dateLine: 'Day 1 | Tuesday, 1 December 2026',
  hookTitle: 'You Were Made to Rule, and the Door Is Open',
  body: 'In a village, there lived a family of farmers.\n\n## Made to rule\n\n1. **Be fruitful.** Bear fruit.\n2. **Multiply.** Spread what you have.\n\n**Remember.**\n- You were made in God\'s image.\n\n**Say:** *I was made to rule.*',
  questions: Array.from({ length: 5 }, (_, i) => ({ text: `Question ${i + 1}?`, options: { A: `A${i + 1}`, B: `B${i + 1}`, C: `C${i + 1}` } })),
  postedAt: new Date().toISOString(), doubleUntil: later(70), openUntil: later(160), canAnswer: true, doubleNow: true, result: null,
  images: { square: 'daily-images/day-1-square.jpg', wide: 'daily-images/day-1-wide.jpg', full: 'api/daily-share/r1/full.jpg?v=a' },
};

describe('the daily card in Headquarters', () => {
  it('says double tokens clearly and lists who answered with their rating and tokens', () => {
    render(<MemoryRouter><DailyReadingCard messageId="m1" initial={card()} /></MemoryRouter>);
    expect(screen.getByText('You Were Made to Rule, and the Door Is Open')).toBeInTheDocument();
    // Navy and gold with its own ribbon and day circle, unlike the leadership groups' light blue cards.
    expect(screen.getByTestId('daily-ribbon')).toHaveTextContent('Dominion Clinic');
    expect(screen.getByTestId('daily-day')).toHaveTextContent('Day1');
    expect(screen.getByTestId('daily-excerpt')).toHaveTextContent('In a village, there lived a family of farmers. Read more');
    expect(screen.getByTestId('daily-double')).toHaveTextContent('Double King\'s Tokens: 2 per correct answer');
    expect(screen.getByTestId('daily-counts')).toHaveTextContent('3 read · 2 answered');
    const list = screen.getByTestId('daily-answerers');
    expect(list).toHaveTextContent('Grace Ngwa');
    expect(list).toHaveTextContent('Excellent');
    expect(list).toHaveTextContent('Keep going');
    expect(list).toHaveTextContent('👑 10');
    expect(screen.getByTestId('daily-open')).toHaveAttribute('href', '/member/daily/r1');
    expect(screen.getByTestId('daily-open')).toHaveTextContent('Read and answer the 5 questions');
  });

  it('shows the day\'s teacher, and only the teacher, the Teacher\'s reward on the card', () => {
    const { unmount } = render(<MemoryRouter><DailyReadingCard messageId="m1" initial={card({ teacherReward: 25 })} /></MemoryRouter>);
    expect(screen.getByTestId('daily-teacher-reward')).toHaveTextContent("Teacher's reward: 25 King's Tokens for teaching this day.");
    unmount();
    render(<MemoryRouter><DailyReadingCard messageId="m1" initial={card({ teacherReward: null })} /></MemoryRouter>);
    expect(screen.queryByTestId('daily-teacher-reward')).toBeNull();
  });

  it('shows the member\'s own score once they have answered', () => {
    render(<MemoryRouter><DailyReadingCard messageId="m1" initial={card({ mine: { read: true, answered: true, correct: 4, tokens: 8, canAnswer: false } })} /></MemoryRouter>);
    expect(screen.getByTestId('daily-mine')).toHaveTextContent('You scored 4/5');
    expect(screen.getByTestId('daily-mine')).toHaveTextContent('8 King\'s Tokens');
    expect(screen.getByTestId('daily-open')).toHaveTextContent('Read again and see the answers');
  });

  it('offers "Teaching finished" only in Headquarters, to whoever may post it', async () => {
    mockFetch({
      'GET /api/member/daily-readings/today': () => ({ body: { canPost: true, headquartersCommunityId: 'hq', reading: { dayNumber: 2, hookTitle: 'The Day the Keys Changed Hands' } } }),
      'POST /api/member/daily-readings/today/post': () => ({ body: { id: 'r2' } }),
    });
    const onPosted = vi.fn();
    const { unmount } = render(<DailyReadingPostButton communityId="other-group" onPosted={onPosted} />);
    await waitFor(() => expect(calls.length).toBe(1));
    expect(screen.queryByTestId('daily-post')).toBeNull();
    unmount();
    render(<DailyReadingPostButton communityId="hq" onPosted={onPosted} />);
    fireEvent.click(await screen.findByRole('button', { name: /Teaching finished: post today's reading/ }));
    await waitFor(() => expect(onPosted).toHaveBeenCalled());
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/today/post'))).toBe(true);
  });
});

describe('reading and answering', () => {
  it('shows the day\'s picture first, above the ribbon and the heading; nothing else of the card changes', () => {
    render(<MemoryRouter><DailyReadingCard messageId="m1" initial={card()} /></MemoryRouter>);
    const picture = screen.getByTestId('daily-card-picture');
    expect(picture).toHaveAttribute('src', '/daily-images/day-1-wide.jpg');
    const ribbon = screen.getByTestId('daily-ribbon');
    expect(picture.compareDocumentPosition(ribbon) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId('daily-open')).toHaveAttribute('href', '/member/daily/r1');
  });

  it('a card without a picture (an older message) still shows as before', () => {
    render(<MemoryRouter><DailyReadingCard messageId="m1" initial={card({ image: undefined })} /></MemoryRouter>);
    expect(screen.queryByTestId('daily-card-picture')).toBeNull();
    expect(screen.getByTestId('daily-ribbon')).toBeInTheDocument();
  });

  it('draws the teaching as written: headings, steps, points, bold and italic', () => {
    render(<ReadingText body={READING.body} />);
    expect(screen.getByRole('heading', { name: 'Made to rule' })).toBeInTheDocument();
    expect(screen.getByText('Be fruitful.').tagName).toBe('STRONG');
    expect(screen.getByText('I was made to rule.').tagName).toBe('EM');
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
  });

  it('explains the token rule, needs all five answers, then shows the score, rating, tokens, correct answers and reasons', async () => {
    mockFetch({
      'GET /api/member/daily-readings/r1': () => ({ body: READING }),
      'POST /api/member/daily-readings/r1/answers': (b) => ({
        body: {
          ...READING, canAnswer: false,
          result: { correct: 4, total: 5, label: 'VERY_GOOD', tokens: 8, doubled: true, answeredAt: new Date().toISOString(), review: b.choices.map((c: string, i: number) => ({ chosen: c, correct: i === 4 ? 'A' : c, why: `Because ${i + 1}.` })) },
        },
      }),
    });
    render(
      <MemoryRouter initialEntries={['/member/daily/r1']}>
        <Routes><Route path="/member/daily/:id" element={<MemberDailyReadingPage />} /></Routes>
      </MemoryRouter>,
    );
    const title = await screen.findByRole('heading', { level: 1, name: 'You Were Made to Rule, and the Door Is Open' });
    // The day's picture comes first, above the heading.
    const picture = screen.getByTestId('daily-picture');
    expect(picture).toHaveAttribute('src', '/api/daily-share/r1/full.jpg?v=a');
    expect(picture.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId('daily-token-rule')).toHaveTextContent('2 King\'s Tokens for each correct answer');
    expect(screen.getByTestId('daily-token-rule')).toHaveTextContent('first 72 hours');
    fireEvent.click(screen.getByTestId('daily-submit'));
    expect(await screen.findByRole('alert')).toHaveTextContent('all five questions');
    for (let q = 1; q <= 5; q++) fireEvent.click(screen.getByLabelText(`B. B${q}`, { exact: false }));
    fireEvent.click(screen.getByTestId('daily-submit'));
    expect(await screen.findByTestId('daily-result')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ choices: ['B', 'B', 'B', 'B', 'B'] });
    expect(screen.getByTestId('daily-label')).toHaveTextContent('Very good');
    expect(screen.getByTestId('daily-earned')).toHaveTextContent('You earned 8 King\'s Tokens');
    expect(screen.getByTestId('daily-result')).toHaveTextContent('You answered early and earned double tokens!');
    expect(screen.getByTestId('daily-review-5')).toHaveTextContent('Correct answer: A. A5');
    expect(screen.getByTestId('daily-review-5')).toHaveTextContent('Because 5.');
  });
});

describe('answers made on the shared page', () => {
  const page = () =>
    render(
      <MemoryRouter initialEntries={['/member/daily/r1']}>
        <Routes><Route path="/member/daily/:id" element={<MemberDailyReadingPage />} /></Routes>
      </MemoryRouter>,
    );
  const RESULT = { correct: 4, total: 5, label: 'VERY_GOOD', tokens: 8, doubled: true, answeredAt: new Date().toISOString(), review: ['B', 'B', 'B', 'B', 'C'].map((c) => ({ chosen: c, correct: 'B', why: 'Because.' })) };

  it('registers the first picks of a visitor who joined as their one try, in the book\'s own order, and says so', async () => {
    localStorage.setItem('godnation:daily-picks:r1', JSON.stringify({ choices: ['B', 'B', 'B', 'B', 'C'], at: Date.now() }));
    mockFetch({
      'GET /api/member/daily-readings/r1': () => ({ body: READING }),
      'POST /api/member/daily-readings/r1/answers': () => ({ body: { ...READING, canAnswer: false, result: RESULT } }),
    });
    page();
    expect(await screen.findByTestId('daily-result')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ choices: ['B', 'B', 'B', 'B', 'C'], original: true });
    expect(screen.getByTestId('daily-from-link')).toHaveTextContent('registered on your account');
    expect(screen.getByTestId('daily-earned')).toHaveTextContent('8 King\'s Tokens');
    expect(localStorage.getItem('godnation:daily-picks:r1')).toBeNull();
  });

  it('does not answer again for a member who already answered, and forgets the picks', async () => {
    localStorage.setItem('godnation:daily-picks:r1', JSON.stringify({ choices: ['B', 'B', 'B', 'B', 'C'], at: Date.now() }));
    mockFetch({ 'GET /api/member/daily-readings/r1': () => ({ body: { ...READING, canAnswer: false, result: RESULT } }) });
    page();
    await screen.findByTestId('daily-result');
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    expect(screen.queryByTestId('daily-from-link')).toBeNull();
    expect(localStorage.getItem('godnation:daily-picks:r1')).toBeNull();
  });

  it('leaves the questions to answer as usual when there are no picks', async () => {
    mockFetch({ 'GET /api/member/daily-readings/r1': () => ({ body: READING }) });
    page();
    expect(await screen.findByTestId('daily-submit')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });
});

