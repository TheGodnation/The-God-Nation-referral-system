import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { MemberLearnPage } from '../pages/MemberLearnPage';
import { MemberAuthProvider } from '../lib/MemberAuthContext';
import { journeyOf } from '../components/learn/JourneyDots';
import { QuickAsk, WalkingStrip } from '../components/chat/FounderChatExtras';

// "Walking with each student" (decided by the founder on 15 December 2026): the founder's line and the 16 dots on the Learn page and
// in the chat with him, four first-sentence taps, and the invitation to the team after the books, with "Read more".
const json = (body: unknown, status = 200) => Promise.resolve({ ok: status < 300, status, headers: { get: () => 'application/json' }, json: async () => body });
const ME = { member: { name: 'Me', email: 'me@x.com', preferredLanguage: 'en', personId: 'me', profileComplete: true, termsAccepted: true } };
const book = (n: number, extra: Record<string, unknown> = {}) => ({ id: `b${n}`, trainingOrder: n, titleEn: `Book ${n}`, titleFr: null, descriptionEn: null, descriptionFr: null, unlocked: n <= 3, canRead: n <= 3, exam: n <= 3 ? { id: `e${n}`, passMark: 70, bestPercentage: n < 3 ? 80 : null, passed: n < 3 } : null, ...extra });
const training = (enrollment: string) => ({ enrollment, books: Array.from({ length: 16 }, (_, i) => book(i + 1)) });

function stub(enrollment: string) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      if (url.includes('/api/member/auth/me')) return json(ME);
      if (url.includes('/api/member/exam-world')) return json({ offering: {}, devotionals: [], training: training(enrollment) });
      if (url.includes('/api/member/contact/founder')) return json({ founder: { personId: 'f', name: 'Stanley', photoUrl: null } });
      if (url.includes('/api/settings/public')) return json({ content: {} });
      return json({ items: [], count: 0 });
    }),
  );
}
afterEach(() => vi.unstubAllGlobals());

const renderLearn = () =>
  render(
    <MemoryRouter initialEntries={['/member/learn']}>
      <MemberAuthProvider>
        <Routes>
          <Route path="/member/learn" element={<MemberLearnPage />} />
        </Routes>
      </MemberAuthProvider>
    </MemoryRouter>,
  );

describe('the journey of a student', () => {
  it('counts the books passed and finds the book in hand; nothing for someone who is not studying', () => {
    expect(journeyOf(training('ACTIVE') as never)).toEqual({ done: 2, total: 16, current: 3 });
    expect(journeyOf(training('NONE') as never)).toBeNull();
    expect(journeyOf(null)).toBeNull();
  });
});

describe('Learn page', () => {
  it('a student sees the founder walking with them: the book in hand, how many are done, and 16 dots', async () => {
    stub('ACTIVE');
    renderLearn();
    const card = await screen.findByTestId('academy-walking');
    expect(card).toHaveTextContent('is walking with you');
    expect(card).toHaveTextContent('Book 3 · in progress · 2 of 16 done');
    const dots = screen.getByTestId('journey-dots').querySelectorAll('span');
    expect(dots).toHaveLength(16);
    expect(Array.from(dots).filter((d) => d.getAttribute('data-state') === 'done')).toHaveLength(2);
    expect(Array.from(dots).filter((d) => d.getAttribute('data-state') === 'now')).toHaveLength(1);
  });

  it('someone who has not begun sees the welcome with the way it goes (read, exam, pay, next book) and no walking card', async () => {
    stub('NONE');
    renderLearn();
    const welcome = await screen.findByTestId('academy-welcome');
    expect(welcome).toHaveTextContent('read it, write its exam, pay for it, and the next book opens');
    expect(screen.queryByTestId('academy-walking')).toBeNull();
  });

  it('after the books: the invitation to the team, with Read more that opens the rest', async () => {
    stub('NONE');
    renderLearn();
    const after = await screen.findByTestId('academy-after');
    expect(after).toHaveTextContent('you will be invited to join THE GOD NATION team');
    expect(screen.queryByTestId('academy-after-more')).toBeNull();
    fireEvent.click(screen.getByTestId('academy-after-toggle'));
    expect(screen.getByTestId('academy-after-more')).toHaveTextContent('Leadership and media');
    expect(screen.getByTestId('academy-after-toggle')).toHaveTextContent('Show less');
  });
});

describe('Chat with the founder', () => {
  it('the walking strip shows the dots for a student', async () => {
    stub('ACTIVE');
    render(
      <MemoryRouter>
        <MemberAuthProvider>
          <WalkingStrip />
        </MemberAuthProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('walking-strip')).toHaveTextContent('Your journey · 2 of 16 books done');
  });

  it('four first-sentence taps, each hands its sentence to the writing box', async () => {
    const onPick = vi.fn();
    render(<QuickAsk onPick={onPick} />);
    const chips = screen.getAllByTestId('quick-ask-chip');
    expect(chips).toHaveLength(4);
    fireEvent.click(chips[0]);
    expect(onPick).toHaveBeenCalledWith('I have a question about the books: ');
    await waitFor(() => expect(chips[2]).toHaveTextContent('About payment'));
  });
});
