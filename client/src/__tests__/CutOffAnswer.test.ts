import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, NetworkError } from '../lib/api';
import { keepRead, savedRead, setReadCacheOwner } from '../lib/readCache';

// On a weak network the start of an answer arrives and the rest does not. It used to count as an answer with nothing in it: the page
// crashed, and the nothing was kept on the phone for next time.
const answer = (json: () => Promise<unknown>) => vi.fn(async () => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json }));
const cutOff = () => answer(async () => { throw new SyntaxError('Unexpected end of JSON input'); });

describe('An answer cut off on the way', () => {
  beforeEach(() => setReadCacheOwner(`person-${Math.random()}`));
  afterEach(() => {
    vi.unstubAllGlobals();
    setReadCacheOwner(null);
  });

  it('is no answer: the reading fails, and nothing empty is kept', async () => {
    vi.stubGlobal('fetch', cutOff());
    await expect(api.get('/api/updates')).rejects.toBeInstanceOf(NetworkError);
    expect(await savedRead('/api/updates', 'en')).toBeNull();
  });

  it('gives the copy kept on the phone instead, and leaves that copy as it was', async () => {
    await keepRead('/api/member/friends', 'en', { items: ['kept'] });
    vi.stubGlobal('fetch', cutOff());
    expect(await api.get('/api/member/friends')).toEqual({ items: ['kept'] });
    expect(await savedRead('/api/member/friends', 'en')).toEqual({ items: ['kept'] });
  });

  it('an empty copy kept before is not used', async () => {
    await keepRead('/api/updates', 'en', {});
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('offline'))));
    await expect(api.get('/api/updates')).rejects.toBeInstanceOf(NetworkError);
  });

  it('a sending that was accepted is not reported as failed', async () => {
    vi.stubGlobal('fetch', cutOff());
    await expect(api.post('/api/updates', {})).resolves.toEqual({});
  });
});
