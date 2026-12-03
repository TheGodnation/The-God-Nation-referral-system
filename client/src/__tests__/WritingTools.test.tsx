import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

// The central admin's emergency writing tools (3 December 2026): one-tap "Stop writing", and who can write in a group.
const auth = vi.hoisted(() => ({ member: { id: 'p-admin', isCentralAdmin: true } as Record<string, unknown> }));
vi.mock('../lib/MemberAuthContext', async (orig) => ({ ...(await orig<object>()), useMemberAuth: () => ({ member: auth.member, refresh: vi.fn() }) }));

import { MemberGroupChatPage } from '../pages/MemberGroupChatPage';
import { MemberGroupInfoPage } from '../pages/MemberGroupInfoPage';
import { SanctionsPanel } from '../components/admin/SanctionsPanel';
import { MutedBanner } from '../components/chat/MutedBanner';

const calls: { url: string; method: string; body: any }[] = [];
function mockFetch(routes: Record<string, (body: any) => { status?: number; body: unknown }>) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      const key = Object.keys(routes).sort((a, b) => b.length - a.length).find((k) => {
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
  auth.member = { id: 'p-admin', isCentralAdmin: true };
});

const G = 'g1';
const now = new Date().toISOString();
const messages = [{ id: 'm1', senderName: 'Ada Nkem', senderPhotoUrl: null, senderPersonId: 'p-ada', isOwn: false, body: 'Disturbing text', createdAt: now, deleted: false, attachments: [], replyTo: null, reactions: [] }];

function routes(conversation: Record<string, unknown>, extra: Record<string, (body: any) => { status?: number; body: unknown }> = {}) {
  return {
    'GET /api/member/me/community-memberships': () => ({ body: { items: [{ communityId: G, communityName: 'Headquarters', status: 'ACTIVE' }] } }),
    [`GET /api/communities/${G}/conversation/messages`]: () => ({ body: { items: messages, hasMore: false, unreadCount: 0, isAdministrator: false, canPost: true, postingPolicy: 'EVERYONE', ...conversation } }),
    ...extra,
  };
}
function renderChat() {
  return render(
    <MemoryRouter initialEntries={[`/member/chats/group/${G}`]}>
      <Routes>
        <Route path="/member/chats/group/:communityId" element={<MemberGroupChatPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('the central admin in a group', () => {
  it('stops someone from writing with one tap on their message, no reason asked', async () => {
    mockFetch(routes({ stoppedPeople: [] }, { [`POST /api/communities/${G}/conversation/stop-writing`]: () => ({ body: { ok: true } }) }));
    renderChat();
    fireEvent.contextMenu(await screen.findByText('Disturbing text'));
    fireEvent.click(await screen.findByTestId('menu-stop-writing'));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/stop-writing'))?.body).toEqual({ personId: 'p-ada' }));
  });

  it('sees who is stopped (🚫) and allows them again; the chat shows no switch, only a reminder while writing is restricted', async () => {
    mockFetch(
      routes(
        { stoppedPeople: [{ personId: 'p-ada', name: 'Ada Nkem' }], postingPolicy: 'VOICE_ONLY' },
        { [`POST /api/communities/${G}/conversation/allow-writing`]: () => ({ body: { ok: true } }) },
      ),
    );
    renderChat();
    const list = await screen.findByTestId('stopped-list');
    expect(list).toHaveTextContent('🚫 1 person stopped from writing here:');
    fireEvent.click(within(list).getByTestId('allow-p-ada'));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/allow-writing'))?.body).toEqual({ personId: 'p-ada' }));
    expect(screen.queryByTestId('writing-controls')).toBeNull();
    expect(screen.getByTestId('writing-policy-note')).toHaveTextContent('🎙️ Voice notes only · change in group info');
    expect(screen.getByTestId('writing-policy-note')).toHaveAttribute('href', `/member/chats/group/${G}/info`);
  });

  it('nothing sits above the message box when everyone can write and nobody is stopped', async () => {
    mockFetch(routes({ stoppedPeople: [] }));
    renderChat();
    await screen.findByText('Disturbing text');
    expect(screen.queryByTestId('writing-bar')).toBeNull();
  });

  it('chooses who can write on the group info page', async () => {
    mockFetch({
      [`GET /api/communities/${G}/conversation/members`]: () => ({ body: { members: [] } }),
      [`GET /api/communities/${G}/conversation`]: () => ({ body: { name: 'Headquarters', canManage: true, postingPolicy: 'EVERYONE' } }),
      [`PUT /api/communities/${G}/conversation/posting-policy`]: () => ({ body: { ok: true } }),
      'GET /api/': () => ({ body: {} }),
    });
    render(
      <MemoryRouter initialEntries={[`/member/chats/group/${G}/info`]}>
        <Routes>
          <Route path="/member/chats/group/:communityId/info" element={<MemberGroupInfoPage />} />
        </Routes>
      </MemoryRouter>,
    );
    const controls = await screen.findByTestId('writing-controls');
    expect(controls).toHaveTextContent('Who can write:');
    expect(within(controls).getByTestId('policy-EVERYONE')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(controls).getByTestId('policy-ADMIN_ONLY'));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ policy: 'ADMIN_ONLY' }));
    await waitFor(() => expect(within(controls).getByTestId('policy-ADMIN_ONLY')).toHaveAttribute('aria-pressed', 'true'));
  });
});

