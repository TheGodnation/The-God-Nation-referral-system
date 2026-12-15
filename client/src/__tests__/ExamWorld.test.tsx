import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { MemberLearnPage } from '../pages/MemberLearnPage';
import { MemberAssessmentPage } from '../pages/MemberAssessmentPage';
import { MemberAuthProvider } from '../lib/MemberAuthContext';

const calls: { url: string; method: string; body: any }[] = [];

function mockFetch(routes: Record<string, (body: any) => { status?: number; body: unknown }>) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(init.body as string) : undefined;
      calls.push({ url, method, body });
      const key = Object.keys(routes)
        .sort((a, b) => b.length - a.length)
        .find((k) => {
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
  calls.length = 0;
});

const ME = { member: { name: 'Me', email: 'me@x.com', preferredLanguage: 'en', locationCountry: null, locationCity: null, locationArea: null, personId: 'me' } };

const WORLD = {
  offering: { instructionsEn: 'Give by MoMo to 6XX', instructionsFr: null },
  devotionals: [
    {
      id: 'd1',
      titleEn: 'Walking in faith',
      titleFr: null,
      descriptionEn: null,
      descriptionFr: null,
      startDate: '2026-10-01',
      endDate: '2026-10-31',
      bookId: 'book-d1',
      iGaveOffering: false,
      exams: [
        { id: 'w1', weekNumber: 1, titleEn: 'W1', titleFr: null, passMark: 50, open: true, firstScore: 80, firstPassed: true, tries: 1 },
        { id: 'w2', weekNumber: 2, titleEn: 'W2', titleFr: null, passMark: 50, open: true, firstScore: null, firstPassed: null, tries: 0 },
      ],
    },
  ],
  training: {
    enrollment: 'ACTIVE',
    books: [
      { id: 'b1', trainingOrder: 1, titleEn: 'Vision', titleFr: null, descriptionEn: null, descriptionFr: null, unlocked: true, canRead: true, exam: { id: 'e1', passMark: 70, bestPercentage: 90, passed: true } },
      { id: 'b2', trainingOrder: 2, titleEn: 'Character', titleFr: null, descriptionEn: null, descriptionFr: null, unlocked: true, canRead: true, exam: { id: 'e2', passMark: 70, bestPercentage: null, passed: false } },
      { id: 'b3', trainingOrder: 3, titleEn: 'Service', titleFr: null, descriptionEn: null, descriptionFr: null, unlocked: false, canRead: false, exam: null },
    ],
  },
};

function renderLearn() {
  return render(
    <MemoryRouter initialEntries={['/member/learn']}>
      <MemberAuthProvider>
        <Routes>
          <Route path="/member/learn" element={<MemberLearnPage />} />
        </Routes>
      </MemberAuthProvider>
    </MemoryRouter>,
  );
}

