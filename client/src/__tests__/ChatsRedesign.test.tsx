import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MemberAuthProvider } from '../lib/MemberAuthContext';
import { MemberChatsPage } from '../pages/MemberChatsPage';

// The redesigned Chats page: a welcome banner, group cards (a tag, faces of people inside, the latest message as a speech
// bubble, "Open chat"), the "you are a member / say hi" card for a new member, a gold card for someone in no assembly, and a
// way to find people for private messages.
const json = (body: unknown, status = 200) => Promise.resolve({ ok: status < 300, status, headers: { get: () => 'application/json' }, json: async () => body });

interface Setup {
  daysAgo?: number;
  memberships?: unknown[];
  group?: Record<string, unknown>;
  privateItems?: unknown[];
  onPost?: (url: string) => void;
  moments?: unknown[];
  unreadBy?: Record<string, number>;
}

function stub({ daysAgo = 200, memberships, group = {}, privateItems = [], onPost, moments = [], unreadBy }: Setup = {}) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        onPost?.(url);
        if (url.includes('/api/member/contact/leadership-chat')) return json({ conversationId: 'lead1' });
        return json({});
      }
      if (url.includes('/api/member/auth/me')) {
        return json({ member: { name: 'Grace Mbah', email: 'g@x.com', preferredLanguage: 'en', profileComplete: true, termsAccepted: true, personId: 'p1', joinedAt: new Date(Date.now() - daysAgo * 86400000).toISOString() } });
      }
      if (url.includes('/api/settings/public')) return json({ content: {} });
      if (url.includes('/api/moments')) return json({ items: moments });
      if (url.includes('/community-memberships')) return json({ items: memberships ?? [{ communityId: 'hq', communityName: 'Headquarters', status: 'ACTIVE', generation: 0 }] });
      if (url.includes('/api/private-messages/conversations')) return json({ items: privateItems });
      if (url.includes('/conversation')) {
        const id = /communities\/([^/]+)\/conversation/.exec(url)?.[1];
        return json({ unreadCount: 0, ...group, ...(unreadBy && id ? { unreadCount: unreadBy[id] ?? 0 } : {}) });
      }
      return json({ items: [], unreadCount: 0, count: 0 });
    }),
  );
}

const open = () =>
  render(
    <MemoryRouter initialEntries={['/member/chats']}>
      <MemberAuthProvider>
        <Routes>
          <Route path="/member/chats" element={<MemberChatsPage />} />
          <Route path="/member/chats/private/:id" element={<p>PRIVATE CHAT OPENED</p>} />
          <Route path="/member/people" element={<p>PEOPLE PAGE</p>} />
        </Routes>
      </MemberAuthProvider>
    </MemoryRouter>,
  );

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

const faces = [
  { personId: 'f1', name: 'Ada Obi', photoUrl: '/api/profile-photos/f1' },
  { personId: 'f2', name: 'Ben Tabe', photoUrl: '/api/profile-photos/f2' },
];

describe('Chats page banner', () => {
  it('greets a member by first name and says how big the family is (Headquarters member count)', async () => {
    stub({ group: { memberCount: 1245 } });
    open();
    // The greeting shows first, the name as soon as the member is known.
    await waitFor(() => expect(screen.getByTestId('chats-greeting')).toHaveTextContent(/^Good (morning|afternoon|evening), Grace$/));
    await waitFor(() => expect(screen.getByTestId('chats-hero')).toHaveTextContent('You are part of a kingdom family, where we learn, pray, and propagate the Gospel of the Kingdom together.'));
  });

  it('welcomes a member who joined recently', async () => {
    stub({ daysAgo: 2, group: { memberCount: 90 } });
    open();
    expect(await screen.findByTestId('chats-greeting')).toHaveTextContent('Welcome, Grace');
    await waitFor(() => expect(screen.getByTestId('chats-hero')).toHaveTextContent('Say hi'));
  });
});

