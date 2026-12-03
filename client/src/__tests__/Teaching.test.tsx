import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { MemberTeachingPage, playedFraction } from '../pages/MemberTeachingPage';
import { MemberTeachingComposePage } from '../pages/MemberTeachingComposePage';
import { TeachingCard } from '../components/teaching/TeachingCard';
import { MemberAuthProvider } from '../lib/MemberAuthContext';

// Teachings: the card in the chat, the page (steps, quiz that opens only once
// the system approves, live results list) and the central admin's compose screen.
const calls: { url: string; method: string; body: any }[] = [];

function mockFetch(routes: Record<string, (body: any) => { status?: number; body: unknown }>) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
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
  vi.restoreAllMocks();
  calls.length = 0;
});

const ME = { member: { name: 'Mary', email: 'm@x.com', preferredLanguage: 'en', locationCountry: null, locationCity: null, locationArea: null, personId: 'p-mary', profileComplete: true } };
const CLOSES = new Date(Date.now() + 5 * 86400000).toISOString();

function detail(over: Record<string, unknown> = {}) {
  return {
    id: 't1',
    title: 'Walking in love',
    text: 'Love one another as I have loved you.',
    communityId: 'c1',
    communityName: 'HQ',
    messageId: 'm1',
    authorName: 'Coordinator',
    isAuthor: false,
    closesAt: CLOSES,
    mediaKind: null,
    attachments: [],
    minReadSeconds: 0,
    canManage: false,
    quiz: { assessmentId: 'a1', passMark: 70, questionCount: 5, state: 'LOCKED', percentage: null, passed: null },
    me: { textRead: false, mediaFraction: 0, mediaDone: false, completed: false },
    ...over,
  };
}

const RESULTS = {
  totals: { members: 40, opened: 14, finished: 12, taken: 9, passed: 8, averagePercentage: 76 },
  passMark: 70,
  closesAt: CLOSES,
  participants: [
    { personId: 'p-ann', name: 'Ann Fon', photoUrl: null, finishedAt: '2026-10-24T10:00:00Z', percentage: 100, passed: true, takenAt: '2026-10-24T10:05:00Z' },
    { personId: 'p-mary', name: 'Mary', photoUrl: null, finishedAt: '2026-10-24T10:10:00Z', percentage: 40, passed: false, takenAt: '2026-10-24T10:15:00Z' },
    { personId: 'p-ben', name: 'Ben Ngu', photoUrl: null, finishedAt: '2026-10-24T10:20:00Z', percentage: null, passed: null, takenAt: null },
  ],
};

function renderPage(d: ReturnType<typeof detail>, extra: Record<string, (b: any) => { status?: number; body: unknown }> = {}, results: object = RESULTS) {
  mockFetch({
    'GET /api/settings/public': () => ({ status: 404, body: {} }),
    'GET /api/member/auth/me': () => ({ body: ME }),
    'GET /api/teachings/t1/results': () => ({ body: results }),
    'GET /api/teachings/t1': () => ({ body: d }),
    'POST /api/teachings/t1/progress': () => ({ body: { me: d.me, quiz: d.quiz } }),
    ...extra,
  });
  return render(
    <MemoryRouter initialEntries={['/member/teachings/t1']}>
      <MemberAuthProvider>
        <Routes>
          <Route path="/member/teachings/:id" element={<MemberTeachingPage />} />
        </Routes>
      </MemberAuthProvider>
    </MemoryRouter>,
  );
}

