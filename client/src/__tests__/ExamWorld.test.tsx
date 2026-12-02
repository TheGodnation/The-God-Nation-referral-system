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
  it('shows the Leadership Academy first (how it works in four steps), then the Dominion Clinic with its exams a tap away', async () => {
    mockFetch({ 'GET /api/member/auth/me': () => ({ body: ME }), 'GET /api/member/exam-world': () => ({ body: WORLD }) });
    renderLearn();
    const schoolCard = await screen.findByTestId('learn-school');
    const clinic = screen.getByTestId('learn-clinic');
    expect(schoolCard.compareDocumentPosition(clinic) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Learn' })).toBeInTheDocument();
    expect(screen.queryByText(/Exam World/)).toBeNull();
    const steps = within(screen.getByTestId('learn-steps')).getAllByRole('listitem');
    expect(steps).toHaveLength(4);
    expect(steps[0]).toHaveTextContent('Book 1 is open to everyone. Start reading now.');
    expect(steps[1]).toHaveTextContent('You need 70% to pass.');
    expect(steps[3]).toHaveTextContent('Pay now, for one book or several at once. Or Study now, pay later: ask the leadership for permission');
    // The ⓘ sign opens a short explanation.
    fireEvent.click(within(steps[3]).getByTestId('info-tip'));
    expect(within(steps[3]).getByRole('note')).toHaveTextContent('Both buttons are on the Academy page.');
    expect(within(schoolCard).getByTestId('learn-progress')).toHaveTextContent('1 of 3 books passed');
    expect(within(schoolCard).getByRole('link', { name: 'Open the Academy' })).toHaveAttribute('href', '/member/school');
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

  it('shows the free-will offering numbers in the details, with the way to write to a representative after giving', async () => {
    mockFetch({ 'GET /api/member/auth/me': () => ({ body: ME }), 'GET /api/member/exam-world': () => ({ body: WORLD }) });
    renderLearn();
    fireEvent.click(await screen.findByTestId('learn-clinic-toggle'));
    expect(await screen.findByText('Give by MoMo to 6XX')).toBeInTheDocument();
    expect(screen.getByTestId('learn-offering-support')).toHaveAttribute('href', '/member/give');
  });

  it('invites a non-trainee into the Leadership Academy', async () => {
    mockFetch({
      'GET /api/member/auth/me': () => ({ body: ME }),
      'GET /api/member/exam-world': () => ({ body: { ...WORLD, training: { enrollment: 'NONE', books: [], price: 1100 } } }),
    });
    renderLearn();
    expect(await screen.findByText('Book 1 is open to everyone. Start reading now.')).toBeInTheDocument();
    expect(screen.getByTestId('learn-steps')).toHaveTextContent(/Each book is 1.100 FCFA./);
    expect(screen.queryByTestId('learn-progress')).toBeNull();
    expect(screen.getByRole('link', { name: 'Open the Academy' })).toHaveAttribute('href', '/member/school');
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
