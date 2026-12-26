import { beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.hoisted(() => vi.fn());
vi.mock('../lib/api', async (orig) => ({ ...(await orig<typeof import('../lib/api')>()), api: { post } }));
import { ApiError, NetworkError } from '../lib/api';
import { clearCommentOutbox, dropComment, keepComment, newCommentId, sendWaitingComments, waitingFor } from '../lib/commentOutbox';

const URL1 = '/api/updates/u1/comments';
const add = (body: string, ownerId = 'me') => {
  const id = newCommentId();
  expect(keepComment({ id, ownerId, url: URL1, body })).toBe(true);
  return id;
};
beforeEach(() => {
  clearCommentOutbox();
  post.mockReset().mockResolvedValue({});
});

describe('comments that wait for the network', () => {
  it('are sent in order with their own id once the network is back, and only for the member who wrote them', async () => {
    const [a, b] = [add('one'), add('two')];
    add('someone else', 'other');
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await sendWaitingComments('me')).toBe(2);
    expect(post.mock.calls).toEqual([[URL1, { id: a, body: 'one' }], [URL1, { id: b, body: 'two' }]]);
    expect(waitingFor('me', URL1)).toEqual([]);
    expect(waitingFor('other', URL1)).toHaveLength(1);
  });

  it('stay, with the same id, when the network fails again', async () => {
    const id = add('one');
    add('two');
    post.mockRejectedValue(new NetworkError());
    expect(await sendWaitingComments('me')).toBe(0);
    expect(post).toHaveBeenCalledTimes(1); // it stops at the first failure
    expect(waitingFor('me', URL1)[0].id).toBe(id);
  });

  it('are kept and marked when the server refuses them, without holding up the others; signing out clears all', async () => {
    const id = add('one');
    add('two');
    post.mockRejectedValueOnce(new ApiError(404, 'Post not found.'));
    expect(await sendWaitingComments('me')).toBe(1);
    expect(waitingFor('me', URL1)).toMatchObject([{ id, refused: 'Post not found.' }]);
    await sendWaitingComments('me');
    expect(post).toHaveBeenCalledTimes(2); // a refused one is not tried again
    dropComment(id);
    expect(waitingFor('me', URL1)).toEqual([]);
    add('x', 'other');
    clearCommentOutbox();
    expect(waitingFor('other', URL1)).toEqual([]);
  });
});