describe('The teaching card in the chat', () => {
  it('says where the viewer is and opens the teaching', () => {
    const base = { id: 't1', title: 'Walking in love', mediaKind: 'AUDIO' as const, hasText: true, closesAt: CLOSES, myPercentage: null };
    const { rerender } = render(
      <MemoryRouter>
        <TeachingCard teaching={{ ...base, myState: 'NEW' }} />
      </MemoryRouter>,
    );
    expect(screen.getByText('Walking in love')).toBeInTheDocument();
    expect(screen.getByText('Not opened yet')).toBeInTheDocument();
    expect(screen.getByTestId('teaching-card')).toHaveAttribute('href', '/member/teachings/t1');
    rerender(
      <MemoryRouter>
        <TeachingCard teaching={{ ...base, myState: 'PASSED', myPercentage: 80 }} />
      </MemoryRouter>,
    );
    expect(screen.getByText('Passed — 80%')).toBeInTheDocument();
    rerender(
      <MemoryRouter>
        <TeachingCard teaching={{ ...base, myState: 'FINISHED' }} />
      </MemoryRouter>,
    );
    expect(screen.getByText('You finished — the quiz is open')).toBeInTheDocument();
    expect(screen.queryByTestId('teaching-card-totals')).not.toBeInTheDocument();
    rerender(
      <MemoryRouter>
        <TeachingCard teaching={{ ...base, myState: 'NEW', totals: { members: 40, finished: 12, taken: 9, passed: 8, top: [{ name: 'Ann Fon', percentage: 100, passed: true }, { name: 'Mary', percentage: 40, passed: false }] } }} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('teaching-card-totals')).toHaveTextContent('12 of 40 finished · 8 of 9 passed the quiz');
    expect(screen.getByTestId('teaching-card-top')).toHaveTextContent('1. Ann Fon100%');
    expect(screen.getByTestId('teaching-card-top')).toHaveTextContent('2. Mary40%');
    expect(screen.getByTestId('teaching-card-top')).toHaveTextContent('…and 7 more — open to see everyone');
  });
});

