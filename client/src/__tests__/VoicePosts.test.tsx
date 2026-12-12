import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { UpdatesFeed } from '../components/updates/UpdatesFeed';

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
      const res = key ? routes[key](body) : { status: 404, body: {} };
      const status = res.status ?? 200;
      return Promise.resolve({ ok: status < 300, status, headers: { get: () => 'application/json' }, json: async () => res.body });
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
});

const now = new Date().toISOString();
const POST = {
  id: 'u1',
  author: { personId: 'p1', name: 'Ada Obi', photoUrl: null },
  body: 'Prayer meeting tonight',
  youtubeVideoId: null,
  createdAt: now,
  photos: [],
  reactionCounts: {},
  myReaction: null,
  commentCount: 3,
  canDelete: false,
};
const COMMENTS = [
  { id: 'c1', parentCommentId: null, author: { personId: 'p1', name: 'Ada Obi', photoUrl: null }, body: 'Who is coming?', createdAt: now, reactionCounts: { LIKE: 2, PRAY: 1 }, myReaction: 'LIKE', canDelete: false },
  { id: 'c2', parentCommentId: 'c1', author: { personId: 'p2', name: 'Ben Tabe', photoUrl: null }, body: 'I am coming', createdAt: now, reactionCounts: {}, myReaction: null, canDelete: false },
];


// Voice with posts and comments (decided by the central admin on 12 December 2026).
describe('Voice on Home', () => {
  it('a post and a comment said by voice show a player; the comment box has a mic', async () => {
    const VOICE_POST = { ...POST, body: '', voice: { url: '/api/updates/u1/voice', byteSize: 30000, durationMs: 12000 }, latestComment: { id: 'c9', body: '', hasVoice: true, createdAt: now, author: { personId: 'p2', name: 'Ben Tabe', photoUrl: null } } };
    const VOICE_COMMENT = { id: 'c9', parentCommentId: null, author: { personId: 'p2', name: 'Ben Tabe', photoUrl: null }, body: '', voice: { url: '/api/updates/comments/c9/voice', byteSize: 9000, durationMs: 4000 }, createdAt: now, reactionCounts: {}, myReaction: null, canDelete: false };
    mockFetch({
      'GET /api/updates': () => ({ body: { viewer: { canPost: true, canModerate: false, personId: 'me' }, items: [VOICE_POST], nextBefore: null } }),
      'GET /api/updates/u1/comments': () => ({ body: { items: [VOICE_COMMENT] } }),
    });
    render(<UpdatesFeed />);
    const card = await screen.findByRole('article', { name: 'Post by Ada Obi' });
    expect(within(card).getAllByTestId('voice-clip')).toHaveLength(1);
    // The newest comment preview says it is a voice message.
    expect(within(card).getByText(/Voice message/)).toBeInTheDocument();
    expect(card.querySelector('audio')?.getAttribute('src')).toBe('/api/updates/u1/voice');
    fireEvent.click(within(card).getByRole('button', { name: /Comment$/ }));
    await waitFor(() => expect(within(card).getAllByTestId('voice-clip')).toHaveLength(2));
    expect(within(card).getAllByRole('button', { name: 'Record your voice' }).length).toBeGreaterThan(0);
  });

  it('the post box has a Voice button next to the photos', async () => {
    mockFetch(routes());
    render(<UpdatesFeed />);
    await screen.findByRole('article', { name: 'Post by Ada Obi' });
    expect(screen.getAllByTestId('voice-attach').length).toBeGreaterThan(0);
  });
});

function routes(extra: Record<string, (body: any) => { status?: number; body: unknown }> = {}) {
  return {
    'GET /api/updates': () => ({ body: { viewer: { canPost: true, canModerate: false, personId: 'me' }, items: [POST], nextBefore: null } }),
    'GET /api/updates/u1/comments': () => ({ body: { items: COMMENTS } }),
    ...extra,
  };
}
