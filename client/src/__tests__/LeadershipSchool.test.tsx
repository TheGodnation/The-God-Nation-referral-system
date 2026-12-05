import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { MemberSchoolPage } from '../pages/MemberSchoolPage';
import { MemberSchoolBookPage } from '../pages/MemberSchoolBookPage';
import { MemberAuthProvider } from '../lib/MemberAuthContext';
import i18n from '../i18n';

// The God Nation Leadership Academy: the books, level by level, as covers with their
// status, and each book's page with what it teaches chapter by chapter.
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
const exam = (id: string, over: Record<string, unknown> = {}) => ({ id, passMark: 70, bestPercentage: null, passed: false, tries: 0, canStart: true, block: null, ...over });
const BOOKS = [
  { id: 'b1', trainingOrder: 1, titleEn: 'Called to serve', titleFr: 'Appelé à servir', descriptionEn: null, descriptionFr: null, coverUrl: '/api/member/library/books/b1/cover?v=abc', pageCount: 84, chapterCount: 2, unlocked: true, canRead: true, payment: 'PAID', lockedBecause: null, exam: exam('e1', { bestPercentage: 90, passed: true }) },
  { id: 'b2', trainingOrder: 2, titleEn: 'Faithful in little', titleFr: null, descriptionEn: 'How small faithfulness grows.', descriptionFr: null, coverUrl: null, pageCount: null, chapterCount: 0, unlocked: true, canRead: true, payment: null, lockedBecause: null, exam: exam('e2') },
  { id: 'b3', trainingOrder: 3, titleEn: 'Leading with vision', titleFr: null, descriptionEn: null, descriptionFr: null, coverUrl: null, pageCount: null, chapterCount: 3, unlocked: false, canRead: false, payment: null, lockedBecause: 'PREVIOUS_EXAM', exam: null },
];
const SUMMARY = {
  enrollment: 'ACTIVE',
  price: 1100,
  owed: { books: 1, amount: 1100 },
  graceBooks: 0,
  maxGraceBooks: 5,
  graceRequest: null,
  paymentInstructionsEn: 'Pay to MTN 6 70 00 00 00.',
  paymentInstructionsFr: null,
  automaticPayments: false,
  books: BOOKS.map((b) => ({ ...b, levelId: b.trainingOrder <= 2 ? 'l1' : 'l2' })),
  levels: [
    { id: 'l1', position: 1, titleEn: 'Level 1: Foundations', titleFr: 'Niveau 1 : Fondements', summaryEn: 'Where it starts.', summaryFr: null },
    { id: 'l2', position: 2, titleEn: 'Level 2: Kingdom Keys', titleFr: null, summaryEn: null, summaryFr: null },
  ],
  intro: { en: '# About this diploma\n\nA journey of {{books}} books in {{levels}} levels.\n@web Each book costs {{price}} FCFA.\n\n[[books]]\n\n# Graduation\n\nPass every exam.', fr: '# À propos\n\nUn parcours de {{books}} livres.\n\n[[books]]' },
};

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <MemberAuthProvider>
        <Routes>
          <Route path="/member/school" element={<MemberSchoolPage />} />
          <Route path="/member/school/:bookId" element={<MemberSchoolBookPage />} />
        </Routes>
      </MemberAuthProvider>
    </MemoryRouter>,
  );
}

