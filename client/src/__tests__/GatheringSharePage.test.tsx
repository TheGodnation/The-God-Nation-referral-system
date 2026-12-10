import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

let auth: { member: unknown; loading: boolean } = { member: null, loading: false };
vi.mock('../lib/MemberAuthContext', () => ({ useMemberAuth: () => auth }));

import { GatheringSharePage } from '../pages/GatheringSharePage';
import { gatheringShareLink } from '../components/chat/GatheringShare';

// The meditation or prayer card shared on WhatsApp / Facebook: anyone follows it live, read-only; photos but never names; every way
// of taking part asks to register.

const MIN = 60_000;
const at = (m: number) => new Date(Date.now() + m * MIN).toISOString();
const card = {
  eventId: 'e1', communityId: 'hq', kind: 'PRAYER', title: 'Group prayer', startsAt: at(-20), endsAt: at(40), cancelled: false,
  openingEndsAt: at(-5), closingAt: at(30), scriptureRef: 'James 5:16', scripture: 'Pray for one another.', direction: 'Pray with faith.', questions: [],
  present: { count: 12, faces: [{ photo: '/api/public/gatherings/e1/photo?of=p:1' }, { photo: null }] },
  founderWord: { name: 'Evangelist Stanley', photo: null, en: { durationMs: 60_000 }, fr: null, note: null },
  sharingsCount: 0,
  room: {
    step: 'CLOSED', serverNow: new Date().toISOString(), playing: { en: null, fr: null }, listening: 0, reactions: { AMEN: 12, POWER: 3, GLORY: 0, LOVE: 0 },
    comments: [{ id: 'm1', photo: null, body: 'Amen, powerful word', createdAt: at(-1) }],
    closingWord: { id: 'c1', name: 'Evangelist Stanley', photo: null, en: { durationMs: 300_000 }, fr: null, note: 'Go in peace.' },
  },
  topics: [{ id: 't1', photo: null, text: 'Healing for my mother', audio: null, createdAt: at(-10) }],
  rounds: [{ id: 'r1', topicId: 't1', title: null, active: true, endsAt: at(1), plannedMs: 120_000, instruction: null, joined: 9, faces: [], mix: null }],
  activeRoundId: 'r1',
};

function show() {
  vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => (String(url).includes('/api/public/gatherings/e1') ? card : { content: {} }) })));
  return render(
    <MemoryRouter initialEntries={['/g/e1']}>
      <Routes>
        <Route path="/g/:id" element={<GatheringSharePage />} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  auth = { member: null, loading: false };
});

