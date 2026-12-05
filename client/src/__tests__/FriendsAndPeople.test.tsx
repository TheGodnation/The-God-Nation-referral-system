import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { MemberPeoplePage } from '../pages/MemberPeoplePage';
import { MemberPersonPage } from '../pages/MemberPersonPage';
import { MemberAuthProvider } from '../lib/MemberAuthContext';
import { ReportsList } from '../components/ReportsList';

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
  vi.restoreAllMocks();
  calls.length = 0;
});

const ME = { member: { name: 'Me', email: 'me@x.com', preferredLanguage: 'en', locationCountry: null, locationCity: null, locationArea: null, personId: 'me' } };
const card = (personId: string, name: string, extra: Record<string, unknown> = {}) => ({
  personId,
  name,
  photoUrl: null,
  area: 'Yaoundé III, Centre',
  friendStatus: 'NONE',
  requestId: null,
  ...extra,
});

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <MemberAuthProvider>
        <Routes>
          <Route path="/member/people" element={<MemberPeoplePage />} />
          <Route path="/member/people/:personId" element={<MemberPersonPage />} />
          <Route path="/member/chats/private/:conversationId" element={<p>Private chat screen</p>} />
        </Routes>
      </MemberAuthProvider>
    </MemoryRouter>,
  );
}

describe('People page', () => {
  it('shows requests, people near me and friends; accepting a request', async () => {
    mockFetch({
      'GET /api/member/auth/me': () => ({ body: ME }),
      'GET /api/member/friends/requests': () => ({ body: { incoming: [card('p1', 'Ada', { friendStatus: 'REQUEST_RECEIVED', requestId: 'r1' })], outgoing: [] } }),
      'GET /api/member/people/near': () => ({ body: { items: [card('p2', 'Neighbour Ben')] } }),
      'GET /api/member/people/suggested': () => ({ body: { items: [] } }),
      'GET /api/member/friends': () => ({ body: { items: [] } }),
      'GET /api/member/me/social-settings': () => ({ body: { friendRequestPolicy: 'EVERYONE' } }),
      'POST /api/member/friends/requests/r1/accept': () => ({ body: { friendStatus: 'FRIENDS' } }),
      'POST /api/member/friends/requests': () => ({ status: 201, body: { friendStatus: 'REQUEST_SENT', requestId: 'r2' } }),
    });
    renderAt('/member/people');

    const requests = (await screen.findByRole('heading', { name: 'Friend requests' })).closest('section')!;
    fireEvent.click(within(requests).getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(within(requests).getByRole('button', { name: /Friends/ })).toBeInTheDocument());

    const near = screen.getByRole('heading', { name: 'People near you' }).closest('section')!;
    expect(within(near).getByText('Neighbour Ben')).toBeInTheDocument();
    fireEvent.click(within(near).getByRole('button', { name: /Add friend/ }));
    await waitFor(() => expect(within(near).getByRole('button', { name: 'Cancel request' })).toBeInTheDocument());
    expect(calls.find((c) => c.method === 'POST' && c.url === '/api/member/friends/requests')?.body).toEqual({ personId: 'p2' });
  });

  it('is laid out like the best apps: quick buttons, photo cards, two-by-two suggestions with "See more", friends as faces, a folded setting', async () => {
    mockFetch({
      'GET /api/member/auth/me': () => ({ body: ME }),
      'GET /api/member/friends/requests': () => ({ body: { incoming: [card('p1', 'Ada Req', { friendStatus: 'REQUEST_RECEIVED', requestId: 'r1' })], outgoing: [] } }),
      'GET /api/member/people/near': () => ({ body: { items: [card('p2', 'Neighbour Ben'), card('p3', 'Neighbour Cleo')] } }),
      'GET /api/member/people/suggested': () => ({ body: { items: ['A', 'B', 'C', 'D', 'E'].map((x) => card(`s${x}`, `Suggested ${x}`, { mutualFriends: 2 })) } }),
      'GET /api/member/friends': () => ({ body: { items: [card('f1', 'Friendly Fay', { friendStatus: 'FRIENDS' })] } }),
      'GET /api/member/me/social-settings': () => ({ body: { friendRequestPolicy: 'EVERYONE' } }),
      'PATCH /api/member/me/social-settings': () => ({ body: { ok: true } }),
    });
    renderAt('/member/people');
    const chips = await screen.findByTestId('people-chips');
    await waitFor(() => expect(within(chips).getByRole('button', { name: /Friend requests 1/ })).toBeInTheDocument());
    expect(within(chips).getByRole('button', { name: /My friends · 1/ })).toBeInTheDocument();
    // Photo cards: name, place and the friend button inside each.
    const near = screen.getByRole('heading', { name: 'People near you' }).closest('section')!;
    expect(within(near).getAllByTestId('person-tile')).toHaveLength(2);
    // Four suggestions at first, the fifth after "See more".
    const may = screen.getByRole('heading', { name: 'People you may know' }).closest('section')!;
    expect(within(may).getAllByTestId('person-tile')).toHaveLength(4);
    expect(within(may).getAllByText('2 mutual friends')).toHaveLength(4);
    fireEvent.click(within(may).getByRole('button', { name: 'See more' }));
    expect(within(may).getAllByTestId('person-tile')).toHaveLength(5);
    // Friends as round faces with the first name.
    const friendsBand = screen.getByRole('heading', { name: 'My friends' }).closest('section')!;
    expect(within(friendsBand).getByText('Friendly')).toBeInTheDocument();
    // The setting is folded: one row that opens the two choices.
    expect(screen.queryByRole('radio')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Who can send you friend requests/ }));
    fireEvent.click(screen.getByLabelText('Only people in my assembly'));
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ friendRequestPolicy: 'SAME_GROUP' }));
  });

  it('searches by name', async () => {
    mockFetch({
      'GET /api/member/auth/me': () => ({ body: ME }),
      'GET /api/member/people?search=': () => ({ body: { items: [card('p3', 'Grace Found')] } }),
      'GET /api/member/': () => ({ body: { items: [], incoming: [], outgoing: [] } }),
    });
    renderAt('/member/people');
    fireEvent.change(await screen.findByLabelText('Search members by name'), { target: { value: 'gra' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByText('Grace Found')).toBeInTheDocument();
  });
});

