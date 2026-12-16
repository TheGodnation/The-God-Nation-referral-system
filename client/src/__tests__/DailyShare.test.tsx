import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { DailySharePage } from '../pages/DailySharePage';
import { ShareDay, dailyShareLink } from '../components/daily/ShareDay';
import { DailyRecordsPanel } from '../components/admin/DailyRecordsPanel';
import { takePostToReturnTo } from '../lib/sharedPreview';
import { visitDetails } from '../lib/trackVisit';
import { splitShareWords } from '../lib/dailyShareWords';

// Sharing a day of the Dominion Clinic: the member's own link and the agreed invitation, a button for each app, the public page a
// visitor opens (the teaching, then the invitation to join to answer and earn King's Tokens), and the central admin's own pictures.
const auth = vi.hoisted(() => ({ member: null as null | { personId: string }, loading: false }));
vi.mock('../lib/MemberAuthContext', () => ({ useMemberAuth: () => auth }));

const json = (body: unknown, status = 200) => Promise.resolve({ ok: status < 400, status, headers: { get: () => 'application/json' }, json: async () => body });
const DAY = { id: 'd1', bookTitle: 'Dominion Clinic, Month 1', dayNumber: 1, dateLine: 'Day 1 · 1 December', hookTitle: 'You Were Made to Rule', body: '## The first word\n\nGod made you to rule.', excerpt: 'God made you to rule.', images: { square: 'daily-images/day-1-square.jpg', wide: 'daily-images/day-1-wide.jpg' }, questions: [1, 2, 3, 4, 5].map((n) => ({ text: `Question number ${n}?`, options: { A: `First ${n}`, B: `Second ${n}`, C: `Third ${n}` } })) };

beforeEach(() => {
  localStorage.clear();
  auth.member = null;
});
afterEach(() => vi.unstubAllGlobals());

