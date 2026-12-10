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
    step: 'CLOSED', listening: 0, reactions: { AMEN: 12, POWER: 3, GLORY: 0, LOVE: 0 },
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

describe('The shared card (public)', () => {
  it('shows the card live, photos only, the public topics and who is praying; taking part asks to register', async () => {
    show();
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