describe('Group cards', () => {
  it('shows the group tag, faces and member count, the latest message as a bubble with who said it, and Open chat', async () => {
    stub({
      group: {
        name: 'Headquarters',
        unreadCount: 3,
        memberCount: 1245,
        faces,
        lastMessage: { senderName: 'Evangelist Stanley', isOwn: false, body: "Today's teaching is ready", deleted: false, attachmentMimeType: null, createdAt: new Date().toISOString() },
      },
    });
    open();
    const card = await screen.findByTestId('group-card');
    expect(card).toHaveTextContent('GROUP · Discussion, prayer, fellowship');
    await waitFor(() => expect(within(card).getByTestId('group-faces')).toHaveTextContent('1,245 members in this assembly'));
    expect(within(card).getByTestId('group-faces')).toHaveTextContent('+1.2K');
    expect(within(card).getByTestId('chat-bubble')).toHaveTextContent('Evangelist');
    expect(within(card).getByTestId('chat-bubble')).toHaveTextContent("Today's teaching is ready");
    // The latest message is one line (cut with … when it is long).
    expect(within(card).getByTestId('bubble-text')).toHaveClass('truncate');
    expect(within(card).getByTestId('card-unread')).toHaveTextContent('3 new');
    expect(within(card).getByLabelText('3 new messages')).toBeInTheDocument();
    // No "Latest message" caption: the message and the button share one line.
    expect(card).not.toHaveTextContent(/latest message/i);
    // The button says just Open (with the chat bubble).
    expect(within(card).getByText('Open')).toBeInTheDocument();
  });

  it('shows no new-messages pill when there are none, and invites the first hello when the group is empty', async () => {
    stub({ group: { name: 'Headquarters', unreadCount: 0, memberCount: 5, faces: [] } });
    open();
    const card = await screen.findByTestId('group-card');
    await waitFor(() => expect(card).toHaveTextContent('Be the first to say hi'));
    expect(within(card).queryByTestId('card-unread')).toBeNull();
  });

  it('a new member who has not agreed yet sees "You are a member" and a big "say hi" button', async () => {
    stub({ group: { name: 'Headquarters', agreementRequired: true, memberCount: 50, faces } });
    open();
    const card = await screen.findByTestId('group-card');
    await waitFor(() => expect(card).toHaveTextContent('YOU ARE A MEMBER'));
    expect(card).toHaveTextContent('People are on the other side, ready to meet you.');
    expect(card).toHaveTextContent('Tap to say hi to the community');
    expect(within(card).queryByText('Open')).toBeNull();
  });

  it('a card opens its group chat', async () => {
    stub({ group: { name: 'Headquarters' } });
    open();
    const card = await screen.findByTestId('group-card');
    expect(card).toHaveAttribute('href', '/member/chats/group/hq');
  });
});

describe('A member who is in no assembly', () => {
  it('sees a gold card explaining what an assembly is, and a button that opens a chat with the leadership team', async () => {
    const posts: string[] = [];
    stub({ memberships: [], onPost: (u) => posts.push(u) });
    open();
    const card = await screen.findByTestId('not-in-assembly');
    expect(card).toHaveTextContent('NOT IN AN ASSEMBLY YET');
    expect(card).toHaveTextContent('Message the leadership team and they will place you.');
    fireEvent.click(screen.getByTestId('not-in-assembly-button'));
    expect(await screen.findByText('PRIVATE CHAT OPENED')).toBeInTheDocument();
    expect(posts.some((u) => u.includes('/api/member/contact/leadership-chat'))).toBe(true);
  });

  it('is not shown to someone who is in an assembly', async () => {
    stub();
    open();
    await screen.findByTestId('group-card');
    expect(screen.queryByTestId('not-in-assembly')).toBeNull();
  });
});

describe('Private messages', () => {
  it('with none yet: a dashed box explains them and "Find people" goes to the People page', async () => {
    stub({ privateItems: [] });
    open();
    const box = await screen.findByTestId('private-empty-hint');
    expect(box).toHaveTextContent('Talk to someone privately');
    fireEvent.click(screen.getByTestId('find-people'));
    expect(await screen.findByText('PEOPLE PAGE')).toBeInTheDocument();
  });

  it('with some: each is a card marked private, with the latest message, and a slim "Find people" link stays under them', async () => {
    stub({
      privateItems: [
        { id: 'c1', createdAt: '2026-11-18T10:00:00Z', otherPartyType: 'MEMBER', otherPartyName: 'Mama Ngum', otherPartyPersonId: 'x', unreadCount: 2, lastMessage: { body: 'Thank you for the prayer', attachmentMimeType: null, isOwn: false, createdAt: '2026-11-18T10:00:00Z' } },
        { id: 'c2', createdAt: '2026-11-17T10:00:00Z', otherPartyType: 'CENTRAL_AUTHORITY', otherPartyName: null, unreadCount: 1, lastMessage: { body: 'Welcome to the family', attachmentMimeType: null, isOwn: false, createdAt: '2026-11-17T10:00:00Z' } },
      ],
    });
    open();
    const cards = await screen.findAllByTestId('private-card');
    expect(cards).toHaveLength(2);
    expect(cards[0]).not.toHaveTextContent('PRIVATE');
    expect(cards[0]).not.toHaveTextContent('only you two');
    expect(cards[0]).toHaveTextContent('Thank you for the prayer');
    // The last message sits under the name, with the button at its end, and the new-messages count stays.
    // Only the 3D chat bubble at the end, no words.
    expect(within(cards[0]).getByTestId('open-icon')).toHaveAccessibleName('Open');
    expect(cards[0]).not.toHaveTextContent('Open');
    // The message keeps its green line (bubble).
    expect(cards[0].querySelector('[data-testid="chat-bubble"]')).not.toBeNull();
    expect(cards[0].querySelector('[data-testid="card-unread"]')).not.toBeNull();
    expect(cards[1]).toHaveTextContent('FROM HEADQUARTERS');
    expect(screen.queryByTestId('private-empty-hint')).toBeNull();
    expect(screen.getByTestId('find-people')).toHaveAttribute('href', '/member/people');
  });
});

