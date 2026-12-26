import { describe, it, expect, vi } from 'vitest';
import { cleanReferrer, InstallInvite } from '../core/installInvite';
import { memberPath } from '../core/urlGuard';

function storage() {
  const m = new Map<string, string>();
  return { get: async (k: string) => m.get(k) ?? null, set: async (k: string, v: string) => void m.set(k, v), remove: async (k: string) => void m.delete(k) };
}

describe('the invitation carried through the Play Store', () => {
  it('keeps the invitation and where the person came from, and nothing else', () => {
    expect(cleanReferrer('ref=MARY-01&utm_source=invite&gclid=x&evil=1')).toBe('ref=MARY-01&utm_source=invite');
    expect(cleanReferrer('ref%3DMARY%26utm_source%3Dinvite')).toBe('ref=MARY&utm_source=invite');
    expect(cleanReferrer('utm_source=google-play&utm_medium=organic')).toBe('utm_source=google-play&utm_medium=organic');
    for (const bad of ['ref=<script>', 'ref=', 'ref=a/../b', '%E0%A4%A', '', null, 'x'.repeat(2000)]) expect(cleanReferrer(bad)).toBe('');
  });

  it('opens Welcome with the invitation until someone signs in, asking the store only once', async () => {
    const s = storage();
    const read = vi.fn(async () => 'ref=MARY&utm_source=invite');
    const path = await new InstallInvite(s, read).startPath();
    expect(path).toBe('/member/hello?ref=MARY&utm_source=invite&via=play');
    expect(memberPath(path, { allowedHosts: ['thegodnationacademy.org'] })).toBe(path);
    const later = new InstallInvite(s, read);
    expect(await later.startPath()).toBe(path);
    expect(read).toHaveBeenCalledTimes(1);
    await later.finished();
    expect(await later.startPath()).toBeNull();
  });

  it('never holds the app up: no store, or no answer, starts as usual and asks again next time', async () => {
    const s = storage();
    expect(await new InstallInvite(s, async () => Promise.reject(new Error('no store'))).startPath()).toBeNull();
    expect(await new InstallInvite(s, () => new Promise(() => {}), 10).startPath()).toBeNull();
    expect(await new InstallInvite(s, async () => 'ref=MARY').startPath()).toBe('/member/hello?ref=MARY&via=play');
  });
});
