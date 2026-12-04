import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { DailySharePage } from '../pages/DailySharePage';
import { ShareDay, dailyShareLink } from '../components/daily/ShareDay';
import { DailyRecordsPanel } from '../components/admin/DailyRecordsPanel';
import { takePostToReturnTo } from '../lib/sharedPreview';
import { visitDetails } from '../lib/trackVisit';

// Sharing a day of the Dominion Clinic: the member's own link and the agreed invitation, a button for each app, the public page a
// visitor opens (the teaching, then the invitation to join to answer and earn King's Tokens), and the central admin's own pictures.
const auth = vi.hoisted(() => ({ member: null as null | { personId: string }, loading: false }));
vi.mock('../lib/MemberAuthContext', () => ({ useMemberAuth: () => auth }));

const json = (body: unknown, status = 200) => Promise.resolve({ ok: status < 400, status, headers: { get: () => 'application/json' }, json: async () => body });
const DAY = { id: 'd1', bookTitle: 'Dominion Clinic, Month 1', dayNumber: 1, dateLine: 'Day 1 · 1 December', hookTitle: 'You Were Made to Rule', body: '## The first word\n\nGod made you to rule.', excerpt: 'God made you to rule.', images: { square: 'daily-images/day-1-square.jpg', wide: 'daily-images/day-1-wide.jpg' } };

beforeEach(() => {
  localStorage.clear();
  auth.member = null;
});
afterEach(() => vi.unstubAllGlobals());

describe('ShareDay', () => {
  it('puts the opening of the teaching first, then the invitation with the link, and last who The God Nation is', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => (String(url).endsWith('/api/member/referrals/links') ? json({ referralCode: 'GRACE7', links: {} }) : json({}, 404))));
    render(<ShareDay readingId="d1" hookTitle="You Were Made to Rule" images={DAY.images} excerpt="In a village, there lived a family of farmers…" />);
    const link = `${window.location.origin}/daily/d1?ref=GRACE7`;
    await waitFor(() => expect(screen.getByTestId('daily-share-text')).toHaveTextContent(link));
    const text = screen.getByTestId('daily-share-text').textContent ?? '';
    const title = text.indexOf('"You Were Made to Rule"');
    const opening = text.indexOf('In a village, there lived a family of farmers…');
    const about = text.indexOf('The God Nation brings born-again Christians across Cameroon together as one family');
    const invite = text.indexOf('👉 Read more:');
    expect(title).toBeGreaterThanOrEqual(0);
    expect(opening).toBeGreaterThan(title);
    expect(invite).toBeGreaterThan(opening);
    // "Read more" with the link right under it, nothing else between them.
    expect(text).toContain(`👉 Read more:\n${link}\n`);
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
    expect(text).toContain('📖 Today\'s teaching from The God Nation: "You Were Made to Rule"');
    expect(text).toContain('The God Nation brings born-again Christians across Cameroon together as one family');
    expect(text).toContain('Read today\'s teaching, then join us. 👉');
    expect(text).not.toMatch(/King's Token|Share:/);
    expect(screen.getByTestId('daily-share-whatsapp').getAttribute('href')).toBe(`https://wa.me/?text=${encodeURIComponent(text)}`);
    expect(screen.getByTestId('daily-share-facebook').getAttribute('href')).toBe(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(link)}`);
    expect(screen.getByTestId('daily-share-x').getAttribute('href')).toContain(`url=${encodeURIComponent(link)}`);
    expect(screen.getByTestId('daily-share-telegram').getAttribute('href')).toContain('https://t.me/share/url?url=');
    expect(screen.getByTestId('daily-share-threads').getAttribute('href')).toContain('https://www.threads.net/intent/post?text=');
    expect(screen.getByTestId('daily-share-instagram')).toBeInTheDocument();
    expect(screen.getByTestId('daily-share-picture').getAttribute('src')).toBe('/daily-images/day-1-square.jpg');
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
    expect(screen.getByTestId('daily-public-tokens')).toHaveTextContent("Join The God Nation to answer today's 5 questions and earn King's Tokens through Faithfulness Mining.");
    expect(screen.getByTestId('daily-public-tokens')).toHaveTextContent('sealed with a digital seal');
    expect(screen.queryByTestId('daily-questions')).toBeNull();
    expect(screen.getByTestId('daily-public-about')).toHaveTextContent('Who is The God Nation?');
    expect(screen.getByTestId('daily-public-about')).toHaveTextContent('brings born-again Christians across Cameroon together as one family');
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
