import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { MemberGroupChatPage } from '../pages/MemberGroupChatPage';
import { MemberChatsPage } from '../pages/MemberChatsPage';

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

const G = 'g1';
const now = new Date().toISOString();

const messages = [
  {
    id: 'm1',
    senderName: 'Ada Nkem',
    senderPhotoUrl: null,
    senderPersonId: 'p-ada',
    isOwn: false,
    body: 'Who is coming on Sunday?',
    createdAt: now,
    deleted: false,
    attachments: [],
    replyTo: null,
    reactions: [{ emoji: '🙏', count: 2, mine: true }],
  },
  {
    id: 'm2',
    senderName: 'Me Myself',
    isOwn: true,
    body: 'I am coming',
    createdAt: now,
    deleted: false,
    attachments: [],
    replyTo: { id: 'm1', senderName: 'Ada Nkem', body: 'Who is coming on Sunday?', deleted: false, attachmentMimeType: null },
    reactions: [],
  },
  {
    id: 'm3',
    senderName: 'Ben Tabe',
    isOwn: false,
    body: null,
    createdAt: now,
    deleted: false,
    attachments: [{ id: 'a1', originalFilename: 'voice-note.webm', mimeType: 'audio/webm', byteSize: 4000 }],
    replyTo: null,
    reactions: [],
  },
];

function baseRoutes(extra: Record<string, (body: any) => { status?: number; body: unknown }> = {}) {
  return {
    'GET /api/member/me/community-memberships': () => ({ body: { items: [{ communityId: G, communityName: 'Buea Group', status: 'ACTIVE' }] } }),
    [`GET /api/communities/${G}/conversation/messages`]: () => ({
      body: { items: messages, hasMore: false, unreadCount: 0, isAdministrator: false, canPost: true },
    }),
    [`GET /api/communities/${G}/conversation/messages/m3/attachments/a1/download-url`]: () => ({ body: { url: 'https://files.example/voice.webm' } }),
    ...extra,
  };
}