describe('members in a group', () => {
  it('see "only the central admin can post" with the reactions they can use, and no tools', async () => {
    auth.member = { id: 'p-ada', isCentralAdmin: false };
    mockFetch(routes({ canPost: false, postingPolicy: 'ADMIN_ONLY' }));
    renderChat();
    const note = await screen.findByTestId('admin-only-note');
    expect(note).toHaveTextContent('Only the central admin can post for now. You can react with:');
    expect(note).toHaveTextContent('👍 ❤️ 😂 😮 😢 🙏');
    expect(screen.queryByTestId('writing-controls')).toBeNull();
    expect(screen.queryByLabelText('Message')).toBeNull();
  });

  it('can only send voice notes when the group is on voice notes only', async () => {
    auth.member = { id: 'p-ada', isCentralAdmin: false };
    mockFetch(routes({ postingPolicy: 'VOICE_ONLY' }));
    renderChat();
    expect(await screen.findByTestId('voice-only-note')).toHaveTextContent('Only voice notes for now');
    expect(screen.queryByLabelText('Message')).toBeNull();
    expect(screen.getByRole('button', { name: /Tap to record a voice note/ })).toBeInTheDocument();
  });

  it('a stopped person only reads "Writing is closed for you for now." (no reason, no date, no excuse button)', () => {
    render(<MutedBanner mute={{ id: 's1', silent: true }} onChanged={vi.fn()} />);
    expect(screen.getByTestId('writing-closed')).toHaveTextContent('Writing is closed for you for now.');
    expect(screen.queryByText(/Reason/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ask for excuse' })).toBeNull();
  });
});

describe('Sanctions list', () => {
  it('shows a stop as "Stopped from writing" with a way to lift it', async () => {
    const B = '/api/member/sanctions';
    mockFetch({
      [`GET ${B}/overview`]: () => ({ body: { durations: [3, 7, 15, 30], isCentralAdmin: true, removalRequests: [], sanctions: [{ id: 's1', personId: 'p1', personName: 'Ada Nkem', communityId: 'a1', assemblyName: 'Headquarters', reason: '', days: 0, endsAt: '2100-01-01T00:00:00Z', byRole: 'ADMIN', byName: '', status: 'ACTIVE', excuseMessage: null, canLift: true, silent: true }] } }),
      [`GET ${B}/assemblies`]: () => ({ body: { items: [] } }),
    });
    render(<SanctionsPanel base={B} />);
    const row = await screen.findByTestId('sanction-row');
    expect(within(row).getByTestId('sanction-stopped')).toHaveTextContent('Stopped from writing');
    expect(within(row).queryByText(/2100/)).toBeNull();
    expect(within(row).getByRole('button', { name: 'Allow writing' })).toBeInTheDocument();
  });
});