describe('The Learn page', () => {
  it('a book in the list has a big cover card: a short taste of the text with Read more, the whole text on a tap, plain words, and Continue reading on the book being read', async () => {
    const long = "_After reading this book, you become a true representative._ " + 'You see what man was made for. '.repeat(12);
    const world = JSON.parse(JSON.stringify(WORLD));
    world.training.books[1].descriptionEn = long;
    world.training.books[1].lastPage = 20;
    world.training.books[1].pageCount = 126;
    mockFetch({ 'GET /api/member/auth/me': () => ({ body: ME }), 'GET /api/member/exam-world': () => ({ body: world }) });
    renderLearn();
    await screen.findByTestId('learn-school');
    const short = screen.getByTestId('learn-book-2');
    expect(short).toHaveTextContent('Read more');
    // The book being read shows its progress and one button to carry on.
    expect(screen.getByTestId('learn-book-progress-2')).toHaveTextContent('Page 20 of 126');
    expect(screen.getByTestId('learn-book-continue-2')).toHaveAttribute('href', '/member/read/b2');
    expect(screen.queryByTestId('learn-book-continue-1')).toBeNull();
    fireEvent.click(short);
    // Opened: the whole text, in plain words (no stray marks), and Show less.
    const full = screen.getByTestId('learn-book-full-2');
    expect(full.textContent).toContain('After reading this book, you become a true representative.');
    expect(full.textContent).not.toMatch(/[_*]/);
    expect(screen.getByTestId('learn-book-2')).toHaveTextContent('Show less');
  });

  it('Learn has two tabs: the Academy (what to do now, then every book, each opening in place) and the Dominion Clinic', async () => {
    mockFetch({ 'GET /api/member/auth/me': () => ({ body: ME }), 'GET /api/member/exam-world': () => ({ body: WORLD }) });
    renderLearn();
    await screen.findByTestId('learn-school');
    expect(screen.getByRole('heading', { level: 1, name: 'Leadership Academy' })).toBeInTheDocument();
    // Book 1 passed, Book 2 open: the card says to read Book 2, with one button into the book.
    const now = screen.getByTestId('study-now');
    expect(now).toHaveAttribute('data-step', 'read');
    expect(now).toHaveTextContent('Read Book 2');
    expect(within(now).getByTestId('study-go')).toHaveAttribute('href', '/member/read/b2');
    // Every book: passed, now, locked; tapping one opens it right there (Read, and its page for the exam).
    expect(screen.getByTestId('learn-book-1')).toHaveTextContent('Passed with 90%');
    expect(screen.getByTestId('learn-book-2')).toHaveTextContent('Now');
    expect(screen.getByTestId('learn-book-3')).toHaveTextContent('🔒');
    fireEvent.click(screen.getByTestId('learn-book-2'));
    const open = screen.getByTestId('learn-book-open-2');
    expect(within(open).getByRole('link', { name: /Read/ })).toHaveAttribute('href', '/member/read/b2');
    expect(within(open).getByRole('link', { name: /Exam and more/ })).toHaveAttribute('href', '/member/school/b2');
    expect(screen.queryByTestId('study-start')).toBeNull();
    // Everything else about the Academy is on the same page.
    expect(screen.getByTestId('academy-facts')).toHaveTextContent('pass mark 70%');
    expect(screen.getByTestId('academy-faq')).toHaveTextContent('Do I need to be a pastor?');
    expect(screen.queryByTestId('learn-clinic')).toBeNull();
    // No token-reward line on the Academy (the founder, 12 December 2026).
    expect(screen.queryByTestId('learn-book-reward')).toBeNull();

    // The Dominion Clinic tab.
    fireEvent.click(screen.getByRole('tab', { name: /Dominion Clinic/ }));
    const clinic = await screen.findByTestId('learn-clinic');
    expect(clinic).toHaveTextContent('One short teaching every day of the month, with 5 questions.');
    expect(within(clinic).getByRole('link', { name: "This month's book" })).toHaveAttribute('href', '/member/read/book-d1');
    expect(clinic).toHaveTextContent('Walking in faith');
    expect(within(clinic).getByRole('link', { name: "Today's teaching" })).toHaveAttribute('href', '/member/daily');
    expect(screen.queryByRole('article', { name: 'Walking in faith' })).toBeNull();
    fireEvent.click(screen.getByTestId('learn-clinic-toggle'));
    const devotional = await screen.findByRole('article', { name: 'Walking in faith' });
    expect(within(devotional).getByRole('link', { name: 'Read' })).toHaveAttribute('href', '/member/read/book-d1');
    expect(within(devotional).getByText('80%')).toBeInTheDocument();
    expect(within(devotional).getByRole('link', { name: 'Take exam' })).toHaveAttribute('href', '/member/assessments/w2');
  });

  it('the card follows the person: the exam once the last page is read, the next book after a pass, the payment being checked', async () => {
    const world = (books: unknown[]) => ({ ...WORLD, training: { ...WORLD.training, price: 1200, books } });
    const b1 = WORLD.training.books[0];
    const b2read = { ...WORLD.training.books[1], pageCount: 120, lastPage: 120 };
    mockFetch({ 'GET /api/member/auth/me': () => ({ body: ME }), 'GET /api/member/exam-world': () => ({ body: world([b1, b2read, WORLD.training.books[2]]) }) });
    const first = renderLearn();
    expect(await screen.findByTestId('study-now')).toHaveAttribute('data-step', 'exam');
    expect(screen.getByTestId('study-go')).toHaveAttribute('href', '/member/assessments/e2');
    first.unmount();
    localStorage.clear();

    const passed2 = { ...b2read, exam: { id: 'e2', passMark: 70, bestPercentage: 85, passed: true } };
    const b3 = { ...WORLD.training.books[2], lockedBecause: 'PAYMENT' };
    mockFetch({ 'GET /api/member/auth/me': () => ({ body: ME }), 'GET /api/member/exam-world': () => ({ body: world([b1, passed2, b3]) }) });
    const second = renderLearn();
    const next = await screen.findByTestId('study-now');
    expect(next).toHaveAttribute('data-step', 'next');
    expect(next).toHaveTextContent('Well done! You passed Book 2');
    expect(next).toHaveTextContent('Book 3 is waiting for you.');
    expect(screen.getByTestId('pay-now-continue')).toHaveTextContent('Pay and open Book 3');
    expect(screen.getByTestId('pay-now-continue')).toHaveTextContent('Books 1 and 2');
    second.unmount();
    localStorage.clear();

    mockFetch({ 'GET /api/member/auth/me': () => ({ body: ME }), 'GET /api/member/exam-world': () => ({ body: world([b1, { ...passed2, payment: 'CLAIMED' }, b3]) }) });
    renderLearn();
    const checking = await screen.findByTestId('study-now');
    expect(checking).toHaveAttribute('data-step', 'checking');
    expect(checking).toHaveTextContent('We are checking your payment');
  });

  it('for someone not yet in: "Start Book 1", then the conditions on the same page; "Yes, I agree" sends the conditions and the yes to the founder and opens Book 1', async () => {
    mockFetch({
      'GET /api/member/auth/me': () => ({ body: ME }),
      'GET /api/member/exam-world': () => ({ body: { ...WORLD, training: { ...WORLD.training, enrollment: 'NONE', price: 1100, books: WORLD.training.books.map((b) => ({ ...b, unlocked: false, canRead: false, exam: null })) } } }),
      'POST /api/member/training/begin': () => ({ body: { enrollment: 'REQUESTED', conversationId: 'chat-1', agreed: false } }),
      'POST /api/member/training/agree': () => ({ body: { enrollment: 'ACTIVE', opened: true } }),
    });
    render(
      <MemoryRouter initialEntries={['/member/learn']}>
        <MemberAuthProvider>
          <Routes>
            <Route path="/member/learn" element={<MemberLearnPage />} />
            <Route path="/member/read/:id" element={<p>THE BOOK</p>} />
          </Routes>
        </MemberAuthProvider>
      </MemoryRouter>,
    );
    const price = await screen.findByTestId('learn-price');
    expect(price).toHaveTextContent('1,100 FCFA per book');
    // The founder's welcome, with a way to write to him, and the four steps.
    expect(screen.getByTestId('academy-welcome')).toBeInTheDocument();
    expect(screen.getByTestId('academy-talk')).toBeInTheDocument();
    expect(screen.getByTestId('academy-steps')).toHaveTextContent('Take the exam');
    fireEvent.click(screen.getByTestId('study-start'));
    const sheet = screen.getByTestId('study-before');
    expect(sheet).toHaveTextContent('Pass with 70%');
    expect(sheet).toHaveTextContent('1,100 FCFA');
    fireEvent.click(within(sheet).getByTestId('study-agree'));
    expect(await screen.findByText('THE BOOK')).toBeInTheDocument();
    const urls = calls.filter((c) => c.method === 'POST').map((c) => c.url);
    expect(urls).toEqual(['/api/member/training/begin', '/api/member/training/agree']);
  });

  it('someone who began and has not answered can still agree on the page, or go to the chat with a question', async () => {
    mockFetch({
      'GET /api/member/auth/me': () => ({ body: ME }),
      'GET /api/member/exam-world': () => ({ body: { ...WORLD, training: { ...WORLD.training, enrollment: 'REQUESTED' } } }),
      'GET /api/member/training/agreement': () => ({ body: { pending: true, conversationId: 'chat-9' } }),
      'POST /api/member/training/begin': () => ({ body: { enrollment: 'REQUESTED', conversationId: 'chat-9', agreed: false } }),
    });
    render(
      <MemoryRouter initialEntries={['/member/learn']}>
        <MemberAuthProvider>
          <Routes>
            <Route path="/member/learn" element={<MemberLearnPage />} />
            <Route path="/member/chats/private/:id" element={<p>THE CHAT</p>} />
          </Routes>
        </MemberAuthProvider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByTestId('study-now')).toHaveAttribute('data-step', 'start'));
    fireEvent.click(screen.getByTestId('study-start'));
    fireEvent.click(screen.getByTestId('study-question'));
    expect(await screen.findByText('THE CHAT')).toBeInTheDocument();
  });

  it('shows no price in the Play Store app; "Yes, I agree" asks for approval and the card then says it is waiting', async () => {
    window.history.pushState({}, '', '/?app=play');
    try {
      mockFetch({
        'GET /api/member/auth/me': () => ({ body: ME }),
        'GET /api/member/exam-world': () => ({ body: { ...WORLD, training: { ...WORLD.training, enrollment: 'NONE', price: 1100 } } }),
        'POST /api/member/training/begin': () => ({ body: { enrollment: 'REQUESTED', conversationId: null, agreed: false } }),
        'POST /api/member/training/agree': () => ({ body: { enrollment: 'REQUESTED', opened: false } }),
      });
      renderLearn();
      fireEvent.click(await screen.findByTestId('study-start'));
      expect(screen.queryByTestId('learn-price')).toBeNull();
      expect(screen.getByTestId('study-before')).not.toHaveTextContent('FCFA');
      fireEvent.click(screen.getByTestId('study-agree'));
      await waitFor(() => expect(calls.find((c) => c.url.startsWith('/api/member/training/agree'))?.body).toEqual({ approval: true }));
      expect(calls.find((c) => c.url.startsWith('/api/member/training/begin'))?.body).toEqual({ approval: true });
    } finally {
      window.history.pushState({}, '', '/?app=web');
      sessionStorage.clear();
    }
  });

  it('shows the free-will offering numbers in the details, with the way to write to a representative after giving', async () => {
    mockFetch({ 'GET /api/member/auth/me': () => ({ body: ME }), 'GET /api/member/exam-world': () => ({ body: WORLD }) });
    renderLearn();
    fireEvent.click(await screen.findByRole('tab', { name: /Dominion Clinic/ }));
    fireEvent.click(await screen.findByTestId('learn-clinic-toggle'));
    expect(await screen.findByText('Give by MoMo to 6XX')).toBeInTheDocument();
    expect(screen.getByTestId('learn-offering-support')).toHaveAttribute('href', '/member/give');
  });

});