describe('The teaching page', () => {
  it('shows the steps and a locked quiz, and the live list with scores for everyone', async () => {
    renderPage(detail());
    expect(await screen.findByText('Walking in love')).toBeInTheDocument();
    expect(screen.getByText('Read the teaching slowly, to the end')).toBeInTheDocument();
    expect(within(screen.getByTestId('teaching-quiz')).getByText(/The quiz opens when you reach the end/)).toBeInTheDocument();
    expect(screen.queryByTestId('teaching-start-quiz')).not.toBeInTheDocument();

    expect(await screen.findByTestId('teaching-totals')).toHaveTextContent('12 of 40 members finished');
    expect(screen.getByTestId('teaching-totals')).toHaveTextContent('9 took the quiz, 8 passed');
    expect(screen.getByTestId('teaching-totals')).toHaveTextContent('average 76%');
    const rows = within(screen.getByTestId('teaching-participants')).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('Ann Fon');
    expect(rows[0]).toHaveTextContent('100%');
    expect(rows[1]).toHaveTextContent('(you)');
    expect(rows[1]).toHaveTextContent('40%');
    expect(rows[2]).toHaveTextContent('quiz not taken yet');
    // Opening the page was reported.
    expect(calls.some((c) => c.method === 'POST' && c.url === '/api/teachings/t1/progress' && JSON.stringify(c.body) === '{}')).toBe(true);
  });

  it('Dominion Clinic: shows the part of the book being taught and opens it, or says the book has not been sent yet', async () => {
    const { unmount } = renderPage(detail({ portion: { bookId: 'b1', page: 12, label: 'Chapter 3: Authority', canOpen: true } }));
    const box = await screen.findByTestId('teaching-portion');
    expect(box).toHaveTextContent('Taught from this part of the book: Chapter 3: Authority (page 12)');
    expect(within(box).getByRole('link', { name: "Open today's portion" })).toHaveAttribute('href', '/member/read/b1?page=12');
    unmount();
    renderPage(detail({ portion: { bookId: 'b1', page: 12, label: null, canOpen: false } }));
    const closed = await screen.findByTestId('teaching-portion');
    expect(within(closed).queryByRole('link')).not.toBeInTheDocument();
    expect(closed).toHaveTextContent("This month's book has not been sent to you yet");
  });

  it('shows a French member the French translation of an English teaching, with a way back to the original', async () => {
    const { default: i18n } = await import('../i18n');
    await i18n.changeLanguage('fr');
    try {
      renderPage(detail({ detectedLanguage: 'en', titleTranslated: 'Marcher dans l’amour', textTranslated: 'Aimez-vous les uns les autres.' }));
      expect(await screen.findByText('Marcher dans l’amour')).toBeInTheDocument();
      expect(screen.getByTestId('teaching-text')).toHaveTextContent('Aimez-vous les uns les autres.');
      fireEvent.click(screen.getByRole('button', { name: /original/i }));
      expect(screen.getByText('Walking in love')).toBeInTheDocument();
      expect(screen.getByTestId('teaching-text')).toHaveTextContent('Love one another as I have loved you.');
    } finally {
      await i18n.changeLanguage('en');
    }
  });

  it('shows an English member the original English, with no translation note', async () => {
    renderPage(detail({ detectedLanguage: 'en', titleTranslated: 'Marcher dans l’amour', textTranslated: 'Aimez-vous les uns les autres.' }));
    expect(await screen.findByText('Walking in love')).toBeInTheDocument();
    expect(screen.queryByText('Marcher dans l’amour')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /original/i })).not.toBeInTheDocument();
  });

  it('reports the text as read once the end was reached, then the quiz opens', async () => {
    const done = { textRead: true, mediaFraction: 0, mediaDone: false, completed: true };
    const open = { assessmentId: 'a1', passMark: 70, questionCount: 5, state: 'AVAILABLE', percentage: null, passed: null };
    renderPage(detail(), {
      'POST /api/teachings/t1/progress': (b) => ({ body: b?.textRead ? { me: done, quiz: open } : { me: detail().me, quiz: detail().quiz } }),
    });
    const start = await screen.findByTestId('teaching-start-quiz', undefined, { timeout: 5000 });
    expect(start).toHaveAttribute('href', '/member/assessments/a1');
    expect(calls.some((c) => c.method === 'POST' && c.body?.textRead === true)).toBe(true);
    expect(screen.getByText('✓ You have finished the teaching. The quiz is now open — tap “Start the quiz” below.')).toBeInTheDocument();
  });

  it('if the connection drops, says so and opens the quiz as soon as saving works again (tap to retry)', async () => {
    const done = { textRead: true, mediaFraction: 0, mediaDone: false, completed: true };
    const open = { assessmentId: 'a1', passMark: 70, questionCount: 5, state: 'AVAILABLE', percentage: null, passed: null };
    let down = true;
    renderPage(detail(), {
      'POST /api/teachings/t1/progress': (b) => {
        if (b?.textRead) return down ? { status: 503, body: { error: 'down' } } : { body: { me: done, quiz: open } };
        return { body: { me: detail().me, quiz: detail().quiz } };
      },
    });
    // The first try fails: the member is told, and offered a way to try again.
    expect(await screen.findByText(/The connection is weak/, undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.queryByTestId('teaching-start-quiz')).not.toBeInTheDocument();
    down = false;
    fireEvent.click(screen.getByTestId('teaching-try-again'));
    expect(await screen.findByTestId('teaching-start-quiz')).toHaveAttribute('href', '/member/assessments/a1');
  });

  it('shows your score when you have taken the quiz', async () => {
    renderPage(
      detail({ quiz: { assessmentId: 'a1', passMark: 70, questionCount: 5, state: 'DONE', percentage: 80, passed: true }, me: { textRead: true, mediaFraction: 0, mediaDone: false, completed: true } }),
    );
    expect(await screen.findByText('You passed — 80%')).toBeInTheDocument();
  });

  it('shows every member who is still pending, and tells you if you are one of them', async () => {
    renderPage(detail(), {}, { ...RESULTS, notFinished: [{ personId: 'p-x', name: 'Xavier', photoUrl: null }, { personId: 'p-mary', name: 'Mary', photoUrl: null }] });
    const pending = await screen.findByTestId('teaching-pending');
    expect(pending).toHaveTextContent('Not finished yet: 2');
    expect(pending).toHaveTextContent('These brethren have not finished yet.');
    expect(pending).not.toHaveTextContent('encourage one another');
    expect(pending).toHaveTextContent('Xavier');
    expect(pending).toHaveTextContent('Mary (you)');
    expect(pending).toHaveTextContent('You are still pending');
    // Only the central admin has the reminder button.
    expect(screen.queryByRole('button', { name: /Remind them/ })).not.toBeInTheDocument();
  });

  it('says so when everyone has finished', async () => {
    renderPage(detail(), {}, { ...RESULTS, notFinished: [] });
    expect(await screen.findByText('Everyone has finished. Well done!')).toBeInTheDocument();
  });

  it('gives the central admin the same list and a reminder button', async () => {
    renderPage(detail({ canManage: true }), {
      'POST /api/teachings/t1/remind': () => ({ body: { sent: 2 } }),
    }, { ...RESULTS, notFinished: [{ personId: 'p-x', name: 'Xavier' }, { personId: 'p-y', name: 'Yvonne' }] });
    expect(await screen.findByText('Xavier')).toBeInTheDocument();
    expect(screen.queryByText(/You are still pending/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Remind them/ }));
    expect(await screen.findByText('Reminder sent to 2 people.')).toBeInTheDocument();
  });

  it('says so when the teaching is not available', async () => {
    mockFetch({
      'GET /api/settings/public': () => ({ status: 404, body: {} }),
      'GET /api/member/auth/me': () => ({ body: ME }),
      'GET /api/teachings/t1': () => ({ status: 404, body: { error: 'nope' } }),
    });
    render(
      <MemoryRouter initialEntries={['/member/teachings/t1']}>
        <MemberAuthProvider>
          <Routes>
            <Route path="/member/teachings/:id" element={<MemberTeachingPage />} />
          </Routes>
        </MemberAuthProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText('This teaching is not available.')).toBeInTheDocument();
  });
});