describe('The banner: online count, no photo strip', () => {
  it('has no photo strip: the assemblies follow the banner', async () => {
    stub({ moments: [{ id: 'm1', url: '/site/prayer-group.jpg', caption: 'Together in prayer' }] });
    open();
    await screen.findByTestId('group-card');
    expect(screen.queryByTestId('moments')).toBeNull();
  });

  it('shows how many people are online now, with faces, in the banner', async () => {
    stub({ group: { name: 'Headquarters', memberCount: 1245, onlineCount: 42, faces } });
    open();
    expect(await screen.findByTestId('online-now')).toHaveTextContent('42 online now');
    expect(screen.getByTestId('hero-people')).toBeInTheDocument();
  });

  it('shows no online line when nobody is online', async () => {
    stub({ group: { name: 'Headquarters', memberCount: 12, onlineCount: 0 } });
    open();
    await screen.findByTestId('group-card');
    await waitFor(() => expect(screen.getByTestId('chats-hero')).toHaveTextContent('kingdom family'));
    expect(screen.queryByTestId('online-now')).toBeNull();
  });
});

describe('First two assemblies, then the private messages', () => {
  const four = [
    { communityId: 'hq', communityName: 'Headquarters', status: 'ACTIVE', generation: 0 },
    { communityId: 'lt', communityName: 'Leadership Team', status: 'ACTIVE', generation: 1, isLeadershipTeam: true },
    { communityId: 'g2', communityName: 'Generation 2', status: 'ACTIVE', generation: 2 },
    { communityId: 'g3', communityName: 'Generation 3', status: 'ACTIVE', generation: 3 },
  ];

  it('shows the first two assemblies and folds the others behind one button that says how many', async () => {
    stub({ memberships: four });
    open();
    const btn = await screen.findByTestId('show-more-assemblies');
    expect(btn).toHaveTextContent('Show my other assemblies (2)');
    expect(screen.getByTestId('other-assemblies')).toHaveClass('hidden');
    fireEvent.click(btn);
    expect(screen.getByTestId('other-assemblies')).not.toHaveClass('hidden');
    expect(screen.queryByTestId('show-more-assemblies')).toBeNull();
  });

  it('has no fold button when there are two assemblies or fewer', async () => {
    stub({ memberships: four.slice(0, 2) });
    open();
    await screen.findAllByTestId('group-card');
    expect(screen.queryByTestId('show-more-assemblies')).toBeNull();
  });

  const five = [
    { communityId: 'hq', communityName: 'General Assembly', status: 'ACTIVE', generation: 0 },
    { communityId: 'yt', communityName: 'Youth Team', status: 'ACTIVE', generation: 2 },
    { communityId: 'ld', communityName: 'Leadership Development', status: 'ACTIVE', generation: 2 },
    { communityId: 'co', communityName: 'Coordination Team', status: 'ACTIVE', generation: 2 },
    { communityId: 'pr', communityName: 'Prayer Team', status: 'ACTIVE', generation: 2 },
  ];

  it('counts new messages in the folded assemblies on the fold button', async () => {
    stub({ memberships: four, group: { unreadCount: 2 } });
    open();
    const btn = await screen.findByTestId('show-more-assemblies');
    await waitFor(() => expect(within(btn).getByLabelText('4 new messages')).toBeInTheDocument());
  });

  it('puts the General Assembly, the Coordination team and Leadership development first, in that order', async () => {
    stub({ memberships: five });
    open();
    await screen.findAllByTestId('group-card');
    const names = screen.getAllByTestId('group-card').map((c) => c.textContent ?? '');
    expect(names[0]).toContain('General Assembly');
    expect(names[1]).toContain('Coordination Team');
    expect(names[2]).toContain('Leadership Development');
    // The two other groups wait behind the button.
    expect(screen.getByTestId('show-more-assemblies')).toHaveTextContent('Show my other assemblies (2)');
  });

  it('the groups inside the Headquarters are generation 0 too, yet the order stays Headquarters, Coordination team, Leadership development', async () => {
    stub({
      memberships: [
        { communityId: 'co', communityName: 'Coordination Team', status: 'ACTIVE', generation: 0 },
        { communityId: 'yt', communityName: 'Youth Team', status: 'ACTIVE', generation: 0 },
        { communityId: 'ld', communityName: 'Leadership Development', status: 'ACTIVE', generation: 0 },
        { communityId: 'hq', communityName: 'Headquarters Assembly', status: 'ACTIVE', generation: 0 },
      ],
    });
    open();
    await screen.findAllByTestId('group-card');
    const names = screen.getAllByTestId('group-card').map((c) => c.textContent ?? '');
    expect(names[0]).toContain('Headquarters Assembly');
    expect(names[1]).toContain('Coordination Team');
    expect(names[2]).toContain('Leadership Development');
    expect(names[3]).toContain('Youth Team');
    expect(screen.getByTestId('show-more-assemblies')).toHaveTextContent('Show my other assemblies (1)');
  });

  it('recognises the real name of the Headquarters group, "|| HQ ASSEMBLY ||", and puts it first', async () => {
    stub({
      memberships: [
        { communityId: 'ld', communityName: 'LEADERSHIP DEVELOPMENT', status: 'ACTIVE', generation: 0 },
        { communityId: 'yt', communityName: 'Youth Team', status: 'ACTIVE', generation: 0 },
        { communityId: 'co', communityName: 'COORDINATION TEAM', status: 'ACTIVE', generation: 0 },
        { communityId: 'hq', communityName: '|| HQ ASSEMBLY ||', status: 'ACTIVE', generation: 0 },
      ],
    });
    open();
    await screen.findAllByTestId('group-card');
    const names = screen.getAllByTestId('group-card').map((c) => c.textContent ?? '');
    expect(names[0]).toContain('HQ ASSEMBLY');
    expect(names[1]).toContain('COORDINATION TEAM');
    expect(names[2]).toContain('LEADERSHIP DEVELOPMENT');
  });

  it('with only two of them, the Assembly comes first and Leadership development second', async () => {
    stub({ memberships: [five[2], five[1], five[0]] });
    open();
    await screen.findAllByTestId('group-card');
    const names = screen.getAllByTestId('group-card').map((c) => c.textContent ?? '');
    expect(names[0]).toContain('General Assembly');
    expect(names[1]).toContain('Leadership Development');
  });

  it('names the folded groups that have new messages, and one tap opens that group', async () => {
    stub({ memberships: five, unreadBy: { pr: 3, yt: 1, co: 2 } });
    open();
    const card = await screen.findByTestId('hidden-new');
    const links = within(card).getAllByTestId('hidden-new-link');
    expect(links).toHaveLength(2);
    expect(card).toHaveTextContent('Prayer Team');
    expect(card).toHaveTextContent('Youth Team');
    // A visible important group (Coordination) is not listed there.
    expect(card).not.toHaveTextContent('Coordination Team');
    expect(links.find((l) => l.textContent?.includes('Prayer'))).toHaveAttribute('href', '/member/chats/group/pr');
  });

  it('shows no "new messages in" card when the folded groups have nothing new', async () => {
    stub({ memberships: five, unreadBy: { hq: 2, co: 1 } });
    open();
    await screen.findByTestId('show-more-assemblies');
    expect(screen.queryByTestId('hidden-new')).toBeNull();
  });

  it('lets the private chats flow: all of them show, newest first, with no "Show all" button', async () => {
    const mk = (i: number) => ({ id: `c${i}`, createdAt: `2026-11-1${i}T10:00:00Z`, otherPartyType: 'MEMBER', otherPartyName: `Friend ${i}`, otherPartyPersonId: `x${i}`, unreadCount: 0, lastMessage: { body: `hi ${i}`, attachmentMimeType: null, isOwn: false, createdAt: `2026-11-1${i}T10:00:00Z` } });
    stub({ privateItems: [mk(1), mk(2), mk(3), mk(4)] });
    open();
    expect(await screen.findAllByTestId('private-card')).toHaveLength(4);
    // Newest first: Friend 4, 3, 2, 1.
    expect(screen.getAllByTestId('private-card')[0]).toHaveTextContent('Friend 4');
    expect(screen.getAllByTestId('private-card')[3]).toHaveTextContent('Friend 1');
    expect(screen.queryByTestId('show-all-private')).toBeNull();
  });

  it('shows the first private message right after the two assemblies', async () => {
    stub({ memberships: four, privateItems: [{ id: 'w', createdAt: '2026-11-18T10:00:00Z', otherPartyType: 'CENTRAL_AUTHORITY', otherPartyName: null, unreadCount: 1, lastMessage: { body: 'Welcome', attachmentMimeType: null, isOwn: false, createdAt: '2026-11-18T10:00:00Z' } }] });
    open();
    await screen.findAllByTestId('private-card');
    const cards = screen.getAllByTestId('group-card');
    const priv = screen.getByTestId('private-card');
    // The first two group cards come before the first private message; the folded ones are hidden (and come first in the page only in the DOM, not on screen).
    expect(cards[0].compareDocumentPosition(priv) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(cards[1].compareDocumentPosition(priv) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("The founder's message sign and the jump buttons", () => {
  const hqChat = (unread: number) => ({ id: 'w1', createdAt: '2026-11-18T10:00:00Z', otherPartyType: 'CENTRAL_AUTHORITY', otherPartyName: null, unreadCount: unread, lastMessage: { body: 'Welcome to The God Nation family, we are glad you are here', attachmentMimeType: null, isOwn: false, createdAt: '2026-11-18T10:00:00Z' } });
  const coordinatorChat = (unread: number) => ({ ...hqChat(unread), id: 'c9', otherPartyType: 'MEMBER', otherPartyName: 'Evangelist Stanley A. Ndoh', otherPartyPersonId: 'f1', otherPartyBadge: 'NATIONAL_COORDINATOR' });

  it('an unread message from Headquarters shows a moving sign in the banner, linking to the message, and no card pushes the assemblies down', async () => {
    stub({ daysAgo: 2, privateItems: [hqChat(1)] });
    open();
    const link = await screen.findByTestId('founder-sign-link');
    expect(link).toHaveAttribute('href', '/member/chats/private/w1');
    expect(link).toHaveTextContent('Read');
    expect(screen.getByTestId('founder-sign-tip')).toHaveTextContent('Tap to read');
    // It sits inside the banner, in the faces row: no separate card above the assemblies any more.
    expect(screen.getByTestId('chats-hero')).toContainElement(screen.getByTestId('founder-sign'));
    expect(screen.queryByTestId('welcome-from-founder')).toBeNull();
  });

  it('also shows for a private message the National Coordinator sent as himself, and for members who are not new', async () => {
    stub({ daysAgo: 200, privateItems: [coordinatorChat(2)] });
    open();
    const link = await screen.findByTestId('founder-sign-link');
    expect(link).toHaveAttribute('href', '/member/chats/private/c9');
    expect(link).toHaveAccessibleName(/2 new message from Evangelist Stanley A\. Ndoh/);
  });

  it('is gone once the message has been read (no unread left)', async () => {
    stub({ daysAgo: 2, privateItems: [hqChat(0)] });
    open();
    await screen.findByTestId('private-card');
    expect(screen.queryByTestId('founder-sign')).toBeNull();
  });

  it('is not shown for an ordinary private chat', async () => {
    stub({ daysAgo: 2, privateItems: [{ ...hqChat(1), otherPartyType: 'MEMBER', otherPartyName: 'Mama Ngum', otherPartyPersonId: 'x' }] });
    open();
    await screen.findByTestId('private-card');
    expect(screen.queryByTestId('founder-sign')).toBeNull();
  });

  it('the button beside "My assemblies" scrolls to the private messages, and the one beside them scrolls back', async () => {
    const spy = vi.fn();
    Element.prototype.scrollIntoView = spy;
    stub({ privateItems: [hqChat(2)] });
    open();
    const toPrivate = await screen.findByTestId('jump-to-private');
    await waitFor(() => expect(toPrivate).toHaveTextContent('2'));
    fireEvent.click(toPrivate);
    expect(spy).toHaveBeenCalledTimes(1);
    expect((spy.mock.instances[0] as Element).id).toBe('private-section');
    fireEvent.click(screen.getByTestId('jump-to-assemblies'));
    expect((spy.mock.instances[1] as Element).id).toBe('assemblies-section');
  });
});
