import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { MemberAuthProvider } from '../lib/MemberAuthContext';
import { MemberMePage } from '../pages/MemberMePage';
import { MemberPersonPage } from '../pages/MemberPersonPage';

// The new Me page: the numbers, the continue-study card, tiles for everything that is mine, the leaders' tools, settings; and the
// assembly / referred / community lines under the name, each one tappable.
function mockFetch(routes: Record<string, (body: any) => { status?: number; body: unknown }>) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const key = Object.keys(routes)
        .sort((a, b) => b.length - a.length)
        .find((k) => {
          const [m, path] = k.split(' ');
          return m === method && url.startsWith(path);
        });
      const res = key ? routes[key](undefined) : { status: 404, body: { error: 'not found' } };
      const status = res.status ?? 200;
      return Promise.resolve({ ok: status < 300, status, headers: { get: () => 'application/json' }, json: async () => res.body });
    }),
  );
}
afterEach(() => {
  vi.unstubAllGlobals();
  window.history.pushState({}, '', '/?app=web');
  sessionStorage.clear();
});

const ME = { member: { name: 'Grace Ngwa', email: 'g@x.com', preferredLanguage: 'en', personId: 'me1', photoUrl: null, coverUrl: null, bio: 'Serving God' } };
const book = (n: number, over: Record<string, unknown> = {}) => ({ id: `b${n}`, trainingOrder: n, titleEn: `Book title ${n}`, titleFr: null, unlocked: true, canRead: true, pageCount: 90, lastPage: null, exam: { passed: false }, ...over });
const WORLD = {
  devotionals: [],
  training: { enrollment: 'ACTIVE', totalBooks: 16, books: [book(1, { exam: { passed: true } }), book(2, { exam: { passed: true } }), book(3, { lastPage: 45 }), book(4, { unlocked: false, canRead: false })] },
};
function routes(extra: Record<string, (body: any) => { status?: number; body: unknown }> = {}) {
  return {
    'GET /api/member/auth/me': () => ({ body: ME }),
    'GET /api/auth/me': () => ({ body: { user: null } }),
    'GET /api/member/me/community-memberships': () => ({ body: { items: [{ communityId: 'g1', communityName: 'Generation 3 · Douala', status: 'ACTIVE' }] } }),
    'GET /api/member/people/me1': () => ({ body: { referredCount: 5, communityCount: 7 } }),
    'GET /api/member/exam-world': () => ({ body: WORLD }),
    'GET /api/member/tokens': () => ({ body: { balance: { earned: 120, bought: 0, total: 120 } } }),
    'GET /api/member/pay/me': () => ({ body: { isAgent: false, waiting: 0 } }),
    'GET /api/updates': () => ({ body: { viewer: { canPost: true, canModerate: false, personId: 'me1' }, items: [], nextBefore: null } }),
    ...extra,
  };
}
const renderMe = () =>
  render(
    <MemoryRouter initialEntries={['/member/me']}>
      <MemberAuthProvider>
        <Routes>
          <Route path="/member/me" element={<MemberMePage />} />
        </Routes>
      </MemberAuthProvider>
    </MemoryRouter>,
  );