describe('ShareDay', () => {
  it('puts the opening of the teaching first, then the invitation with the link, and last who The God Nation is', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => (String(url).endsWith('/api/member/referrals/links') ? json({ referralCode: 'GRACE7', links: {} }) : json({}, 404))));
    render(<ShareDay readingId="d1" dayNumber={13} hookTitle="You Were Made to Rule" images={DAY.images} excerpt="In a village, there lived a family of farmers…" />);
    const link = `${window.location.origin}/daily/d1?ref=GRACE7`;
    await waitFor(() => expect(screen.getByTestId('daily-share-text')).toHaveTextContent(link));
    const text = screen.getByTestId('daily-share-text').textContent ?? '';
    // The heading, then the title in capitals between two lines, then the opening of the teaching as the start of the text.
    expect(text.startsWith('📖 THE GOD NATION\nDOMINION CLINIC\nDAY 13\n━━━━━━━━━━━━━━\nYOU WERE MADE TO RULE\n━━━━━━━━━━━━━━\n\nIn a village')).toBe(true);
    const title = text.indexOf('YOU WERE MADE TO RULE');
    const opening = text.indexOf('In a village, there lived a family of farmers…');
    const about = text.indexOf('The God Nation brings born-again Christians across Cameroon together as one family');
    const invite = text.indexOf('👉 Continue reading:');
    expect(title).toBeGreaterThanOrEqual(0);
    expect(opening).toBeGreaterThan(title);
    expect(invite).toBeGreaterThan(opening);
    // "Read more" with the link right under it, nothing else between them.
    expect(text).toContain(`👉 Continue reading:\n${link}\n`);
    expect(text.indexOf(link)).toBeGreaterThan(invite);
    // Who The God Nation is closes the message (moved to the end on 4 December 2026).
    expect(about).toBeGreaterThan(text.indexOf(link));
    expect(text.trim().endsWith('modern media.')).toBe(true);
  });

  it('builds the member\'s own link (ref) and the agreed invitation, with a button for each app', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => (String(url).endsWith('/api/member/referrals/links') ? json({ referralCode: 'GRACE7', links: {} }) : json({}, 404))));
    render(<ShareDay readingId="d1" hookTitle="You Were Made to Rule" images={DAY.images} />);
    const link = `${window.location.origin}/daily/d1?ref=GRACE7`;
    await waitFor(() => expect(screen.getByTestId('daily-share-text')).toHaveTextContent(link));
    const text = screen.getByTestId('daily-share-text').textContent ?? '';
    expect(text).toContain('📖 THE GOD NATION\nDOMINION CLINIC\n━━━━━━━━━━━━━━\nYOU WERE MADE TO RULE\n━━━━━━━━━━━━━━');
    expect(text).toContain('The God Nation brings born-again Christians across Cameroon together as one family');
    expect(text).toContain('Read today\'s teaching, then join us. 👉');
    expect(text).not.toMatch(/King's Token|Share:/);
    // Each app's button marks its own link, so the central admin sees which app brought the visitor.
    // WhatsApp (and only WhatsApp) gets the heading, the title and "Continue reading" in *bold*.
    const waText = text
      .replace(link, `${link}&utm_source=whatsapp`)
      .replace('THE GOD NATION\nDOMINION CLINIC', '*THE GOD NATION*\n*DOMINION CLINIC*')
      .replace('YOU WERE MADE TO RULE', '*YOU WERE MADE TO RULE*');
    expect(screen.getByTestId('daily-share-whatsapp').getAttribute('href')).toBe(`https://wa.me/?text=${encodeURIComponent(waText)}`);
    expect(text).not.toContain('*');
    expect(screen.getByTestId('daily-share-facebook').getAttribute('href')).toBe(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(`${link}&utm_source=facebook`)}`);
    expect(screen.getByTestId('daily-share-x').getAttribute('href')).toContain(`url=${encodeURIComponent(link)}`);
    expect(screen.getByTestId('daily-share-telegram').getAttribute('href')).toContain('https://t.me/share/url?url=');
    expect(screen.getByTestId('daily-share-threads').getAttribute('href')).toContain('https://www.threads.net/intent/post?text=');
    expect(screen.getByTestId('daily-share-instagram')).toBeInTheDocument();
    expect(screen.getByTestId('daily-share-picture').getAttribute('src')).toBe('/daily-images/day-1-square.jpg');
  });

  it('the message starts with THE GOD NATION DOMINION CLINIC and the day, the title in capitals; bold for WhatsApp; French says JOUR', async () => {
    const { dailyShareText, dailyShareHeading } = await import('../components/daily/ShareDay');
    const i18n = (await import('../i18n')).default;
    const en = i18n.getFixedT('en');
    const fr = i18n.getFixedT('fr');
    const link = 'https://x.org/daily/d1?ref=C1';
    const opening = 'After Adam disobeyed, he hid.';
    const wa = dailyShareText(en, 'Who Told You That You Are Nobody?', link, opening, { lang: 'en', dayNumber: 13, bold: true });
    expect(wa).toBe(
      `📖 *THE GOD NATION*\n*DOMINION CLINIC*\n*DAY 13*\n━━━━━━━━━━━━━━\n*WHO TOLD YOU THAT YOU ARE NOBODY?*\n━━━━━━━━━━━━━━\n\n${opening} …\n\n👉 *Continue reading:*\n${link}\n\n🙏 The God Nation brings born-again Christians across Cameroon together as one family: we pray, study the Word and grow together, support one another, and train leaders to carry the Gospel through modern media.`,
    );
    // An opening already cut with "…" is not given a second one.
    expect(dailyShareText(en, 'T', link, 'Cut here…', { dayNumber: 2 })).toContain('\n\nCut here…\n\n');
    expect(dailyShareHeading('fr', 13)).toBe('THE GOD NATION\nCLINIQUE DE LA DOMINATION\nJOUR 13');
    const frText = dailyShareText(fr, 'Qui t’a dit que tu n’es rien ?', link, 'Après la chute…', { lang: 'fr', dayNumber: 13, bold: true });
    expect(frText.startsWith('📖 *THE GOD NATION*\n*CLINIQUE DE LA DOMINATION*\n*JOUR 13*\n━━━━━━━━━━━━━━\n')).toBe(true);
    expect(frText).toContain('👉 *Lire la suite :*\n' + link);
    // Without a day number the heading is just the name.
    expect(dailyShareHeading('en')).toBe('THE GOD NATION\nDOMINION CLINIC');
  });

  it('copies the text', async () => {
    vi.stubGlobal('fetch', vi.fn(() => json({ referralCode: 'GRACE7' })));
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<ShareDay readingId="d1" hookTitle="You Were Made to Rule" images={DAY.images} />);
    await waitFor(() => expect(screen.getByTestId('daily-share-text')).toHaveTextContent('ref=GRACE7'));
    fireEvent.click(screen.getByTestId('daily-share-copy'));
    expect(await screen.findByTestId('daily-share-note')).toHaveTextContent('Text copied');
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('/daily/d1?ref=GRACE7'));
  });

  it('keeps French readers in French', () => {
    expect(dailyShareLink('https://x.org', 'd1', 'C1', 'fr')).toBe('https://x.org/daily/d1?ref=C1&lang=fr');
    expect(dailyShareLink('https://x.org', 'd1', null, 'en')).toBe('https://x.org/daily/d1');
  });

  it('records the sharer\'s code when the link is opened', () => {
    expect(visitDetails('?ref=GRACE7', '', '/daily/d1')).toMatchObject({ ref: 'GRACE7', landingPage: '/daily/d1?ref=GRACE7' });
  });
});

describe('the shared day for a visitor', () => {
  const open = (path = '/daily/d1?ref=GRACE7') =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/daily/:id" element={<DailySharePage />} />
          <Route path="/member/join" element={<p>join page</p>} />
          <Route path="/member/daily/:id" element={<p>member day</p>} />
        </Routes>
      </MemoryRouter>,
    );

  it('shows the whole teaching, then the invitation to join to answer and earn King\'s Tokens, and brings them back to the questions', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => (String(url).includes('/api/daily-share/d1') ? json(DAY) : json({ content: {} }))));
    open();
    expect(await screen.findByTestId('daily-public-title')).toHaveTextContent('You Were Made to Rule');
    expect(screen.getByTestId('daily-body')).toHaveTextContent('God made you to rule.');
    // The join box is only the WhatsApp invitation and the Join button: no long King's Tokens text (the central admin, 16 December 2026).
    expect(screen.getByTestId('daily-public-join')).not.toHaveTextContent('Faithfulness Mining');
    expect(screen.queryByTestId('daily-public-tokens')).toBeNull();
    expect(screen.queryByTestId('daily-questions')).toBeNull();
    // Who The God Nation is (the text agreed on 16 December 2026): the vision, the unity prayer, the network, the mission; no platform names.
    const about = screen.getByTestId('daily-public-about');
    expect(about).toHaveTextContent('Who is The God Nation?');
    expect(about).toHaveTextContent('a divine vision to gather born-again believers');
    expect(about).toHaveTextContent('(John 17:21). We want believers to live that unity.');
    expect(about).not.toHaveTextContent(/We begin in Cameroon|beyond differences/);
    expect(about).toHaveTextContent('carry the Gospel through modern media and on the ground.');
    expect(about).toHaveTextContent('One body. One Kingdom. One mission.');
    expect(about).not.toHaveTextContent(/WhatsApp|Facebook|YouTube|TikTok/);
    fireEvent.click(screen.getByTestId('daily-public-cta'));
    expect(await screen.findByText('join page')).toBeInTheDocument();
    expect(takePostToReturnTo()).toBe('/member/daily/d1');
  });

  it('says so when the day is not open yet', async () => {
    vi.stubGlobal('fetch', vi.fn(() => json({ error: 'x' }, 404)));
    open('/daily/d9');
    expect(await screen.findByTestId('daily-public-closed')).toBeInTheDocument();
  });

  it('from the book (by date, ?share=1): a visitor gets the share buttons first, with the plain link', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => (String(url).includes('/api/daily-share/2026-12-01') ? json({ ...DAY, posted: false }) : String(url).includes('referrals') ? json({}, 401) : json({ content: {} }))));
    open('/daily/2026-12-01?share=1');
    expect(await screen.findByTestId('daily-share')).toBeInTheDocument();
    expect(screen.getByTestId('daily-share-text')).toHaveTextContent(`/daily/${DAY.id}`);
    expect(screen.getByTestId('daily-public-title')).toHaveTextContent('You Were Made to Rule');
  });

  it('from the book, a member with a day not posted yet stays here and shares it with their own link', async () => {
    auth.member = { personId: 'p1' };
    vi.stubGlobal('fetch', vi.fn((url: string) => (String(url).endsWith('/api/member/referrals/links') ? json({ referralCode: 'GRACE7' }) : String(url).includes('/api/daily-share/') ? json({ ...DAY, posted: false }) : json({ content: {} }))));
    open('/daily/2026-12-20?share=1');
    expect(await screen.findByTestId('daily-share')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('daily-share-text')).toHaveTextContent('ref=GRACE7'));
    expect(screen.queryByText('member day')).toBeNull();
  });

  it('takes a member straight to the day in the app', async () => {
    auth.member = { personId: 'p1' };
    vi.stubGlobal('fetch', vi.fn(() => json(DAY)));
    open();
    expect(await screen.findByText('member day')).toBeInTheDocument();
  });
});

describe('the Share box and the counting of visitors', () => {
  const BOOK_BODY = '## The first word\n\nGod made you to rule.\n\n**Say:** *I was made to rule.*\n\n**Share:** Do you know someone who is tired of being ruled by their problems? Send them today\'s teaching. You will be blessed by God on earth, and you will also receive a crown in Heaven for helping others to hear the good news.';
  const posts: { url: string; body: any }[] = [];

  function setup(path = '/daily/d1?ref=GRACE7&utm_source=whatsapp') {
    posts.length = 0;
    // The browser's own address (where the visit's source is read from).
    window.history.pushState({}, '', path);
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(private cb: (e: { isIntersecting: boolean }[]) => void) {}
        observe() {
          this.cb([{ isIntersecting: true }]);
        }
        disconnect() {}
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        if (init?.method === 'POST') posts.push({ url: String(url), body: init.body ? JSON.parse(String(init.body)) : undefined });
        if (String(url).includes('/event')) return json({ ok: true }, 201);
        // The visitor's score: the right answer to every question is B, except the last (C), each with its reason.
        if (String(url).includes('/api/daily-share/d1/check')) {
          const choices: string[] = init?.body ? JSON.parse(String(init.body)).choices : [];
          const right = ['B', 'B', 'B', 'B', 'C'];
          const correct = choices.filter((c, i) => c === right[i]).length;
          return json({ id: 'd1', correct, total: 5, label: correct >= 5 ? 'EXCELLENT' : correct === 4 ? 'VERY_GOOD' : correct === 3 ? 'GOOD' : correct ? 'KEEP_GOING' : 'POOR', review: right.map((c, i) => ({ chosen: choices[i], correct: c, why: `Because ${i + 1}.` })) });
        }
        if (String(url).includes('/api/daily-share/d1')) return json({ ...DAY, body: BOOK_BODY });
        if (String(url).includes('settings/public')) return json({ content: {}, whatsappGroupEnUrl: 'https://chat.whatsapp.com/ENGLISH', whatsappGroupFrUrl: 'https://chat.whatsapp.com/FRANCAIS' });
        if (String(url).includes('referrals')) return json({}, 401);
        return json({ content: {} });
      }),
    );
    return render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/daily/:id" element={<DailySharePage />} />
          <Route path="/member/join" element={<p>join page</p>} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it('splits the book\'s Share paragraph from the teaching, in English and French', () => {
    const en = splitShareWords(BOOK_BODY);
    expect(en.teaching).not.toContain('Share:');
    expect(en.teaching).toContain('**Say:**');
    expect(en.words).toMatch(/^Do you know someone who is tired of being ruled by their problems\?/);
    expect(en.words).toContain('you will also receive a crown in Heaven');
    expect(splitShareWords('Un mot.\n\n**Partagez :** Connaissez-vous quelqu\'un ? Vous recevrez une couronne.\n\n**Source :** Genèse').words).toBe("Connaissez-vous quelqu'un ? Vous recevrez une couronne.");
    expect(splitShareWords('Only a teaching.')).toEqual({ teaching: 'Only a teaching.', words: '' });
  });

  it('marks each app\'s link, so the admin sees which app brought the visitor', () => {
    expect(dailyShareLink('https://x.org', 'd1', 'C1', 'en', 'whatsapp')).toBe('https://x.org/daily/d1?ref=C1&utm_source=whatsapp');
  });

  it('puts the 5 questions right after the teaching, then Join, then who The God Nation is, then the Share box with the day\'s own words, for a visitor too', async () => {
    setup();
    await screen.findByTestId('daily-public-title');
    // The book's Share paragraph is not inside the teaching any more.
    expect(screen.getByTestId('daily-body')).not.toHaveTextContent('Do you know someone');
    const body = screen.getByTestId('daily-body');
    const about = screen.getByTestId('daily-public-about');
    const join = screen.getByTestId('daily-public-join');
    const share = await screen.findByTestId('daily-share');
    const after = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    const questions = screen.getByTestId('daily-public-questions');
    expect(after(body, questions)).toBe(true);
    expect(after(questions, join)).toBe(true);
    expect(after(join, about)).toBe(true);
    expect(after(about, share)).toBe(true);
    expect(screen.getByTestId('daily-share-words')).toHaveTextContent('you will also receive a crown in Heaven');
    // A visitor has no code of their own: the "your link" hint is not shown.
    expect(share).not.toHaveTextContent('The link is yours');
  });

  it('counts a visitor once: opened, read to the end, tapped Join, tapped a Share button, with where they came from', async () => {
    setup();
    await screen.findByTestId('daily-public-title');
    await waitFor(() => expect(posts.map((p) => p.body.kind)).toEqual(expect.arrayContaining(['OPENED', 'READ_END'])));
    expect(posts.find((p) => p.body.kind === 'OPENED')).toMatchObject({ url: '/api/daily-share/d1/event', body: { kind: 'OPENED', utmSource: 'whatsapp' } });
    fireEvent.click(screen.getByTestId('daily-share-whatsapp'));
    fireEvent.click(screen.getByTestId('daily-public-cta'));
    await waitFor(() => expect(posts.map((p) => p.body.kind)).toEqual(expect.arrayContaining(['SHARED', 'JOIN_TAP'])));
    expect(posts.filter((p) => p.body.kind === 'OPENED')).toHaveLength(1);
  });

  it('lets the visitor answer the 5 questions, see the score with the right answers, then invites them to join so it is registered', async () => {
    setup();
    await screen.findByTestId('daily-public-title');
    const qs = screen.getByTestId('daily-public-questions');
    expect(qs).toHaveTextContent('Question number 1?');
    expect(qs).toHaveTextContent('Question number 5?');
    expect(screen.getByTestId('daily-public-q-3-B')).toHaveTextContent('B. Second 3');
    // No score and no right answers until they have answered all five.
    expect(screen.queryByTestId('daily-public-score')).toBeNull();
    expect(screen.queryByTestId('daily-public-review-1')).toBeNull();
    expect(screen.getByTestId('daily-public-see-score')).toBeDisabled();
    for (const q of [1, 2, 3, 4]) fireEvent.click(screen.getByTestId(`daily-public-q-${q}-B`));
    expect(screen.getByTestId('daily-public-see-score')).toBeDisabled();
    fireEvent.click(screen.getByTestId('daily-public-q-5-A'));
    await waitFor(() => expect(posts.filter((p) => p.body.kind === 'QUESTION_TAP')).toHaveLength(1));
    fireEvent.click(screen.getByTestId('daily-public-see-score'));
    expect(await screen.findByTestId('daily-public-score-number')).toHaveTextContent('4/5');
    // The right answer and its reason are shown for a wrong pick; nothing is asked to be paid or recorded.
    expect(screen.getByTestId('daily-public-review-5')).toHaveTextContent('Correct answer: C.');
    expect(screen.getByTestId('daily-public-review-5')).toHaveTextContent('Because 5.');
    expect(screen.getByTestId('daily-public-review-1')).toHaveTextContent('Because 1.');
    // The join invitation names the score and the King\'s Tokens, which are tappable, (no separate "learn more" link).
    expect(screen.getByTestId('daily-public-score-join')).toHaveTextContent("Join The God Nation so your score of 4/5 is registered on your account. The King's Tokens you earn for each correct answer are kept for you, and every day you answer adds to them.");
    expect(screen.getByTestId('daily-public-score-join').querySelector('[data-testid="kings-tokens-link"]')).toHaveAttribute('href', '/kings-tokens');
    expect(screen.queryByTestId('daily-public-learn-tokens')).toBeNull();
    // The first picks are final.
    expect(screen.getByTestId('daily-public-q-1-A')).toBeDisabled();
    expect(posts.find((p) => String(p.url).includes('/check'))!.body).toEqual({ choices: ['B', 'B', 'B', 'B', 'A'] });
    // The picks are kept on the phone for after joining.
    expect(JSON.parse(localStorage.getItem('godnation:daily-picks:d1')!).choices).toEqual(['B', 'B', 'B', 'B', 'A']);
    fireEvent.click(screen.getByTestId('daily-public-score-cta'));
    expect(await screen.findByText('join page')).toBeInTheDocument();
    expect(takePostToReturnTo()).toBe('/member/daily/d1');
  });

  it('a visitor who comes back finds their first picks and score as they left them', async () => {
    localStorage.setItem('godnation:daily-picks:d1', JSON.stringify({ choices: ['A', 'A', 'A', 'A', 'A'], at: Date.now() }));
    setup();
    expect(await screen.findByTestId('daily-public-score-number')).toHaveTextContent('0/5');
    expect(screen.getByTestId('daily-public-q-1-A')).toBeDisabled();
  });

  it('forgets picks older than a week', async () => {
    localStorage.setItem('godnation:daily-picks:d1', JSON.stringify({ choices: ['B', 'B', 'B', 'B', 'C'], at: Date.now() - 8 * 24 * 3600 * 1000 }));
    setup();
    await screen.findByTestId('daily-public-title');
    expect(screen.queryByTestId('daily-public-score')).toBeNull();
    expect(localStorage.getItem('godnation:daily-picks:d1')).toBeNull();
  });

  it('puts the "Share this teaching" button at the top, under the title, leading to the Share box', async () => {
    setup();
    await screen.findByTestId('daily-public-title');
    // The "Share this teaching" button is at the top, under the title, and leads to the Share box.
    const jump = screen.getByTestId('daily-share-jump');
    expect(jump).toHaveAttribute('href', '#daily-share');
    expect(Boolean(screen.getByTestId('daily-public-title').compareDocumentPosition(jump) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(jump.compareDocumentPosition(screen.getByTestId('daily-body')) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  });

  it('a visitor shares the two WhatsApp community links (their language first), not the website', async () => {
    setup();
    await screen.findByTestId('daily-public-title');
    await waitFor(() => expect(screen.getByTestId('daily-share-text')).toHaveTextContent('https://chat.whatsapp.com/ENGLISH'));
    const text = screen.getByTestId('daily-share-text').textContent ?? '';
    expect(text).toContain('👉 Join our WhatsApp community (English):\nhttps://chat.whatsapp.com/ENGLISH');
    expect(text).toContain('👉 Rejoignez notre communauté WhatsApp (français) :\nhttps://chat.whatsapp.com/FRANCAIS');
    expect(text.indexOf('ENGLISH')).toBeLessThan(text.indexOf('FRANCAIS'));
    expect(text).not.toContain('/daily/d1');
    expect(text).toContain('God made you to rule.');
    const wa = decodeURIComponent(screen.getByTestId('daily-share-whatsapp').getAttribute('href') ?? '');
    expect(wa).toContain('https://chat.whatsapp.com/ENGLISH');
    expect(wa).toContain('https://chat.whatsapp.com/FRANCAIS');
    // Facebook takes one link: the group of the visitor's language.
    expect(decodeURIComponent(screen.getByTestId('daily-share-facebook').getAttribute('href') ?? '')).toContain('u=https://chat.whatsapp.com/ENGLISH');
    expect(decodeURIComponent(screen.getByTestId('daily-share-x').getAttribute('href') ?? '')).toContain('https://chat.whatsapp.com/FRANCAIS');
  });

  it('puts the WhatsApp community buttons in the Join box and counts the tap once', async () => {
    setup();
    await screen.findByTestId('daily-public-title');
    const box = await screen.findByTestId('daily-public-whatsapp');
    expect(box).toHaveTextContent('Not ready to join yet?');
    expect(screen.getByTestId('daily-public-whatsapp-en').getAttribute('href')).toBe('https://chat.whatsapp.com/ENGLISH');
    expect(screen.getByTestId('daily-public-whatsapp-fr').getAttribute('href')).toBe('https://chat.whatsapp.com/FRANCAIS');
    expect(Boolean(box.compareDocumentPosition(screen.getByTestId('daily-public-cta')) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    fireEvent.click(screen.getByTestId('daily-public-whatsapp-fr'));
    await waitFor(() => expect(posts.filter((p) => p.body.kind === 'WHATSAPP_TAP')).toHaveLength(1));
  });

  it('counts nothing for a member (they go to the day in the app)', async () => {
    auth.member = { personId: 'p1' };
    setup();
    await waitFor(() => expect(screen.queryByTestId('daily-public-title')).toBeNull());
    expect(posts.filter((p) => p.url.includes('/event'))).toHaveLength(0);
  });

  it('shows the central admin who opened, read to the end, tapped Join, shared and joined, by app', async () => {
    const counts = (o: number, r: number, j: number, s: number, jd: number, q = 0) => ({ opened: o, readToEnd: r, tappedQuestion: q, tappedWhatsapp: q ? 2 : 0, tappedJoin: j, shared: s, joined: jd });
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        String(url).includes('/records/d1')
          ? json({ id: 'd1', dayNumber: 1, hookTitle: 'You Were Made to Rule', postedAt: null, postedVia: null, people: [], notRead: [], visitors: { total: counts(10, 4, 3, 2, 1, 5), bySource: [{ source: 'whatsapp', counts: counts(6, 3, 2, 2, 1) }, { source: 'facebook', counts: counts(4, 1, 1, 0, 0) }] } })
          : String(url).includes('/records')
            ? json({ audience: 40, days: [{ id: 'd1', dayNumber: 1, dateLine: '1 December', hookTitle: 'You Were Made to Rule', postedAt: '2026-12-01T06:20:00Z', postedVia: 'AUTO', read: 5, answered: 3, early: 2, averageScore: 4, tokens: 12, ratings: { EXCELLENT: 1, VERY_GOOD: 0, GOOD: 0, KEEP_GOING: 0, POOR: 0 }, visitors: counts(10, 4, 3, 2, 1, 5) }] })
            : json({}),
      ),
    );
    render(<DailyRecordsPanel base="/records" />);
    const line = await screen.findByTestId('daily-record-visitors-1');
    expect(line).toHaveTextContent('10 opened · 4 read to the end · 5 tapped an answer · 2 tapped WhatsApp · 3 tapped Join · 2 shared · 1 joined');
    fireEvent.click(screen.getByTestId('daily-record-day-1'));
    const detail = await screen.findByTestId('daily-record-visitors');
    expect(detail).toHaveTextContent('whatsapp: 6 opened · 3 read to the end');
    expect(detail).toHaveTextContent('facebook: 4 opened · 1 read to the end');
  });
});

describe('the central admin\'s share pictures', () => {
  it('lists every day with its picture and puts the ready-made one back', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn((url: string, init?: { method?: string }) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if (String(url).endsWith('/records/images'))
        return json({ days: [
          { id: 'd1', dayNumber: 1, dateLine: 'Day 1', hookTitle: 'You Were Made to Rule', posted: true, images: { square: 'api/daily-share/d1/square.jpg?v=x', wide: 'w', custom: true } },
          { id: 'd2', dayNumber: 2, dateLine: 'Day 2', hookTitle: 'Second', posted: false, images: { square: 'daily-images/day-2-square.jpg', wide: 'w', custom: false } },
        ] });
      if (String(url).endsWith('/records')) return json({ audience: 1, days: [] });
      return json({ ok: true });
    }));
    render(<DailyRecordsPanel base="/records" />);
    fireEvent.click(screen.getByTestId('daily-records-pictures-tab'));
    expect(await screen.findByTestId('daily-picture-1')).toHaveTextContent('Your picture');
    expect(screen.getByTestId('daily-picture-2')).toHaveTextContent('Ready-made picture');
    expect(screen.queryByTestId('daily-picture-reset-2')).toBeNull();
    fireEvent.click(screen.getByTestId('daily-picture-reset-1'));
    await waitFor(() => expect(calls).toContain('DELETE /records/d1/image'));
  });
});
