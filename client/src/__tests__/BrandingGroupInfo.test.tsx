import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { MemberGroupInfoPage } from '../pages/MemberGroupInfoPage';
import { MemberChatsPage } from '../pages/MemberChatsPage';
import { GroupDetailsEditor } from '../components/admin/GroupDetailsEditor';

const calls: { url: string; method: string; body: any }[] = [];

function mockFetch(routes: Record<string, (body: any) => { status?: number; body: unknown }>) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      const key = Object.keys(routes)
        .sort((a, b) => b.length - a.length)
        .find((k) => {
          const [m, path] = k.split(' ');
          return m === method && url.split('?')[0] === path;
        });
      const res = key ? routes[key](body) : { status: 404, body: {} };
      const status = res.status ?? 200;
      return Promise.resolve({ ok: status < 300, status, headers: { get: () => 'application/json' }, json: async () => res.body });
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
  localStorage.clear();
  delete (navigator as unknown as { connection?: unknown }).connection;
});

describe('Group info page', () => {
  it('shows the picture, name, purpose, leaders and who is online', async () => {
    mockFetch({
      'GET /api/communities/g1/conversation': () => ({ body: { name: 'Buea Group', photoUrl: null, aboutEn: 'We pray for Buea every morning.', aboutFr: null, unreadCount: 0 } }),
      'GET /api/communities/g1/conversation/members': () => ({
        body: {
          members: [
            { personId: 'p1', name: 'Pastor Ben', photoUrl: null, isLeader: true, isYou: false, online: true },
            { personId: 'p2', name: 'Ada Obi', photoUrl: null, isLeader: false, isYou: false, online: false },
            { personId: 'me', name: 'Me Myself', photoUrl: null, isLeader: false, isYou: true, online: true },
          ],
        },
      }),
    });
    render(
      <MemoryRouter initialEntries={['/member/chats/group/g1/info']}>
        <Routes>
          <Route path="/member/chats/group/:communityId/info" element={<MemberGroupInfoPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByRole('heading', { name: 'Buea Group' })).toBeInTheDocument();
    expect(screen.getByText('We pray for Buea every morning.')).toBeInTheDocument();
    expect(await screen.findByText('3 members · 2 online')).toBeInTheDocument();
    // Our leaders: a card with the gold badge and "Online"; members: a grid of faces with first names, each opening the profile.
    const leaders = screen.getByTestId('our-leaders');
    expect(within(leaders).getByText('Pastor Ben')).toBeInTheDocument();
    expect(within(leaders).getByText('★ Leader')).toBeInTheDocument();
    expect(within(leaders).getByText('● Online')).toBeInTheDocument();
    expect(within(leaders).getByRole('link', { name: /Pastor Ben/ })).toHaveAttribute('href', '/member/people/p1');
    const members = screen.getByTestId('members-section');
    expect(within(members).getByText('Members')).toBeInTheDocument();
    expect(within(members).getAllByTestId('member-face')).toHaveLength(2);
    expect(within(members).getByRole('link', { name: 'Ada Obi' })).toHaveAttribute('href', '/member/people/p2');
    expect(within(members).getByText('You')).toBeInTheDocument();
    expect(screen.getByTestId('back-to-chat')).toHaveAttribute('href', '/member/chats/group/g1');
  });

  it('puts the national coordinator first with ★ National Coordinator, and finds a member by name', async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ personId: `m${i}`, name: i === 5 ? 'Éloïse Mbah' : `Member ${i}`, photoUrl: null, isLeader: false, isYou: false, online: false }));
    mockFetch({
      'GET /api/communities/g1/conversation': () => ({ body: { name: 'HQ', photoUrl: null, unreadCount: 0 } }),
      'GET /api/communities/g1/conversation/members': () => ({
        body: {
          members: [
            { personId: 'f', name: 'Stanley Ndoh', photoUrl: null, isLeader: true, isFounder: true, isYou: false, online: true },
            { personId: 'l', name: 'Ruth Ngo', photoUrl: null, isLeader: true, isYou: false, online: false },
            ...many,
          ],
        },
      }),
    });
    render(
      <MemoryRouter initialEntries={['/member/chats/group/g1/info']}>
        <Routes>
          <Route path="/member/chats/group/:communityId/info" element={<MemberGroupInfoPage />} />
        </Routes>
      </MemoryRouter>,
    );
    const cards = await screen.findAllByTestId('leader-card');
    expect(within(cards[0]).getByText('★ National Coordinator')).toBeInTheDocument();
    expect(within(cards[1]).getByText('★ Leader')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('members-search'), { target: { value: 'eloise' } });
    expect(screen.getAllByTestId('member-face')).toHaveLength(1);
    expect(screen.getByText('Éloïse')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('members-search'), { target: { value: 'nobody' } });
    expect(screen.getByText('No one by that name.')).toBeInTheDocument();
  });
});

describe('Chats list group row', () => {
  it('shows the last message like WhatsApp', async () => {
    mockFetch({
      'GET /api/member/me/community-memberships': () => ({ body: { items: [{ communityId: 'g1', communityName: 'Buea Group', status: 'ACTIVE' }] } }),
      'GET /api/communities/g1/conversation': () => ({
        body: {
          unreadCount: 2,
          name: 'Buea Group',
          photoUrl: '/api/group-photos/g1?v=1',
          lastMessage: { senderName: 'Grace Ngwa', isOwn: false, body: 'Amen 🙏', deleted: false, attachmentMimeType: null, createdAt: new Date().toISOString() },
        },
      }),
    });
    render(
      <MemoryRouter>
        <MemberChatsPage />
      </MemoryRouter>,
    );
    const row = await screen.findByRole('link', { name: /Buea Group/ });
    await waitFor(() => expect(row).toHaveTextContent('Grace'));
    expect(row).toHaveTextContent('Amen 🙏');
    expect(within(row).getByAltText('Buea Group')).toHaveAttribute('src', '/api/group-photos/g1?v=1');
    expect(within(row).getByLabelText('2 new messages')).toBeInTheDocument();
  });
});

describe('Admin: group picture and purpose', () => {
  it('saves the purpose in English and French', async () => {
    mockFetch({
      'GET /api/admin/communities/g1/details': () => ({ body: { photoUrl: null, aboutEn: 'Old', aboutFr: null } }),
      'PATCH /api/admin/communities/g1/about': () => ({ body: { aboutEn: 'New purpose', aboutFr: 'Nouveau but' } }),
    });
    render(<GroupDetailsEditor communityId="g1" communityName="Buea Group" />);
    const en = await screen.findByLabelText('Purpose / vision (English)');
    await waitFor(() => expect(en).toHaveValue('Old'));
    fireEvent.change(en, { target: { value: 'New purpose' } });
    fireEvent.change(screen.getByLabelText('Purpose / vision (French)'), { target: { value: 'Nouveau but' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ aboutEn: 'New purpose', aboutFr: 'Nouveau but' });
  });
});