describe('The new Me page', () => {
  it('shows the three numbers under the description, where to carry on studying, and a tile for everything that is mine', async () => {
    mockFetch(routes());
    renderMe();
    const numbers = await screen.findByTestId('profile-numbers');
    await waitFor(() => expect(numbers).toHaveTextContent('120'));
    expect(numbers).toHaveTextContent('Referred');
    expect(numbers).toHaveTextContent('Community');
    expect(numbers).toHaveTextContent("King's Tokens");
    expect(screen.getByTestId('tokens-link')).toHaveAttribute('href', '/member/tokens');
    const cont = await screen.findByTestId('me-continue');
    expect(cont).toHaveTextContent('Book 3 · Book title 3');
    expect(cont).toHaveTextContent('Page 45 of 90');
    expect(cont).toHaveTextContent('2 of 16 books passed');
    expect(cont).toHaveAttribute('href', '/member/read/b3');
    // Four big buttons first, then the rest in a short list.
    expect(screen.getByTestId('me-quick').querySelectorAll('a')).toHaveLength(4);
    for (const [id, href] of [
      ['academy', '/member/school'],
      ['tokens', '/member/tokens'],
      ['people', '/member/referrals'],
      ['clinic', '/member/clinic'],
      ['giving', '/member/give'],
      ['earnings', '/member/earnings'],
      ['groups', '/member/chats'],
      ['events', '/member/events'],
      ['downloads', '/member/downloads'],
    ] as const) {
      expect(screen.getByTestId(`tile-${id}`)).toHaveAttribute('href', href);
    }
  });

  it('makes the assembly (a button) and the referred and community numbers under the name tappable, with the role in gold', async () => {
    mockFetch(routes({ 'GET /api/member/me/community-memberships': () => ({ body: { items: [{ communityId: 'g1', communityName: 'Generation 3 · Douala', status: 'ACTIVE', generation: 3 }] } }) }));
    renderMe();
    const assembly = await screen.findByTestId('assembly-link');
    expect(assembly).toHaveAttribute('href', '/member/chats/group/g1');
    expect(assembly).toHaveTextContent('Generation 3 · Douala');
    expect(await screen.findByTestId('referred-link')).toHaveAttribute('href', '/member/referrals#people');
    expect(screen.getByTestId('referred-link')).toHaveTextContent('5');
    const community = await screen.findByTestId('community-link');
    expect(community).toHaveAttribute('href', '/member/people/me1?show=community');
    expect(community).toHaveTextContent('7');
    await waitFor(() => expect(screen.getByTestId('wall-role')).toHaveTextContent('MEMBER · GENERATION 3'));
  });

  it('puts the Leadership dashboard (with a lock for a member who is not a leader) in the leaders box, and the Payment desk only for payment agents', async () => {
    mockFetch(routes());
    const first = renderMe();
    const box = await screen.findByTestId('me-leaders');
    expect(within(box).getByTestId('tile-leadership')).toHaveAttribute('href', '/member/leadership-dashboard');
    expect(within(box).queryByTestId('tile-payment-desk')).toBeNull();
    first.unmount();

    mockFetch(routes({ 'GET /api/member/pay/me': () => ({ body: { isAgent: true, waiting: 3 } }) }));
    renderMe();
    const desk = await screen.findByTestId('tile-payment-desk');
    expect(desk).toHaveAttribute('href', '/member/payment-desk');
    expect(desk).toHaveTextContent('3');
  });

  it('has its settings in one list: contact choices, the leadership team, about, terms, privacy, log out and delete', async () => {
    mockFetch(routes({ 'GET /api/member/contact-consent': () => ({ body: { whatsapp: true, email: null } }) }));
    renderMe();
    const settings = await screen.findByTestId('me-settings');
    expect(within(settings).getByTestId('prefs-fold')).toBeInTheDocument();
    expect(within(settings).getByTestId('contact-leaders')).toBeInTheDocument();
    expect(within(settings).getByRole('link', { name: /Terms of use/ })).toHaveAttribute('href', '/terms');
    expect(within(settings).getByRole('link', { name: /Privacy/ })).toHaveAttribute('href', '/privacy');
    expect(within(settings).getByTestId('me-logout')).toBeInTheDocument();
    expect(within(settings).getByRole('link', { name: /Delete my account/ })).toHaveAttribute('href', '/member/delete-account');
    // The page's own header no longer carries a Log out button.
    expect(screen.getAllByRole('button', { name: /Log out/ })).toHaveLength(1);
  });

  it('in the Play Store app there is no giving or earnings tile, and points instead of King\'s Tokens', async () => {
    window.history.pushState({}, '', '/?app=play');
    mockFetch(routes());
    renderMe();
    await screen.findByTestId('me-home');
    expect(screen.queryByTestId('tile-giving')).toBeNull();
    expect(screen.queryByTestId('tile-earnings')).toBeNull();
    expect(screen.getByTestId('tile-tokens')).not.toHaveTextContent(/King/);
  });

  it('invites someone who has not begun to begin their training', async () => {
    mockFetch(routes({ 'GET /api/member/exam-world': () => ({ body: { devotionals: [], training: { enrollment: 'NONE', books: [], totalBooks: 16 } } }) }));
    renderMe();
    const cont = await screen.findByTestId('me-continue');
    expect(cont).toHaveTextContent('Begin your training');
    expect(cont).toHaveAttribute('href', '/member/learn');
  });
});

describe('A profile opened from "N community"', () => {
  it('shows the community list at once', async () => {
    mockFetch({
      'GET /api/member/auth/me': () => ({ body: ME }),
      'GET /api/member/people/me1/community': () => ({ body: { items: [{ personId: 'x1', name: 'Friend One', photoUrl: null, friendStatus: 'ACCEPTED' }] } }),
      'GET /api/member/people/me1': () => ({ body: { personId: 'me1', name: 'Grace Ngwa', photoUrl: null, coverUrl: null, bio: null, area: null, isLeader: false, leaderOf: [], memberOf: [], areaLeaderOf: [], sameGroup: false, friendStatus: 'SELF', requestId: null, referredCount: 5, communityCount: 7, friendCount: 7, followerCount: 0, followingCount: 0, isFollowing: false, canMessage: false } }),
      'GET /api/updates': () => ({ body: { viewer: { canPost: false, canModerate: false, personId: 'me1' }, items: [], nextBefore: null } }),
    });
    render(
      <MemoryRouter initialEntries={['/member/people/me1?show=community']}>
        <MemberAuthProvider>
          <Routes>
            <Route path="/member/people/:personId" element={<MemberPersonPage />} />
          </Routes>
        </MemberAuthProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Friend One')).toBeInTheDocument();
  });
});