function renderChat() {
  return render(
    <MemoryRouter initialEntries={[`/member/chats/group/${G}`]}>
      <Routes>
        <Route path="/member/chats/group/:communityId" element={<MemberGroupChatPage />} />
        <Route path="/member/chats" element={<p>Chats list</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('WhatsApp-style group chat', () => {
  it('shows the leaders and members as a line of faces under the name, and a leader speaks with a gold "★ Leader"', async () => {
    mockFetch(
      baseRoutes({
        [`GET /api/communities/${G}/conversation/messages`]: () => ({
          body: { items: [{ ...messages[0], senderLeader: true }, messages[1]], hasMore: false, unreadCount: 0, isAdministrator: false, canPost: true },
        }),
        [`GET /api/communities/${G}/conversation/members`]: () => ({
          body: {
            members: [
              { personId: 'p-ada', name: 'Ada Nkem', photoUrl: null, isLeader: true, isYou: false, online: true },
              { personId: 'p2', name: 'Ben Tabe', photoUrl: null, isLeader: false, isYou: false, online: true },
              { personId: 'p3', name: 'Carl Eko', photoUrl: null, isLeader: false, isYou: false, online: false },
              { personId: 'p4', name: 'Dora Ayuk', photoUrl: null, isLeader: false, isYou: false, online: false },
              { personId: 'p5', name: 'Eve Mbah', photoUrl: null, isLeader: false, isYou: false, online: false },
              { personId: 'me', name: 'Me Myself', photoUrl: null, isLeader: false, isYou: true, online: true },
            ],
          },
        }),
      }),
    );
    renderChat();
    const strip = await screen.findByTestId('group-people-strip');
    expect(strip).toHaveAttribute('href', `/member/chats/group/${G}/info`);
    expect(within(within(strip).getByTestId('strip-leaders')).getByLabelText('Ada Nkem')).toBeInTheDocument();
    // 1 leader + 3 member faces shown, so "+2" for the rest (6 people in all), and "Everyone ›".
    expect(within(strip).getByText('+2')).toBeInTheDocument();
    expect(within(strip).getByText('Everyone ›')).toBeInTheDocument();
    await screen.findAllByText('Who is coming on Sunday?');
    const bubble = screen.getAllByText('Who is coming on Sunday?').map((el) => el.closest('[data-leader]')).find(Boolean);
    expect(bubble).toHaveAttribute('data-leader', 'true');
    expect(within(bubble as HTMLElement).getByText('★ Leader')).toBeInTheDocument();
    // My own message never carries it.
    expect(screen.getByText('I am coming').closest('[data-leader]')).toBeNull();
  });

  it('shows a thin gold line for an unread private message from the National Coordinator, linking to it', async () => {
    mockFetch(
      baseRoutes({
        'GET /api/private-messages/conversations': () => ({
          body: { items: [{ id: 'pc1', otherPartyType: 'MEMBER', otherPartyName: 'Evangelist Stanley', otherPartyBadge: 'NATIONAL_COORDINATOR', otherPartyPhotoUrl: null, unreadCount: 1, lastMessage: null }] },
        }),
      }),
    );
    renderChat();
    const bar = await screen.findByTestId('founder-bar');
    expect(bar).toHaveAttribute('href', '/member/chats/private/pc1');
    expect(bar).toHaveTextContent('Message from Evangelist Stanley');
    expect(bar).toHaveTextContent('1 new private message');
  });

  it('shows the parts of a teaching in order: the first with the title, the next as a continuation, the reader\'s language first and the other labelled', async () => {
    const part = (n: number, running: boolean) => ({
      ...messages[0],
      id: `sp${n}`,
      senderName: 'Evangelist Stanley',
      senderPersonId: 'p-stan',
      body: null,
      attachments: [
        { id: `a${n}en`, originalFilename: 'e.webm', mimeType: 'audio/webm', byteSize: 4000, language: 'en' },
        { id: `a${n}fr`, originalFilename: 'f.webm', mimeType: 'audio/webm', byteSize: 4000, language: 'fr' },
      ],
      series: { id: 's1', title: 'The foundation', part: n, running },
    });
    mockFetch(
      baseRoutes({
        [`GET /api/communities/${G}/conversation/messages`]: () => ({ body: { items: [part(1, true), part(2, true)], hasMore: false, unreadCount: 0, isAdministrator: false, canPost: true } }),
      }),
    );
    renderChat();
    const headers = await screen.findAllByTestId('series-header');
    expect(headers).toHaveLength(2);
    expect(headers[0]).toHaveTextContent('TEACHING');
    expect(headers[0]).toHaveTextContent('The foundation');
    expect(headers[0]).toHaveTextContent('Evangelist Stanley is teaching');
    expect(headers[1]).toHaveTextContent('CONTINUATION · PART 2');
    // The English reader hears English first; the French one is labelled "French version".
    expect(screen.getAllByText(/The teaching in English/).length).toBe(2);
    expect(screen.getAllByText(/French version/).length).toBe(2);
    // To save data: the reader's own language comes down by itself; the other language only when it is tapped.
    expect(screen.getAllByRole('button', { name: /^Download voice message/i })).toHaveLength(2);
    expect(screen.getAllByText(/^⬇/).length).toBe(2);
    // Nothing says it was recorded or scheduled, and no countdown.
    expect(screen.queryByText(/scheduled|recorded|next part in/i)).toBeNull();
  });

  it('a teaching with no topic shows no title line, only the teaching and the part', async () => {
    const part = (n: number) => ({
      ...messages[0],
      id: `np${n}`,
      senderName: 'Evangelist Stanley',
      senderPersonId: 'p-stan',
      body: null,
      attachments: [{ id: `n${n}en`, originalFilename: 'e.webm', mimeType: 'audio/webm', byteSize: 4000, language: 'en' }],
      series: { id: 's2', title: '', part: n, running: false },
    });
    mockFetch(
      baseRoutes({
        [`GET /api/communities/${G}/conversation/messages`]: () => ({ body: { items: [part(1), part(2)], hasMore: false, unreadCount: 0, isAdministrator: false, canPost: true } }),
      }),
    );
    renderChat();
    const headers = await screen.findAllByTestId('series-header');
    expect(headers[0]).toHaveTextContent(/^TEACHING$/);
    expect(headers[1]).toHaveTextContent(/^CONTINUATION · PART 2$/);
  });

  it('shows no gold line when the message has been read', async () => {
    mockFetch(
      baseRoutes({
        'GET /api/private-messages/conversations': () => ({
          body: { items: [{ id: 'pc1', otherPartyType: 'MEMBER', otherPartyName: 'Evangelist Stanley', otherPartyBadge: 'NATIONAL_COORDINATOR', unreadCount: 0, lastMessage: null }] },
        }),
      }),
    );
    renderChat();
    await screen.findAllByText('Who is coming on Sunday?');
    expect(screen.queryByTestId('founder-bar')).toBeNull();
  });

  it('shows bubbles with names, a reply quote, reactions and a voice note', async () => {
    mockFetch(baseRoutes());
    renderChat();
    expect(await screen.findByText('I am coming')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Buea Group' })).toBeInTheDocument();
    expect(screen.getAllByText('Ada Nkem').length).toBeGreaterThan(0);
    expect(screen.getByText('Ben Tabe')).toBeInTheDocument();
    // Reply quote inside my bubble shows the original text again.
    expect(screen.getAllByText('Who is coming on Sunday?')).toHaveLength(2);
    expect(screen.getByRole('button', { name: '🙏 2' })).toHaveAttribute('aria-pressed', 'true');
    // The WhatsApp-style voice note: sender photo, play button, waveform —
    // backed by a hidden <audio> element once the signed URL resolves.
    await waitFor(() => expect(document.querySelector('audio')).toHaveAttribute('src', 'https://files.example/voice.webm'));
    expect(screen.getByRole('button', { name: 'Play voice message' })).toBeInTheDocument();
    // Empty message box -> microphone button, like WhatsApp.
    expect(screen.getByRole('button', { name: /Tap to record a voice note/ })).toBeInTheDocument();
  });

  it('does not crash when the reply has no list of messages (an odd or half-loaded answer): the page stays up', async () => {
    mockFetch(baseRoutes({ [`GET /api/communities/${G}/conversation/messages`]: () => ({ body: { hasMore: false, unreadCount: 0, canPost: true } }) }));
    renderChat();
    expect(await screen.findByRole('heading', { name: 'Buea Group' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tap to record a voice note/ })).toBeInTheDocument();
  });

  it('shows a welcome line with the name when someone joins (a link to their profile), and a count when many join together', async () => {
    const joinedMessages = [
      ...messages,
      { id: 'j1', kind: 'JOINED', senderName: 'Chantal Mbah', senderPersonId: 'p-chantal', isOwn: false, body: null, createdAt: now, deleted: false, attachments: [] },
      { id: 'j2', kind: 'JOINED', senderName: 'Paul Eto', senderPersonId: 'p-paul', isOwn: false, body: '42', createdAt: now, deleted: false, attachments: [] },
    ];
    mockFetch(
      baseRoutes({
        [`GET /api/communities/${G}/conversation/messages`]: () => ({ body: { items: joinedMessages, hasMore: false, unreadCount: 0, isAdministrator: false, canPost: true } }),
      }),
    );
    renderChat();
    const line = await screen.findByTestId('joined-j1');
    expect(within(line).getByRole('link', { name: 'Chantal Mbah' })).toHaveAttribute('href', '/member/people/p-chantal');
    expect(line.textContent).toContain('has just joined us. Welcome them!');
    expect(screen.getByTestId('joined-j2').textContent).toContain('42 people have just joined us');
    // It is a line, not a chat bubble: nothing to reply to or react on.
    expect(screen.queryByText('Paul Eto')).not.toBeInTheDocument();
  });

  it('shows a translated message with the original one tap away', async () => {
    const translatedMessages = messages.map((m) =>
      m.id === 'm1' ? { ...m, translation: { sourceLanguage: 'fr' as const, translatedBody: 'Who is coming on Sunday? (EN)' } } : m,
    );
    mockFetch(
      baseRoutes({
        [`GET /api/communities/${G}/conversation/messages`]: () => ({
          body: { items: translatedMessages, hasMore: false, unreadCount: 0, isAdministrator: false, canPost: true },
        }),
      }),
    );
    renderChat();
    expect(await screen.findByText('Who is coming on Sunday? (EN)')).toBeInTheDocument();
    expect(screen.getByText('Translated from Français')).toBeInTheDocument();
    // "Who is coming on Sunday?" (untranslated) still appears once, in m2's
    // reply-quote preview of m1 — that preview always shows the real
    // original body, never a translation. The main bubble itself must not
    // also be showing it.
    expect(screen.getAllByText('Who is coming on Sunday?')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Show original' }));
    expect(screen.getAllByText('Who is coming on Sunday?')).toHaveLength(2);
    expect(screen.queryByText('Who is coming on Sunday? (EN)')).not.toBeInTheDocument();
  });

  it('shows a voice note\'s translated transcript, with the original transcript one tap away', async () => {
    const transcribedMessages = messages.map((m) =>
      m.id === 'm3'
        ? { ...m, transcript: { sourceLanguage: 'fr' as const, text: 'Please pray for the sick', translated: true, original: 'Priez pour les malades' } }
        : m,
    );
    mockFetch(
      baseRoutes({
        [`GET /api/communities/${G}/conversation/messages`]: () => ({
          body: { items: transcribedMessages, hasMore: false, unreadCount: 0, isAdministrator: false, canPost: true },
        }),
      }),
    );
    renderChat();
    expect(await screen.findByText('Transcript')).toBeInTheDocument();
    expect(screen.getByText('Please pray for the sick')).toBeInTheDocument();
    expect(screen.getByText('Translated from Français')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show original transcript' }));
    expect(screen.getByText('Priez pour les malades')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show translated transcript' })).toBeInTheDocument();
  });

  it('tapping a sender\'s name or photo in the chat opens their profile', async () => {
    mockFetch(baseRoutes());
    renderChat();
    await screen.findByText('I am coming');
    const nameLinks = screen.getAllByRole('link', { name: 'Ada Nkem' });
    for (const link of nameLinks) expect(link).toHaveAttribute('href', '/member/people/p-ada');
    // Ben Tabe's message has no senderPersonId in this fixture, so his name
    // stays plain text, never a broken/empty link.
    expect(screen.queryByRole('link', { name: 'Ben Tabe' })).not.toBeInTheDocument();
  });

  it('tapping the reactions shows who reacted; tapping "You" removes mine', async () => {
    mockFetch(
      baseRoutes({
        [`GET /api/communities/${G}/conversation/messages/m1/reactions`]: () => ({
          body: {
            total: 2,
            items: [
              { personId: 'me', name: 'Me', photoUrl: null, reaction: '🙏', isMe: true },
              { personId: 'p2', name: 'Grace Mbah', photoUrl: null, reaction: '🙏', isMe: false },
            ],
            reactions: [{ emoji: '🙏', count: 2, mine: true }],
          },
        }),
        [`DELETE /api/communities/${G}/conversation/messages/m1/reaction`]: () => ({ body: { reactions: [{ emoji: '🙏', count: 1, mine: false }] } }),
      }),
    );
    renderChat();
    fireEvent.click(await screen.findByRole('button', { name: '🙏 2' }));
    const sheet = await screen.findByRole('dialog', { name: 'Reactions' });
    expect(await within(sheet).findByText('Grace Mbah')).toBeInTheDocument();
    expect(within(sheet).getByRole('tab', { name: 'All 2' })).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    fireEvent.click(within(sheet).getByRole('button', { name: /You.*Tap to remove/ }));
    expect(await screen.findByRole('button', { name: '🙏 1' })).toHaveAttribute('aria-pressed', 'false');
    expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/m1/reaction'))).toBe(true);
  });

  it('react from the options sheet', async () => {
    mockFetch(
      baseRoutes({
        [`PUT /api/communities/${G}/conversation/messages/m2/reaction`]: () => ({ body: { reactions: [{ emoji: '❤️', count: 1, mine: true }] } }),
      }),
    );
    renderChat();
    await screen.findByText('I am coming');
    fireEvent.contextMenu(screen.getByText('I am coming'));
    const sheet = await screen.findByRole('dialog', { name: 'Message options' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'React with ❤️' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ emoji: '❤️' }));
    expect(await screen.findByRole('button', { name: '❤️ 1' })).toBeInTheDocument();
  });

  it('reply to a message, then send', async () => {
    mockFetch(
      baseRoutes({
        [`POST /api/communities/${G}/conversation/messages`]: () => ({ status: 201, body: { id: 'm4' } }),
      }),
    );
    renderChat();
    await screen.findByText('I am coming');
    fireEvent.contextMenu(screen.getAllByText('Who is coming on Sunday?')[0]);
    const sheet = await screen.findByRole('dialog', { name: 'Message options' });
    fireEvent.click(within(sheet).getByRole('button', { name: /Reply/ }));
    expect(screen.getByText('Replying to Ada Nkem')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Me too!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => {
      const sent = calls.find((c) => c.method === 'POST' && c.url.endsWith('/conversation/messages'));
      expect(sent?.body).toEqual({ body: 'Me too!', replyToMessageId: 'm1', clientId: expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/) });
    });
    await waitFor(() => expect(screen.queryByText('Replying to Ada Nkem')).not.toBeInTheDocument());
  });

  it('replaces the message box with the mute notice (reason, end date, ask for excuse) while muted', async () => {
    mockFetch(
      baseRoutes({
        [`GET /api/communities/${G}/conversation/messages`]: () => ({
          body: { items: messages, hasMore: false, unreadCount: 0, isAdministrator: false, canPost: false, mute: { id: 's1', reason: 'Too many links', endsAt: new Date(Date.now() + 3 * 86400000).toISOString(), excuseSent: false } },
        }),
      }),
    );
    renderChat();
    await screen.findByText('I am coming');
    const banner = await screen.findByTestId('muted-banner');
    expect(within(banner).getByText(/Reason: Too many links/)).toBeInTheDocument();
    expect(within(banner).getByRole('button', { name: 'Ask for excuse' })).toBeInTheDocument();
    expect(screen.queryByTestId('chat-gallery-input')).toBeNull();
  });

  it('says clearly when photos and voice notes are switched off', async () => {
    mockFetch(
      baseRoutes({
        [`POST /api/communities/${G}/attachments/authorize`]: () => ({ status: 503, body: { error: 'Attachments are not available right now.' } }),
      }),
    );
    renderChat();
    await screen.findByText('I am coming');
    const file = new File(['x'], 'pic.png', { type: 'image/png' });
    fireEvent.change(screen.getByTestId('chat-gallery-input'), { target: { files: [file] } });
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Send photos' })).getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Photos, voice notes and videos can't be sent yet");
  });
});

describe('Chats list', () => {
  it('shows each group as a row that opens the chat, with the unread count', async () => {
    mockFetch({
      'GET /api/member/me/community-memberships': () => ({ body: { items: [{ communityId: G, communityName: 'Buea Group', status: 'ACTIVE' }] } }),
      [`GET /api/communities/${G}/conversation`]: () => ({ body: { unreadCount: 3 } }),
    });
    render(
      <MemoryRouter>
        <MemberChatsPage />
      </MemoryRouter>,
    );
    const link = await screen.findByRole('link', { name: /Buea Group/ });
    expect(link).toHaveAttribute('href', `/member/chats/group/${G}`);
    expect(await within(link).findByLabelText('3 new messages')).toBeInTheDocument();
    // The Assemblies tab carries the total too.
    expect(await screen.findAllByLabelText('3 new messages')).toHaveLength(2);
  });
});
