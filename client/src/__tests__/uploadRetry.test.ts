import { describe, it, expect, vi, afterEach } from 'vitest';
import { uploadChatFile } from '../lib/chatMedia';

// A weak network drops an upload at the end: it is sent again by itself; a real refusal is not repeated, and both are reported.
const json = (body: unknown) => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => body });
function net(puts: (number | 'drop')[]) {
  const seen: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('authorize')) return json({ storageKey: 'k', uploadUrl: 'https://store.example/k' });
      if (url.includes('client-errors')) {
        seen.push(String(init?.body));
        return json({});
      }
      const next = puts.shift();
      seen.push('PUT');
      if (next === 'drop') throw new TypeError('network');
      return { ok: next === 200, status: next };
    }),
  );
  return seen;
}
const voice = () => new Blob(['voice'], { type: 'audio/webm' });
afterEach(() => vi.unstubAllGlobals());

describe('sending a file', () => {
  it('tries again when the network drops it, and succeeds', async () => {
    const seen = net(['drop', 200]);
    await expect(uploadChatFile('/a/authorize', voice(), 'v.webm')).resolves.toMatchObject({ storageKey: 'k' });
    expect(seen.filter((x) => x === 'PUT')).toHaveLength(2);
  }, 15000);
  it('does not repeat a refusal, and reports what the storage said', async () => {
    const seen = net([403]);
    await expect(uploadChatFile('/a/authorize', voice(), 'v.webm')).rejects.toMatchObject({ reason: 'failed' });
    expect(seen.filter((x) => x === 'PUT')).toHaveLength(1);
    expect(seen.join(' ')).toContain('status 403');
  });
});
