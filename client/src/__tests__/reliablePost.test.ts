import { describe, it, expect, vi, afterEach } from 'vitest';
import { api, ApiError, NetworkError } from '../lib/api';
import { postReliably } from '../lib/reliablePost';

// Posting a recording on a weak network: tried again by itself, only when the message carries its own id.
afterEach(() => vi.restoreAllMocks());

/** api.post answers with these in turn (the last one for ever); gives back how often it was asked. */
function answers(...outcomes: (Error | 'ok')[]) {
  const asked = { count: 0 };
  vi.spyOn(api, 'post').mockImplementation((async () => {
    const next = outcomes[Math.min(asked.count, outcomes.length - 1)];
    asked.count += 1;
    if (next !== 'ok') throw next;
    return {};
  }) as never);
  return asked;
}
const outcome = (p: Promise<void>) => p.then(() => 'sent', (e: unknown) => e);

describe('posting a message again when the network drops it', () => {
  it('tries again after a lost request, and stops as soon as it is through', async () => {
    const asked = answers(new NetworkError(), new ApiError(502, 'x'), 'ok');
    expect(await outcome(postReliably('/m', { clientId: 'abcdefgh' }, [1, 1]))).toBe('sent');
    expect(asked.count).toBe(3);
  });
  it('gives up after its tries', async () => {
    const asked = answers(new NetworkError());
    expect(await outcome(postReliably('/m', { clientId: 'abcdefgh' }, [1, 1]))).toBeInstanceOf(NetworkError);
    expect(asked.count).toBe(3);
  });
  it('does not try again for a message without its own id, or for a refusal', async () => {
    const noId = answers(new NetworkError());
    expect(await outcome(postReliably('/m', {}, [1, 1]))).toBeInstanceOf(NetworkError);
    expect(noId.count).toBe(1);
    vi.restoreAllMocks();
    const refused = answers(new ApiError(403, 'no'));
    expect(await outcome(postReliably('/m', { clientId: 'abcdefgh' }, [1, 1]))).toBeInstanceOf(ApiError);
    expect(refused.count).toBe(1);
  });
});
