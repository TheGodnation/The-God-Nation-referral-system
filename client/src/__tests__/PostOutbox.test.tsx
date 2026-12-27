import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Blob as NodeBlob } from 'node:buffer';

// A Home post is kept on the phone until the server has it: written without internet it waits and goes by itself, once.
const m = vi.hoisted(() => ({ post: vi.fn(), feed: vi.fn() }));
vi.mock('../lib/api', async (orig) => ({
  ...(await orig<typeof import('../lib/api')>()),
  api: { post: m.post, get: vi.fn(async () => ({ items: {} })) },
  getSavedFirst: async (_p: string, show: (d: unknown) => void) => show(m.feed()),
}));
vi.mock('../lib/MemberAuthContext', () => ({ useMemberAuth: () => ({ member: { personId: 'me', name: 'Grace Doe', photoUrl: null } }) }));
import { ApiError, NetworkError } from '../lib/api';
import { UpdatesFeed } from '../components/updates/UpdatesFeed';
import { clearPostOutbox, dropPost, keepPost, keepPostDraft, postDraft, retryPost, sendWaitingPosts, waitingPosts } from '../lib/postOutbox';

const photo = () => ({ name: 'a.jpg', type: 'image/jpeg', blob: new NodeBlob([new Uint8Array(50)], { type: 'image/jpeg' }) as unknown as Blob });
const add = (id: string, body: string, ownerId = 'me', photos: ReturnType<typeof photo>[] = []) => keepPost({ id, ownerId, body, audience: 'EVERYONE', photos });
const put = vi.fn();

beforeEach(async () => {
  localStorage.clear();
  await clearPostOutbox();
  m.post.mockReset().mockImplementation(async (path: string) => (path.endsWith('/authorize') ? { storageKey: 'k1', uploadUrl: 'https://up.example/k1' } : { id: 'x' }));
  m.feed.mockReset().mockReturnValue({ viewer: { canPost: true, canModerate: false, personId: 'me' }, items: [], nextBefore: null });
  put.mockReset().mockResolvedValue({ ok: true });
  vi.stubGlobal('fetch', put);
});

describe('posts that wait for the network', () => {
  it('go with their own id, only for the member who wrote them, and then leave the phone', async () => {
    await add('p1', 'Mine');
    await add('p2', 'Theirs', 'other');
    expect(await sendWaitingPosts('me')).toBe(1);
    expect(m.post.mock.calls.map((c) => c.slice(0, 2))).toEqual([['/api/updates', { id: 'p1', body: 'Mine', photos: [], audience: 'EVERYONE' }]]);
    expect(await waitingPosts('me')).toEqual([]);
    expect(await waitingPosts('other')).toHaveLength(1);
  });

  it('stay when the network fails, and a photo already up is not sent again', async () => {
    await add('p1', 'With a photo', 'me', [photo()]);
    m.post.mockImplementation(async (path: string) => {
      if (path.endsWith('/authorize')) return { storageKey: 'k1', uploadUrl: 'https://up.example/k1' };
      throw new NetworkError();
    });
    expect(await sendWaitingPosts('me')).toBe(0);
    expect(await waitingPosts('me')).toHaveLength(1);
    m.post.mockResolvedValue({ id: 'p1' });
    expect(await sendWaitingPosts('me')).toBe(1);
    expect(put).toHaveBeenCalledTimes(1);
    expect(m.post).toHaveBeenLastCalledWith('/api/updates', { id: 'p1', body: 'With a photo', audience: 'EVERYONE', photos: [{ storageKey: 'k1', mimeType: 'image/jpeg', byteSize: 50 }] }, expect.anything());
  });

  it('refused by the server: kept with the reason until tried again or deleted; the others still go', async () => {
    await add('p1', 'One');
    await new Promise((r) => setTimeout(r, 5));
    await add('p2', 'Two');
    m.post.mockRejectedValueOnce(new ApiError(400, 'Not allowed.'));
    expect(await sendWaitingPosts('me')).toBe(1);
    expect(await waitingPosts('me')).toMatchObject([{ id: 'p1', refused: 'Not allowed.' }]);
    expect(await sendWaitingPosts('me')).toBe(0);
    await retryPost('p1');
    expect(await sendWaitingPosts('me')).toBe(1);
    await add('p3', 'Three');
    await dropPost('p3');
    expect(await sendWaitingPosts('me')).toBe(0);
  });

  it('a post deleted while its photo was going up is not shared', async () => {
    await add('p1', 'Oops', 'me', [photo()]);
    put.mockImplementation(async () => {
      await dropPost('p1');
      return { ok: true };
    });
    await sendWaitingPosts('me');
    expect(m.post.mock.calls.some((c) => c[0] === '/api/updates')).toBe(false);
    expect(await waitingPosts('me')).toEqual([]);
  });

  it('keeps the photos of a half-written post, never sends them, and signing out erases everything', async () => {
    await keepPostDraft('me', [photo()]);
    expect((await postDraft('me'))?.photos).toHaveLength(1);
    expect(await sendWaitingPosts('me')).toBe(0);
    await add('p1', 'One');
    await clearPostOutbox();
    expect(await postDraft('me')).toBeNull();
    expect(await waitingPosts('me')).toEqual([]);
  });
});

describe('the Home page', () => {
  const open = async () => {
    render(<MemoryRouter><UpdatesFeed composer="launcher" wall /></MemoryRouter>);
    fireEvent.click(await screen.findByText(/on your heart/i));
    return (await screen.findByLabelText('Write a post')) as HTMLTextAreaElement;
  };

  it('a post written without internet closes the panel, waits at the top, and is replaced by the real one when it has gone', async () => {
    m.post.mockRejectedValue(new NetworkError());
    fireEvent.change(await open(), { target: { value: 'God is faithful' } });
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    const card = await screen.findByTestId('post-waiting');
    expect(card).toHaveTextContent('God is faithful');
    await waitFor(() => expect(card).toHaveTextContent('Waiting for internet'));
    expect(screen.queryByLabelText('Write a post')).toBeNull();
    const reads = m.feed.mock.calls.length;
    m.post.mockResolvedValue({ id: 'x' });
    await sendWaitingPosts('me');
    await waitFor(() => expect(screen.queryByTestId('post-waiting')).toBeNull());
    expect(m.feed.mock.calls.length).toBeGreaterThan(reads);
  });

  it('a half-written post is still there after the app was closed', async () => {
    fireEvent.change(await open(), { target: { value: 'Half a thought' } });
    document.body.innerHTML = '';
    expect((await open()).value).toBe('Half a thought');
  });
});