describe('The welcome sheet', () => {
  it('a visitor first sees the welcome: the three pictures, who is in the room, one big button to enter and listen, and a way to join', async () => {
    show();
    const sheet = await screen.findByTestId('gathering-welcome');
    expect(sheet).toHaveTextContent('Group prayer');
    expect(sheet).toHaveTextContent('Meditate');
    expect(sheet).toHaveTextContent('Listen');
    expect(sheet).toHaveTextContent('Pray');
    expect(sheet).toHaveTextContent('12 people are in the room');
    expect(sheet).toHaveTextContent('Your name is never shown. Only photos.');
    expect(screen.getByTestId('gathering-welcome-enter')).toHaveTextContent('Tap to enter and listen');
    expect(screen.getByTestId('gathering-welcome-join')).toHaveAttribute('href', '/member/join');
    expect(screen.getByTestId('gathering-welcome-join')).toHaveTextContent('Join free in 1 minute');
    expect(screen.queryByTestId('gathering-public-joinbar')).toBeNull();
    fireEvent.click(screen.getByTestId('gathering-welcome-enter'));
    expect(screen.queryByTestId('gathering-welcome')).toBeNull();
    // In the room, listening only: a bar says how to take part.
    expect(screen.getByTestId('gathering-public-joinbar')).toHaveTextContent('Join free');
    fireEvent.click(screen.getByTestId('gathering-public-joinbar'));
    expect(screen.getByTestId('gathering-public-join')).toHaveTextContent("Register to take part. It's free.");
  });

  it('a member goes straight in, without the welcome sheet', async () => {
    auth = { member: { personId: 'p1' }, loading: false };
    show();
    await screen.findByTestId('gathering-public');
    expect(screen.queryByTestId('gathering-welcome')).toBeNull();
    expect(screen.queryByTestId('gathering-public-joinbar')).toBeNull();
  });

  it('inside, the founder\'s voice playing live is named; a member\'s is only a photo', async () => {
    const mk = (head: object) => {
      vi.stubGlobal('Audio', class { currentTime = 0; pause() {} play() { return Promise.resolve(); } });
      vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => (String(url).includes('/audio') ? { url: 'https://f/x.webm' } : String(url).includes('/api/public/gatherings/e1') ? { ...card, room: { ...card.room, playing: { en: head, fr: head } } } : { content: {} }) })));
      return render(<MemoryRouter initialEntries={['/g/e1']}><Routes><Route path="/g/:id" element={<GatheringSharePage />} /></Routes></MemoryRouter>);
    };
    const base = { id: 'x1', photo: null, startedAt: new Date(Date.now() - 5000).toISOString(), endsAt: new Date(Date.now() + 60_000).toISOString(), durationMs: 65_000 };
    const { unmount } = mk({ ...base, isFounder: true, name: 'Evangelist Stanley' });
    fireEvent.click(await screen.findByTestId('gathering-welcome-enter'));
    expect(screen.getByTestId('gathering-public-playing')).toHaveTextContent('Evangelist Stanley');
    expect(screen.getByTestId('gathering-public-sound')).toBeInTheDocument();
    unmount();
    mk({ ...base, isFounder: false, name: null });
    fireEvent.click(await screen.findByTestId('gathering-welcome-enter'));
    expect(screen.getByTestId('gathering-public-playing')).toHaveTextContent('A member is sharing');
    expect(screen.queryByTestId('gathering-public-sound')).toBeNull();
  });
});

describe('The shared card (public)', () => {
  it('shows the card live, photos only, the public topics and who is praying; taking part asks to register', async () => {
    show();
    fireEvent.click(await screen.findByTestId('gathering-welcome-enter'));
    expect(await screen.findByTestId('gathering-public')).toBeInTheDocument();
    expect(screen.getByTestId('gathering-public-live')).toBeInTheDocument();
    expect(screen.getByTestId('gathering-public-present')).toHaveTextContent('12 present');
    expect(screen.getByTestId('gathering-public-topics')).toHaveTextContent('Healing for my mother');
    expect(screen.getByTestId('gathering-public-praying')).toHaveTextContent('9 praying now');
    expect(screen.getByTestId('gathering-public-founder')).toHaveTextContent('Evangelist Stanley');
    // The room, read-only: the closing word, the reactions and the comments by photo and words (no names).
    expect(screen.getByTestId('gathering-public-closing')).toHaveTextContent('Go in peace.');
    expect(screen.getByTestId('gathering-public-reactions')).toHaveTextContent('🙏 12 🔥 3');
    expect(screen.getByTestId('gathering-public-comments')).toHaveTextContent('Amen, powerful word');
    fireEvent.click(screen.getByTestId('locked-join-prayer'));
    expect(screen.getByTestId('gathering-public-join')).toHaveTextContent("Register to take part. It's free.");
    expect(screen.getByTestId('gathering-public-register')).toHaveAttribute('href', '/member/join');
  });

  it('a member is offered to open it in the chat instead', async () => {
    auth = { member: { personId: 'p1' }, loading: false };
    show();
    expect(await screen.findByTestId('gathering-public-open-chat')).toHaveAttribute('href', '/member/chats/group/hq');
    expect(screen.queryByTestId('gathering-public-join')).toBeNull();
  });
});

describe('The share link', () => {
  it('carries the sharer\'s invite code and the language', () => {
    expect(gatheringShareLink('https://x.org', 'e1', 'ABC', 'fr', 'whatsapp')).toBe('https://x.org/g/e1?ref=ABC&lang=fr&utm_source=whatsapp');
    expect(gatheringShareLink('https://x.org', 'e1', null, 'en')).toBe('https://x.org/g/e1');
  });
});