describe('Person profile page', () => {
  const profile = {
    personId: 'p9',
    name: 'Paul Profile',
    photoUrl: null,
    area: 'Douala V, Littoral',
    isLeader: false,
    leaderOf: [],
    memberOf: [],
    areaLeaderOf: [],
    sameGroup: false,
    friendStatus: 'FRIENDS',
    requestId: 'f1',
    referredCount: 1,
    communityCount: 2,
    friendCount: 3,
    followerCount: 0,
    followingCount: 0,
    isFollowing: false,
    canMessage: true,
  };

  it('lets friends send a message', async () => {
    mockFetch({
      'GET /api/member/auth/me': () => ({ body: ME }),
      'GET /api/member/people/p9': () => ({ body: profile }),
      'GET /api/updates': () => ({ body: { viewer: { canPost: true, canModerate: false, personId: 'me' }, items: [], nextBefore: null } }),
      'POST /api/member/messages/open': () => ({ body: { conversationId: 'c1' } }),
    });
    renderAt('/member/people/p9');
    expect(await screen.findByRole('heading', { name: 'Paul Profile' })).toBeInTheDocument();
    expect(screen.getByText('Douala V, Littoral · 0 followers · 0 following')).toBeInTheDocument();
    expect(screen.getByText('1')).toBeInTheDocument();
    expect(screen.getByText('Referred')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('Community')).toBeInTheDocument();

    // "Message" opens the WhatsApp-style private chat screen.
    fireEvent.click(screen.getByRole('button', { name: /Message/ }));
    expect(await screen.findByText('Private chat screen')).toBeInTheDocument();
    expect(calls.find((c) => c.url === '/api/member/messages/open')?.body).toEqual({ personId: 'p9' });
  });

  it('hides Message for strangers and explains why', async () => {
    mockFetch({
      'GET /api/member/auth/me': () => ({ body: ME }),
      'GET /api/member/people/p9': () => ({ body: { ...profile, friendStatus: 'NONE', canMessage: false } }),
      'GET /api/updates': () => ({ body: { viewer: { canPost: true, canModerate: false, personId: 'me' }, items: [], nextBefore: null } }),
    });
    renderAt('/member/people/p9');
    await screen.findByRole('heading', { name: 'Paul Profile' });
    expect(screen.queryByRole('button', { name: /Message/ })).not.toBeInTheDocument();
    expect(screen.getByText('Become friends to send a message.')).toBeInTheDocument();
  });

  it('sends a report with a reason', async () => {
    mockFetch({
      'GET /api/member/auth/me': () => ({ body: ME }),
      'GET /api/member/people/p9': () => ({ body: profile }),
      'GET /api/updates': () => ({ body: { viewer: { canPost: true, canModerate: false, personId: 'me' }, items: [], nextBefore: null } }),
      'POST /api/member/reports': () => ({ status: 201, body: { id: 'rep1' } }),
    });
    renderAt('/member/people/p9');
    await screen.findByRole('heading', { name: 'Paul Profile' });
    fireEvent.click(screen.getByRole('button', { name: 'Report' }));
    fireEvent.change(screen.getByLabelText('What happened?'), { target: { value: 'He asked me for money' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
    expect(await screen.findByText('Thank you. Your report was sent to the leaders.')).toBeInTheDocument();
    expect(calls.find((c) => c.url === '/api/member/reports')?.body).toEqual({ personId: 'p9', targetType: 'PERSON', reason: 'He asked me for money' });
  });

  it('follows and unfollows from the profile page, and shows leadership/community lines', async () => {
    let following = false;
    mockFetch({
      'GET /api/member/auth/me': () => ({ body: ME }),
      'GET /api/member/people/p9': () => ({
        body: {
          ...profile,
          isLeader: true,
          leaderOf: ['Yaoundé Group'],
          memberOf: ['Douala Group'],
          areaLeaderOf: [{ title: 'Divisional Leader', path: 'Wouri, Littoral, Cameroon' }],
          isFollowing: following,
        },
      }),
      'GET /api/updates': () => ({ body: { viewer: { canPost: true, canModerate: false, personId: 'me' }, items: [], nextBefore: null } }),
      'POST /api/member/follows': () => {
        following = true;
        return { status: 201, body: { isFollowing: true } };
      },
      'DELETE /api/member/follows/p9': () => {
        following = false;
        return { body: { isFollowing: false } };
      },
    });
    renderAt('/member/people/p9');
    await screen.findByRole('heading', { name: 'Paul Profile' });
    expect(screen.getByText('Leader of Yaoundé Group')).toBeInTheDocument();
    expect(screen.getByText('Member of Douala Group')).toBeInTheDocument();
    expect(screen.getByText('Divisional Leader — Wouri, Littoral, Cameroon')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Follow/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: /Following/ })).toBeInTheDocument());
    expect(calls.find((c) => c.method === 'POST' && c.url === '/api/member/follows')?.body).toEqual({ personId: 'p9' });

    fireEvent.click(screen.getByRole('button', { name: /Following/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: /^＋ Follow/ })).toBeInTheDocument());
    expect(calls.some((c) => c.method === 'DELETE' && c.url === '/api/member/follows/p9')).toBe(true);
  });
});