describe('Counting what was really played', () => {
  const ranges = (list: [number, number][]) => ({ length: list.length, start: (i: number) => list[i][0], end: (i: number) => list[i][1] }) as unknown as TimeRanges;
  it('adds up the played parts, so skipping ahead does not count', () => {
    expect(playedFraction({ played: ranges([[0, 30]]), duration: 100 })).toBeCloseTo(0.3);
    expect(playedFraction({ played: ranges([[0, 30], [80, 100]]), duration: 100 })).toBeCloseTo(0.5);
    expect(playedFraction({ played: ranges([[90, 100]]), duration: 100 })).toBeCloseTo(0.1);
    expect(playedFraction({ played: ranges([]), duration: 100 })).toBe(0);
    expect(playedFraction({ played: ranges([[0, 5]]), duration: NaN })).toBe(0);
  });
});

describe('Posting a teaching', () => {
  function renderCompose(extra: Record<string, (b: any) => { status?: number; body: unknown }> = {}) {
    mockFetch({
      'GET /api/settings/public': () => ({ status: 404, body: {} }),
      'GET /api/member/auth/me': () => ({ body: ME }),
      ...extra,
    });
    return render(
      <MemoryRouter initialEntries={['/member/chats/group/c1/teaching/new']}>
        <MemberAuthProvider>
          <Routes>
            <Route path="/member/chats/group/:communityId/teaching/new" element={<MemberTeachingComposePage />} />
            <Route path="/member/teachings/:id" element={<p>Teaching page</p>} />
          </Routes>
        </MemberAuthProvider>
      </MemoryRouter>,
    );
  }

  it('drafts questions with AI, lets the admin check them, then posts', async () => {
    renderCompose({
      'POST /api/teachings/draft-questions': () => ({
        body: {
          questions: [
            { textEn: 'Who is the teaching about?', textFr: 'De qui parle-t-il ?', options: [{ textEn: 'Moses', textFr: 'Moïse' }, { textEn: 'Jesus', textFr: 'Jésus' }, { textEn: 'Paul', textFr: 'Paul' }], correctIndex: 1 },
          ],
        },
      }),
      'POST /api/teachings': () => ({ status: 201, body: { id: 't9' } }),
    });
    const post = screen.getByRole('button', { name: 'Post the teaching' });
    expect(post).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Walking in love' } });
    fireEvent.change(screen.getByLabelText(/Written teaching/), { target: { value: 'Love one another.' } });
    fireEvent.click(screen.getByRole('button', { name: /Draft questions with AI/ }));

    expect(await screen.findByDisplayValue('Who is the teaching about?')).toBeInTheDocument();
    // The AI's choice of the right answer is pre-selected and can be changed.
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(3);
    expect(radios[1]).toBeChecked();
    fireEvent.click(radios[0]);
    expect(radios[0]).toBeChecked();

    const drafted = calls.find((c) => c.url === '/api/teachings/draft-questions');
    expect(drafted?.body).toMatchObject({ communityId: 'c1', text: 'Love one another.', count: 8 });

    await waitFor(() => expect(screen.getByRole('button', { name: 'Post the teaching' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Post the teaching' }));
    expect(await screen.findByText('Teaching page')).toBeInTheDocument();
    const posted = calls.find((c) => c.method === 'POST' && c.url === '/api/teachings');
    expect(posted?.body).toMatchObject({ communityId: 'c1', title: 'Walking in love', text: 'Love one another.', passMark: 70, openDays: 7 });
    expect(posted?.body.questions[0].options.map((o: any) => o.isCorrect)).toEqual([true, false, false]);
  });

  it('shows the assistant’s reason when drafting is not possible, and keeps manual questions', async () => {
    renderCompose({ 'POST /api/teachings/draft-questions': () => ({ status: 503, body: { error: 'The question assistant is not set up. Please write the questions yourself.', code: 'AI_OFF' } }) });
    fireEvent.change(screen.getByLabelText(/Written teaching/), { target: { value: 'Some text' } });
    fireEvent.click(screen.getByRole('button', { name: /Draft questions with AI/ }));
    expect(await screen.findByText(/not set up/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Add a question/ }));
    expect(screen.getAllByRole('radio')).toHaveLength(3);
  });
});

describe('An unfinished teaching is kept', () => {
  function open() {
    mockFetch({
      'GET /api/settings/public': () => ({ status: 404, body: {} }),
      'GET /api/member/auth/me': () => ({ body: ME }),
      'POST /api/teachings': () => ({ status: 201, body: { id: 't9' } }),
    });
    return render(
      <MemoryRouter initialEntries={['/member/chats/group/c1/teaching/new']}>
        <MemberAuthProvider>
          <Routes>
            <Route path="/member/chats/group/:communityId/teaching/new" element={<MemberTeachingComposePage />} />
            <Route path="/member/teachings/:id" element={<p>Teaching page</p>} />
          </Routes>
        </MemberAuthProvider>
      </MemoryRouter>,
    );
  }

  it('is still there after leaving the screen and coming back, until "Start again" is pressed', async () => {
    localStorage.clear();
    const first = open();
    // Wait for the profile (the draft belongs to the signed-in person).
    await waitFor(() => expect(calls.some((c) => c.url === '/api/member/auth/me')).toBe(true));
    await new Promise((r) => setTimeout(r, 30));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Grace upon grace' } });
    fireEvent.change(screen.getByLabelText(/Written teaching/), { target: { value: '## Grace\n\n| A | B |\n| --- | --- |\n| 1 | 2 |' } });
    fireEvent.click(screen.getByRole('button', { name: /Add a question/ }));
    fireEvent.change(screen.getByPlaceholderText('Question (English)'), { target: { value: 'What is grace?' } });
    // Leave at once (no waiting for the quiet moment that saves).
    first.unmount();

    open();
    expect(await screen.findByTestId('teaching-draft-note')).toHaveTextContent('kept on this phone');
    expect(screen.getByLabelText('Title')).toHaveValue('Grace upon grace');
    expect((screen.getByLabelText(/Written teaching/) as HTMLTextAreaElement).value).toContain('| A | B |');
    expect(screen.getByDisplayValue('What is grace?')).toBeInTheDocument();

    // "Start again" empties everything and the draft is gone.
    fireEvent.click(screen.getByRole('button', { name: 'Start again' }));
    expect(screen.getByLabelText('Title')).toHaveValue('');
    await new Promise((r) => setTimeout(r, 400));
    expect(Object.keys(localStorage).filter((k) => k.startsWith('draft:v1:'))).toEqual([]);
  });
});

describe('The one retake', () => {
  const failed = (over: Record<string, unknown> = {}) =>
    detail({ me: { textRead: true, mediaFraction: 0, mediaDone: false, completed: true }, quiz: { assessmentId: 'a1', passMark: 70, questionCount: 5, state: 'DONE', percentage: 40, passed: false, retake: 'AVAILABLE', ...over } });

  it('after failing, offers one retake with new questions, and warns it is the last chance before starting', async () => {
    renderPage(failed(), { 'POST /api/teachings/t1/retake': () => ({ status: 201, body: { assessmentId: 'a1', attemptId: 'x1' } }) });
    const panel = await screen.findByTestId('teaching-retake');
    expect(within(panel).getByText(/Read the teaching carefully again/)).toBeInTheDocument();
    // Tapping the button does not start it: a warning comes first.
    fireEvent.click(within(panel).getByRole('button', { name: 'Try again with new questions' }));
    expect(calls.some((c) => c.url === '/api/teachings/t1/retake')).toBe(false);
    const warning = await screen.findByTestId('teaching-retake-warning');
    expect(within(warning).getByText(/This is your LAST chance/)).toBeInTheDocument();
    expect(within(warning).getByText(/will not be able to retake this quiz again/)).toBeInTheDocument();
    // "Read the teaching again first" goes back without starting anything.
    window.scrollTo = vi.fn() as never;
    fireEvent.click(within(warning).getByRole('button', { name: /Read the teaching again first/ }));
    expect(screen.queryByTestId('teaching-retake-warning')).not.toBeInTheDocument();
    expect(calls.some((c) => c.url === '/api/teachings/t1/retake')).toBe(false);
    // Confirming starts it.
    fireEvent.click(screen.getByRole('button', { name: 'Try again with new questions' }));
    fireEvent.click(await screen.findByRole('button', { name: /I have read it/ }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url === '/api/teachings/t1/retake')).toBe(true));
  });

  it('says so when the retake could not be prepared', async () => {
    renderPage(failed(), { 'POST /api/teachings/t1/retake': () => ({ status: 502, body: { error: 'New questions could not be prepared just now.', code: 'AI_FAILED' } }) });
    fireEvent.click(await screen.findByRole('button', { name: 'Try again with new questions' }));
    fireEvent.click(await screen.findByRole('button', { name: /I have read it/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be prepared');
  });

  it('once used, or once passed, there is no retake button', async () => {
    renderPage(failed({ retake: 'USED' }));
    expect(await screen.findByText('You have used your retake.')).toBeInTheDocument();
    expect(screen.queryByTestId('teaching-retake')).not.toBeInTheDocument();
  });

  it('leaders and the central admin see, right under the quiz, how many are waiting and can remind them all', async () => {
    renderPage(
      detail({ canInvite: true }),
      { 'POST /api/teachings/t1/retake-invite': () => ({ body: { invited: 3 } }) },
      { ...RESULTS, retake: { waiting: 3 } },
    );
    const box = await screen.findByTestId('teaching-retake-invite');
    expect(within(box).getByText('3 member(s) failed and can still try again.')).toBeInTheDocument();
    fireEvent.click(within(box).getByRole('button', { name: /Remind everyone who failed to try again/ }));
    expect(await within(box).findByText('3 member(s) invited to try again.')).toBeInTheDocument();
  });

  it('ordinary members do not see the reminder box', async () => {
    renderPage(detail());
    await screen.findByTestId('teaching-quiz');
    expect(screen.queryByTestId('teaching-retake-invite')).not.toBeInTheDocument();
  });
});
