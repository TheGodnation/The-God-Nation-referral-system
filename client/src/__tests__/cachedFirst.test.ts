import { beforeEach, describe, expect, it, vi } from 'vitest';

const getLive = vi.fn();
vi.mock('../lib/api', async (orig) => ({ ...(await orig<typeof import('../lib/api')>()), api: { getLive: (...a: unknown[]) => getLive(...a) } }));
import { ApiError, NetworkError } from '../lib/api';
import { cachedFirst } from '../lib/cachedGet';
import { chatListKey, groupMetaKey, keepUnread } from '../lib/chatCache';

beforeEach(() => {
  localStorage.clear();
  getLive.mockReset();
});

describe('the Chats page lists: the phone\'s copy at once, then the fresh one', () => {
  it('hands over the kept copy before the network has answered, then the answer, and keeps it', async () => {
    localStorage.setItem('k', JSON.stringify({ n: 1 }));
    let answer: (v: unknown) => void = () => {};
    getLive.mockReturnValue(new Promise((r) => (answer = r)));
    const show = vi.fn();
    const done = cachedFirst('/x', 'k', show);
    expect(show.mock.calls).toEqual([[{ n: 1 }, false]]);
    answer({ n: 2 });
    expect(await done).toBe(true);
    expect(show).toHaveBeenLastCalledWith({ n: 2 }, true);
    expect(JSON.parse(localStorage.getItem('k')!)).toEqual({ n: 2 });
  });

  it('says so when there is no internet behind a kept copy, and throws when there is nothing to show or the server refused', async () => {
    getLive.mockRejectedValue(new NetworkError());
    const show = vi.fn();
    await expect(cachedFirst('/x', 'k', show)).rejects.toThrow();
    localStorage.setItem('k', JSON.stringify({ n: 1 }));
    expect(await cachedFirst('/x', 'k', show)).toBe(false);
    expect(show).toHaveBeenCalledTimes(1);
    getLive.mockRejectedValue(new ApiError(403, 'Not for you'));
    await expect(cachedFirst('/x', 'k', show)).rejects.toThrow('Not for you');
  });

  it('a later look does not go back to the kept copy', async () => {
    localStorage.setItem('k', JSON.stringify({ n: 1 }));
    getLive.mockResolvedValue({ n: 2 });
    const show = vi.fn();
    await cachedFirst('/x', 'k', show, true);
    expect(show.mock.calls).toEqual([[{ n: 2 }, true]]);
  });

  it('reading a chat changes its number in the kept lists, and only its own', () => {
    localStorage.setItem(groupMetaKey('me', 'g1'), JSON.stringify({ name: 'HQ', unreadCount: 7 }));
    localStorage.setItem(chatListKey('me'), JSON.stringify({ items: [{ id: 'a', unreadCount: 2 }, { id: 'b', unreadCount: 3 }] }));
    keepUnread('me', { communityId: 'g1' }, 4);
    keepUnread('me', { communityId: 'unknown' }, 0);
    keepUnread('me', { conversationId: 'a' }, 0);
    expect(JSON.parse(localStorage.getItem(groupMetaKey('me', 'g1'))!)).toEqual({ name: 'HQ', unreadCount: 4 });
    expect(localStorage.getItem(groupMetaKey('me', 'unknown'))).toBeNull();
    expect(JSON.parse(localStorage.getItem(chatListKey('me'))!).items).toEqual([{ id: 'a', unreadCount: 0 }, { id: 'b', unreadCount: 3 }]);
  });
});