describe('Leadership Academy page', () => {
  it('shows the books level by level as covers with their status, progress and where to continue', async () => {
    mockFetch({ 'GET /api/member/auth/me': () => ({ body: ME }), 'GET /api/member/school': () => ({ body: SUMMARY }) });
    renderAt('/member/school');
    expect(await screen.findByRole('heading', { name: 'The God Nation Leadership Academy' })).toBeInTheDocument();
    expect(screen.getByText('1 of 3 books passed')).toBeInTheDocument();

    // Two level headings, each with its own books; no empty "coming soon" slots.
    expect(screen.getByRole('heading', { name: 'Level 1: Foundations' })).toBeInTheDocument();
    expect(screen.getByText('Where it starts.')).toBeInTheDocument();
    const levels = screen.getAllByTestId('academy-level');
    expect(levels).toHaveLength(2);
    expect(within(levels[0]).getAllByRole('listitem')).toHaveLength(2);
    expect(within(levels[1]).getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryByText('Coming soon')).toBeNull();

    expect(screen.getByRole('img', { name: 'Cover of Book 1: Called to serve' })).toHaveAttribute('src', '/api/member/library/books/b1/cover?v=abc');
    // No cover picture yet: a drawn cover with the title.
    expect(screen.getByRole('img', { name: 'Cover of Book 2: Faithful in little' }).tagName).toBe('DIV');
    expect(screen.getByRole('link', { name: 'Book 1: Called to serve — ✓ Passed' })).toHaveAttribute('href', '/member/school/b1');
    expect(screen.getByRole('link', { name: 'Book 2: Faithful in little — Open' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Book 3: Leading with vision — 🔒 Locked' })).toBeInTheDocument();

    // Book 1 is passed and paid, so Book 2 is where to carry on.
    expect(screen.getByRole('link', { name: /Continue Book 2: Faithful in little/ })).toHaveAttribute('href', '/member/school/b2');
    // Someone already studying finds the introduction open (not folded away), with the numbers filled in.
    const intro = screen.getByTestId('academy-intro');
    expect(intro.tagName).toBe('SECTION');
    expect(intro.querySelector('details')).toBeNull();
    expect(within(intro).getByRole('heading', { name: 'About the diploma' })).toBeInTheDocument();
    expect(within(intro).getByText(/A journey of 3 books in 2 levels\./)).toBeInTheDocument();
    expect(within(intro).getByText(/Each book costs 1\s100 FCFA\./)).toBeInTheDocument();
  });

  it('tells students there are 16 books even while fewer are on the site', async () => {
    mockFetch({ 'GET /api/member/auth/me': () => ({ body: ME }), 'GET /api/member/school': () => ({ body: { ...SUMMARY, totalBooks: 16 } }) });
    renderAt('/member/school');
    expect(await screen.findByText('1 of 16 books passed')).toBeInTheDocument();
    expect(screen.getByTestId('academy-more-coming')).toHaveTextContent('The programme has 16 books. 13 more will be added to the site soon, in order.');
    // The introduction's numbers follow the programme, not the books on the site.
    const intro = screen.getByTestId('academy-intro');
    expect(within(intro).getByText(/A journey of 16 books in 2 levels\./)).toBeInTheDocument();
  });

  it('says nothing about books to come when every book of the programme is on the site', async () => {
    mockFetch({ 'GET /api/member/auth/me': () => ({ body: ME }), 'GET /api/member/school': () => ({ body: { ...SUMMARY, totalBooks: 3 } }) });
    renderAt('/member/school');
    await screen.findByText('1 of 3 books passed');
    expect(screen.queryByTestId('academy-more-coming')).toBeNull();
  });

  it('for someone studying: the diploma is open as tidy parts, and "Ask for my certificate" comes again at its end', async () => {
    mockFetch({
      'GET /api/member/auth/me': () => ({ body: ME }),
      'GET /api/member/school': () => ({ body: SUMMARY }),
      'GET /api/member/certificate': () => ({ body: { eligible: false, passed: 1, total: 16, defaultName: 'Me', defaultLanguage: 'en', request: null } }),
    });
    renderAt('/member/school');
    const intro = await screen.findByTestId('academy-intro');
    // Each part of the text under its own heading, nothing hidden behind a tap.
    const parts = within(intro).getAllByTestId('diploma-section');
    expect(parts).toHaveLength(2);
    expect(within(parts[0]).getByText('About this diploma')).toBeInTheDocument();
    expect(within(parts[1]).getByText('Graduation')).toBeInTheDocument();
    expect(within(parts[1]).getByText('Pass every exam.')).toBeInTheDocument();
    // The certificate card is there after the books, and again after the introduction.
    const asks = await screen.findAllByTestId('certificate-ask');
    expect(asks).toHaveLength(2);
    expect(intro.compareDocumentPosition(asks[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(intro.compareDocumentPosition(asks[0]) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  });

  it('lets someone who has not begun prepare their certificate request, below the way to begin', async () => {
    mockFetch({
      'GET /api/member/auth/me': () => ({ body: ME }),
      'GET /api/member/school': () => ({ body: { ...SUMMARY, enrollment: 'NONE', totalBooks: 16, books: SUMMARY.books.map((b) => ({ ...b, unlocked: false, lockedBecause: 'NOT_STARTED' })) } }),
      'GET /api/member/certificate': () => ({ body: { eligible: false, passed: 0, total: 16, defaultName: 'Me', defaultLanguage: 'en', request: null } }),
    });
    renderAt('/member/school');
    const ask = await screen.findByTestId('certificate-ask');
    const begin = screen.getByRole('button', { name: 'Begin your training' });
    expect(begin.compareDocumentPosition(ask) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId('certificate-intro')).toHaveTextContent('pass all 16 books (0 passed so far)');
  });

  it('shows someone who has not begun the whole introduction, the books, then the way to begin', async () => {
    mockFetch({
      'GET /api/member/auth/me': () => ({ body: ME }),
      'GET /api/member/school': () => ({ body: { ...SUMMARY, enrollment: 'NONE', books: SUMMARY.books.map((b) => ({ ...b, unlocked: false, lockedBecause: 'NOT_STARTED' })) } }),
    });
    renderAt('/member/school');
    const before = await screen.findByTestId('academy-intro-before');
    expect(within(before).getByText('About this diploma')).toBeInTheDocument();
    const after = screen.getByTestId('academy-intro-after');
    const levels = screen.getByTestId('academy-levels');
    const begin = screen.getByRole('button', { name: 'Begin your training' });
    // Order on the page: introduction, books, the rest of the introduction, then the Begin button.
    expect(before.compareDocumentPosition(levels) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(levels.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(after.compareDocumentPosition(begin) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows no prices in the Play Store version', async () => {
    mockFetch({
      'GET /api/member/auth/me': () => ({ body: ME }),
      'GET /api/member/school': () => ({ body: { ...SUMMARY, enrollment: 'NONE', books: SUMMARY.books.map((b) => ({ ...b, unlocked: false, lockedBecause: 'NOT_STARTED' })) } }),
    });
    sessionStorage.setItem('godnation:store-app', '1');
    renderAt('/member/school');
    const before = await screen.findByTestId('academy-intro-before');
    expect(before.textContent).not.toMatch(/FCFA/);
    sessionStorage.removeItem('godnation:store-app');
  });

  it('lets someone who has not started begin: a private chat opens with the conditions, the price explained first', async () => {
    mockFetch({
      'GET /api/member/auth/me': () => ({ body: ME }),
      'GET /api/member/school': () => ({ body: { ...SUMMARY, enrollment: 'NONE', books: BOOKS.map((b) => ({ ...b, unlocked: false, lockedBecause: 'NOT_STARTED' })) } }),
      'POST /api/member/training/begin': () => ({ body: { enrollment: 'REQUESTED', conversationId: 'chat-5', agreed: false } }),
    });
    renderAt('/member/school');
    expect(await screen.findByText(/You read first, then you pay: each book costs 1\s100 FCFA, paid when you finish it, before the next book opens/)).toBeInTheDocument();
    expect(screen.queryByText(/opens straight away/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Begin your training' }));
    await waitFor(() => expect(calls.some((c) => c.url === '/api/member/training/begin')).toBe(true));
    // It never starts the training on trust any more.
    expect(calls.some((c) => c.url === '/api/member/training/request')).toBe(false);
  });
});

describe("A book's page", () => {
  const CHAPTERS = [
    { id: 'c1', order: 1, titleEn: 'A leader first serves', titleFr: null, summaryEn: 'Jesus washed the feet of His disciples.', summaryFr: null },
    { id: 'c2', order: 2, titleEn: 'Faithful in little things', titleFr: null, summaryEn: null, summaryFr: null },
  ];

  const DESCRIPTION = '_After reading this book, you become a person who stands in the Kingdom with the right to rule._\n\nDominion belongs to citizens, and this book shows you how to become one.';

  it('shows the cover, pages, Read, the exam and the short description of what the student becomes', async () => {
    mockFetch({
      'GET /api/member/auth/me': () => ({ body: ME }),
      'GET /api/member/school/books/b1': () => ({ body: { ...SUMMARY, book: { ...BOOKS[0], descriptionEn: DESCRIPTION }, chapters: CHAPTERS } }),
    });
    renderAt('/member/school/b1');
    expect(await screen.findByRole('heading', { name: 'Called to serve' })).toBeInTheDocument();
    // Pages only: chapter counts and chapter summaries are no longer shown.
    // Both numbers: about how many normal book pages, and the pages made for mobile reading (4 of them make 1 normal page).
    expect(screen.getByTestId('book-pages')).toHaveTextContent('About 21 normal book pages');
    expect(screen.getByTestId('book-pages')).toHaveTextContent('84 pages, formatted for mobile reading');
    expect(screen.getByText('✓ Passed with 90%')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Read the book/ })).toHaveAttribute('href', '/member/read/b1');
    expect(screen.getByRole('link', { name: 'See results' })).toHaveAttribute('href', '/member/assessments/e1');
    // The promise is lifted out as a highlighted line under a coloured heading; the explanation follows.
    expect(screen.getByRole('heading', { name: 'About this book' })).toBeInTheDocument();
    expect(screen.getByTestId('book-promise')).toHaveTextContent('After reading this book, you become a person who stands in the Kingdom with the right to rule.');
    expect(screen.getByText('Dominion belongs to citizens, and this book shows you how to become one.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'What this book teaches' })).toBeNull();
    expect(screen.queryByText('A leader first serves')).toBeNull();
    expect(screen.queryByText('The summary of this chapter will be added soon.')).toBeNull();
    // Paid already: nothing to pay.
    expect(screen.queryByRole('button', { name: /Pay 1\s100 FCFA/ })).not.toBeInTheDocument();
  });

  it('shows no chapters or closing words, even if some were saved earlier', async () => {
    mockFetch({
      'GET /api/member/auth/me': () => ({ body: ME }),
      'GET /api/member/school/books/b1': () => ({
        body: {
          ...SUMMARY,
          book: { ...BOOKS[0], descriptionEn: DESCRIPTION, chaptersHeadingEn: 'Chapter by Chapter', closingEn: '## Why Read It Now?\n\nBecause every day you wait.' },
          chapters: [{ id: 'c1', order: 1, labelEn: 'Chapter One', labelFr: null, titleEn: 'Born to Rule', titleFr: null, summaryEn: 'Before the stress there was a design.', summaryFr: null }],
        },
      }),
    });
    renderAt('/member/school/b1');
    expect(await screen.findByText('Dominion belongs to citizens, and this book shows you how to become one.')).toBeInTheDocument();
    expect(screen.queryByText('Chapter by Chapter')).toBeNull();
    expect(screen.queryByText('Born to Rule')).toBeNull();
    expect(screen.queryByText('Why Read It Now?')).toBeNull();
  });

  it('shows the French description to a French reader', async () => {
    await i18n.changeLanguage('fr');
    mockFetch({
      'GET /api/member/auth/me': () => ({ body: ME }),
      'GET /api/member/school/books/b1': () => ({ body: { ...SUMMARY, book: { ...BOOKS[0], descriptionEn: DESCRIPTION, descriptionFr: '_Après avoir lu ce livre, vous devenez une personne qui se tient dans le Royaume._\n\nLa domination appartient aux citoyens.' }, chapters: [] } }),
    });
    renderAt('/member/school/b1');
    expect(await screen.findByText('La domination appartient aux citoyens.')).toBeInTheDocument();
    expect(screen.queryByText(/Dominion belongs to citizens/)).toBeNull();
    await i18n.changeLanguage('en');
  });

  describe('tapping the cover opens it big, like a profile photo', () => {
    const open = async (book: Record<string, unknown>) => {
      mockFetch({
        'GET /api/member/auth/me': () => ({ body: ME }),
        'GET /api/member/school/books/b1': () => ({ body: { ...SUMMARY, book, chapters: CHAPTERS } }),
      });
      renderAt('/member/school/b1');
      await screen.findByRole('heading', { name: 'Called to serve' });
    };

    it('shows the cover large with a way back, and a zoom', async () => {
      await open(BOOKS[0]);
      expect(screen.queryByTestId('cover-viewer')).toBeNull();
      expect(screen.getByText(/Tap the cover to see it bigger/)).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('open-cover'));
      const viewer = screen.getByTestId('cover-viewer');
      const big = within(viewer).getByRole('img', { name: 'Cover of Book 1: Called to serve' });
      expect(big).toHaveAttribute('src', '/api/member/library/books/b1/cover?v=abc');
      expect(big).toHaveAttribute('data-zoomed', 'false');
      // Come closer, and back out again.
      fireEvent.click(within(viewer).getByRole('button', { name: /Zoom in/ }));
      expect(big).toHaveAttribute('data-zoomed', 'true');
      fireEvent.click(big);
      expect(big).toHaveAttribute('data-zoomed', 'false');
    });

    it('goes back to the book with "Back to the book", the ✕, or the Escape key', async () => {
      await open(BOOKS[0]);
      for (const close of [
        () => fireEvent.click(screen.getByRole('button', { name: /Back to the book/ })),
        () => fireEvent.click(screen.getByRole('button', { name: 'Close' })),
        () => fireEvent.keyDown(window, { key: 'Escape' }),
      ]) {
        fireEvent.click(screen.getByTestId('open-cover'));
        expect(screen.getByTestId('cover-viewer')).toBeInTheDocument();
        close();
        expect(screen.queryByTestId('cover-viewer')).toBeNull();
        // The book page is still there, where it was.
        expect(screen.getByRole('heading', { name: 'Called to serve' })).toBeInTheDocument();
      }
    });

    it('offers to read the book from there, picking up at the last page', async () => {
      await open({ ...BOOKS[0], lastPage: 71 });
      fireEvent.click(screen.getByTestId('open-cover'));
      expect(within(screen.getByTestId('cover-viewer')).getByRole('link', { name: /Continue reading · page 71/ })).toHaveAttribute('href', '/member/read/b1');
    });

    it('does not offer reading for a book that cannot be read yet', async () => {
      await open({ ...BOOKS[0], canRead: false, unlocked: false });
      fireEvent.click(screen.getByTestId('open-cover'));
      expect(within(screen.getByTestId('cover-viewer')).queryByRole('link')).toBeNull();
    });

    it('a book with no cover picture has nothing to enlarge', async () => {
      mockFetch({
        'GET /api/member/auth/me': () => ({ body: ME }),
        'GET /api/member/school/books/b2': () => ({ body: { ...SUMMARY, book: BOOKS[1], chapters: [] } }),
      });
      renderAt('/member/school/b2');
      await screen.findByRole('heading', { name: 'Faithful in little' });
      expect(screen.queryByTestId('open-cover')).toBeNull();
    });

    it('is in French too, with the French cover', async () => {
      const { default: i18n } = await import('../i18n');
      await i18n.changeLanguage('fr');
      await open({ ...BOOKS[0], coverUrlFr: '/api/member/library/books/b1/cover?lang=fr' }).catch(() => {});
      await screen.findByText(/Touchez la couverture pour la voir en grand/);
      fireEvent.click(screen.getByTestId('open-cover'));
      const viewer = screen.getByTestId('cover-viewer');
      expect(within(viewer).getByRole('button', { name: /Retour au livre/ })).toBeInTheDocument();
      expect(within(viewer).getByRole('img')).toHaveAttribute('src', '/api/member/library/books/b1/cover?lang=fr');
      await i18n.changeLanguage('en');
    });
  });

  it('a closed book still shows what the student becomes after reading it, and why it is closed', async () => {
    mockFetch({
      'GET /api/member/auth/me': () => ({ body: ME }),
      'GET /api/member/school/books/b3': () => ({ body: { ...SUMMARY, book: { ...BOOKS[2], descriptionEn: DESCRIPTION }, chapters: CHAPTERS } }),
    });
    renderAt('/member/school/b3');
    expect(await screen.findByText('Opens when you pass the Book 2 exam')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Read the book/ })).not.toBeInTheDocument();
    expect(screen.getByText('Dominion belongs to citizens, and this book shows you how to become one.')).toBeInTheDocument();
  });

  it('an open book still to pay shows the exam with its one-try label and the pay button', async () => {
    mockFetch({
      'GET /api/member/auth/me': () => ({ body: ME }),
      'GET /api/member/school/books/b2': () => ({ body: { ...SUMMARY, book: { ...BOOKS[1], lastPage: 34 }, chapters: [] } }),
    });
    renderAt('/member/school/b2');
    expect(await screen.findByText('How small faithfulness grows.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '📖 Continue reading · page 34' })).toHaveAttribute('href', '/member/read/b2');
    expect(screen.getByText(/Downloaded in your phone the first time you open it/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Take the exam (one try)' })).toHaveAttribute('href', '/member/assessments/e2');
    expect(screen.getByRole('button', { name: /Pay 1\s100 FCFA/ })).toBeInTheDocument();
    // No placeholder lines for a book that has no page written: the Academy page carries the introduction.
    expect(screen.queryByText('The chapter summaries will be added soon.')).toBeNull();
  });

  it('says when the book is not in the Academy', async () => {
    mockFetch({ 'GET /api/member/auth/me': () => ({ body: ME }), 'GET /api/member/school/books/zz': () => ({ status: 404, body: { error: 'Book not found.' } }) });
    renderAt('/member/school/zz');
    expect(await screen.findByText('This book is not in the Academy.')).toBeInTheDocument();
  });
});