describe('ReportsList', () => {
  it('shows open reports and marks one as dealt with', async () => {
    let open = true;
    mockFetch({
      'GET /api/admin/member-reports': () => ({
        body: {
          items: open
            ? [{ id: 'r1', targetType: 'PERSON', reason: 'Spam', status: 'OPEN', createdAt: '2026-10-05T10:00:00Z', resolvedAt: null, resolutionNote: null, reporter: { personId: 'a', name: 'Ada' }, reported: { personId: 'b', name: 'Bob' } }]
            : [],
        },
      }),
      'POST /api/admin/member-reports/r1/resolve': () => {
        open = false;
        return { body: { ok: true } };
      },
    });
    render(<ReportsList basePath="/api/admin/member-reports" />);
    expect(await screen.findByText('“Spam”')).toBeInTheDocument();
    // A finding must be chosen first: the person who reported is told it.
    expect(screen.getByRole('button', { name: 'Mark as dealt with' })).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/does not break Christian standards/));
    fireEvent.change(screen.getByLabelText('Note (optional)'), { target: { value: 'Warned' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mark as dealt with' }));
    expect(await screen.findByText('No open reports.')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ note: 'Warned', outcome: 'NO_VIOLATION' });
  });

  it('shows what a reported post said, and lets the reviewer remove it when it breaks the standards', async () => {
    mockFetch({
      'GET /api/admin/member-reports': () => ({
        body: {
          items: [
            { id: 'r2', targetType: 'UPDATE_POST', targetId: 'post-9', targetPreview: 'A very bad post', reason: 'Immoral or indecent', status: 'OPEN', createdAt: '2026-10-05T10:00:00Z', resolvedAt: null, resolutionNote: null, reporter: { personId: 'a', name: 'Ada' }, reported: { personId: 'b', name: 'Bob' } },
          ],
        },
      }),
      'POST /api/admin/member-reports/r2/resolve': () => ({ body: { ok: true } }),
    });
    render(<ReportsList basePath="/api/admin/member-reports" />);
    expect(await screen.findByTestId('report-target')).toHaveTextContent('What was posted: A very bad post');
    // The remove option only appears once a violation is chosen.
    expect(screen.queryByLabelText('Also remove this post from Updates')).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/does not follow Christian standards — action was taken/));
    fireEvent.click(screen.getByLabelText('Also remove this post from Updates'));
    fireEvent.click(screen.getByRole('button', { name: 'Mark as dealt with' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ outcome: 'VIOLATION', removeContent: true });
  });

  it('hides itself for viewers who may not review reports', async () => {
    mockFetch({ 'GET /api/leader/member-reports': () => ({ status: 403, body: { error: 'no' } }) });
    const { container } = render(<ReportsList basePath="/api/leader/member-reports" />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});