describe('Exam page: thank you, score and right answers', () => {
  it('shows the thank-you message and the right answers after submitting', async () => {
    mockFetch({
      'GET /api/member/auth/me': () => ({ body: ME }),
      'GET /api/member/assessments/w2/my-attempts': () => ({ body: { items: [] } }),
      'GET /api/member/assessments/w2': () => ({ body: { id: 'w2', titleEn: 'Week 2 exam', titleFr: null, passMark: 50, maxAttempts: null, firstTryCounts: true, open: true } }),
      'POST /api/member/assessments/w2/attempts': () => ({ status: 201, body: { id: 'att1' } }),
      'GET /api/member/attempts/att1/questions': () => ({
        body: {
          status: 'SUBMITTED',
          questions: [
            {
              id: 'q1',
              textEn: 'Who is the Good Shepherd?',
              textFr: null,
              points: 1,
              options: [
                { id: 'o1', textEn: 'Jesus', textFr: null, isCorrect: true },
                { id: 'o2', textEn: 'Moses', textFr: null, isCorrect: false },
              ],
              selectedOptionId: 'o2',
              wasCorrect: false,
            },
          ],
        },
      }),
      'POST /api/member/attempts/att1/submit': () => ({ body: { id: 'att1', attemptNumber: 1, status: 'SUBMITTED', score: 0, maxScore: 1, percentage: 0, passed: false, submittedAt: 'x' } }),
    });
    render(
      <MemoryRouter initialEntries={['/member/assessments/w2']}>
        <MemberAuthProvider>
          <Routes>
            <Route path="/member/assessments/:id" element={<MemberAssessmentPage />} />
          </Routes>
        </MemberAuthProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Only your first try counts. Any later try is for practice.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /start/i }));
    fireEvent.click(await screen.findByLabelText('Moses'));
    fireEvent.click(screen.getByRole('button', { name: /submit/i }));

    expect(await screen.findByText('Thank you! Your answers were submitted.')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'The right answers' })).toBeInTheDocument();
    expect(screen.getByText(/✓ Jesus/)).toBeInTheDocument();
    expect(screen.getByText(/✗ Moses/)).toBeInTheDocument();
  });
});

describe('Exam page: passing a leadership book', () => {
  it('says "Well done!" and offers to pay now and continue, or continue studying and pay later', async () => {
    mockFetch({
      'GET /api/member/auth/me': () => ({ body: ME }),
      'GET /api/member/assessments/e1/my-attempts': () => ({ body: { items: [] } }),
      'GET /api/member/assessments/e1': () => ({ body: { id: 'e1', titleEn: 'Book 1 exam', titleFr: null, passMark: 70, maxAttempts: null, firstTryCounts: true, open: true } }),
      'POST /api/member/assessments/e1/attempts': () => ({ status: 201, body: { id: 'att9' } }),
      'GET /api/member/attempts/att9/questions': () => ({
        body: { status: 'IN_PROGRESS', questions: [{ id: 'q1', textEn: 'Who leads?', textFr: null, points: 1, options: [{ id: 'o1', textEn: 'A servant', textFr: null }, { id: 'o2', textEn: 'A boss', textFr: null }], selectedOptionId: null }] },
      }),
      'POST /api/member/attempts/att9/answers': () => ({ body: {} }),
      'POST /api/member/attempts/att9/submit': () => ({
        body: { id: 'att9', attemptNumber: 1, status: 'SUBMITTED', score: 1, maxScore: 1, percentage: 100, passed: true, submittedAt: 'x', payPrompt: { bookNumber: 1, payableCount: 2, nextWaitsForPayment: true } },
      }),
      'GET /api/member/school': () => ({
        body: {
          enrollment: 'ACTIVE',
          price: 1200,
          owed: { books: 1, amount: 1200 },
          maxGraceBooks: 5,
          graceRequest: null,
          books: [
            { id: 'b1', trainingOrder: 1, titleEn: 'Vision', titleFr: null, unlocked: true, canRead: true, payment: null, lockedBecause: null, exam: { id: 'e1', passMark: 70, bestPercentage: 100, passed: true } },
            { id: 'b2', trainingOrder: 2, titleEn: 'Character', titleFr: null, unlocked: false, canRead: false, payment: null, lockedBecause: 'PAYMENT', exam: null },
          ],
        },
      }),
    });
    render(
      <MemoryRouter initialEntries={['/member/assessments/e1']}>
        <MemberAuthProvider>
          <Routes>
            <Route path="/member/assessments/:id" element={<MemberAssessmentPage />} />
          </Routes>
        </MemberAuthProvider>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('button', { name: /start/i }));
    fireEvent.click(await screen.findByLabelText('A servant'));
    fireEvent.click(screen.getByRole('button', { name: /submit/i }));
    expect(await screen.findByTestId('well-done')).toHaveTextContent('Well done! You passed Book 1.');
    const choice = screen.getByTestId('next-book-choice');
    expect(within(choice).getByRole('link', { name: 'Pay now and continue to Book 2' })).toHaveAttribute('href', '/member/school?pay=1');
    expect(within(choice).getByRole('button', { name: 'Continue studying, pay later' })).toBeInTheDocument();
    expect(choice).toHaveTextContent('you pay for it later together with Book 1');
  });
});

