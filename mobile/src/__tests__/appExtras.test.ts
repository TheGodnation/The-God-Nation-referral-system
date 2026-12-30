import { createHash } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import { parseFromWeb } from '../core/bridge';
import { firstUrl, previewOf } from '../core/linkPreview';
import { gatheringLink } from '../core/shareLinks';
import { BrowserSignIn, signInCodeOf } from '../core/signIn';
import { wallpaperOf } from '../core/wallpaper';
import { webShimScript } from '../core/webShim';

const code = 'c'.repeat(43);
const memory = () => {
  const kept = new Map<string, string>();
  return { kept, get: async (k: string) => kept.get(k) ?? null, set: async (k: string, v: string) => void kept.set(k, v), remove: async (k: string) => void kept.delete(k) };
};
const answer = (ok: boolean, body: unknown) => vi.fn(async (_url: string, _init?: { body?: string }) => ({ ok, status: ok ? 200 : 401, json: async () => body }));
const tokens = { accessToken: 'a'.repeat(43), refreshToken: 'r'.repeat(43), expiresIn: 900 };

describe('signing in with Google through the browser', () => {
  const make = (fetchFn: ReturnType<typeof answer>, now = () => 1000) => {
    const storage = memory();
    const signIn = new BrowserSignIn({ storage, origin: 'https://x.example', scheme: 'godnationtest', platform: 'android', secret: () => 's'.repeat(64), sha256: async (v) => createHash('sha256').update(v).digest('hex'), fetchFn, now });
    return { signIn, storage };
  };

  it('sends the browser only the fingerprint of its secret, and turns the code into the sign-in once', async () => {
    const fetchFn = answer(true, tokens);
    const { signIn } = make(fetchFn);
    const url = await signIn.start();
    expect(url).toBe(`https://x.example/member/app-sign-in?c=${createHash('sha256').update('s'.repeat(64)).digest('hex')}&s=godnationtest`);
    expect(await signIn.finish(`godnationtest://signin?code=${code}`)).toEqual(tokens);
    expect(JSON.parse(fetchFn.mock.calls[0]![1]!.body!)).toEqual({ code, verifier: 's'.repeat(64), platform: 'android' });
    expect(await signIn.finish(`godnationtest://signin?code=${code}`)).toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('takes an address that arrives twice at the same moment only once, with no false failure', async () => {
    const fetchFn = answer(true, tokens);
    const { signIn } = make(fetchFn);
    await signIn.start();
    const url = `godnationtest://signin?code=${code}`;
    expect(await Promise.all([signIn.finish(url), signIn.finish(url)])).toEqual([tokens, null]);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('does nothing for a code nobody here asked for, and fails one that comes too late or is refused', async () => {
    const fetchFn = answer(true, tokens);
    expect(await make(fetchFn).signIn.finish(`godnationtest://signin?code=${code}`)).toBeNull();
    let at = 0;
    const late = make(fetchFn, () => at);
    await late.signIn.start();
    at = 11 * 60 * 1000;
    expect(await late.signIn.finish(`godnationtest://signin?code=${code}`)).toBe('failed');
    expect(fetchFn).not.toHaveBeenCalled();
    const refused = make(answer(false, {}));
    await refused.signIn.start();
    expect(await refused.signIn.finish(`godnationtest://signin?code=${code}`)).toBe('failed');
  });

  it('reads only its own kind of address', () => {
    expect(signInCodeOf(`godnation://signin?code=${code}`, 'godnation')).toBe(code);
    expect(signInCodeOf(`godnationtest://signin?code=${code}`, 'godnation')).toBeNull();
    expect(signInCodeOf(`https://x.example/signin?code=${code}`, 'godnation')).toBeNull();
    expect(signInCodeOf('godnation://signin?code=bad code', 'godnation')).toBeNull();
  });
});

describe('what the page may ask of the app', () => {
  it('shares words, hands over files with a safe name, and refuses everything else', () => {
    expect(parseFromWeb('{"type":"gn-google"}')).toEqual({ type: 'gn-google' });
    expect(parseFromWeb('{"type":"gn-awake","on":true}')).toEqual({ type: 'gn-awake', on: true });
    expect(parseFromWeb({ type: 'gn-share', title: 'T', text: 'Come', url: 'https://x.example' })).toEqual({ type: 'gn-share', title: 'T', text: 'Come', url: 'https://x.example' });
    expect(parseFromWeb({ type: 'gn-share' })).toBeNull();
    const data = 'A'.repeat(5000);
    expect(parseFromWeb(JSON.stringify({ type: 'gn-file', name: '../../my certificate.exe', mime: 'image/png', data }))).toEqual({ type: 'gn-file', name: '_.._my certificate.png', mime: 'image/png', data });
    expect(parseFromWeb({ type: 'gn-file', name: 'x', mime: 'application/x-sh', data })).toBeNull();
    expect(parseFromWeb({ type: 'gn-file', name: 'x', mime: 'image/png', data: '<script>' })).toBeNull();
    expect(parseFromWeb(JSON.stringify({ type: 'gn-badge', count: 1, pad: data }))).toBeNull();
  });

  it('gives the web view a share list, and sends on a picture the page tries to save', async () => {
    const sent: any[] = [];
    let onClick: (e: unknown) => void = () => {};
    const win = { ReactNativeWebView: { postMessage: (m: string) => sent.push(JSON.parse(m)) } } as Record<string, any>;
    const navigator = {} as Record<string, any>;
    const document = { addEventListener: (_: string, f: (e: unknown) => void) => { onClick = f; } };
    class Reader { result = ''; onload = () => {}; readAsDataURL() { this.result = 'data:image/png;base64,QUJD'; this.onload(); } }
    const fetch = async () => ({ blob: async () => ({ type: 'image/png' }) });
    new Function('window', 'navigator', 'document', 'fetch', 'FileReader', webShimScript)(win, navigator, document, fetch, Reader);
    await navigator.share({ title: 'T', url: 'https://x.example' });
    expect(sent[0]).toEqual({ type: 'gn-share', title: 'T', text: '', url: 'https://x.example' });
    expect(navigator.canShare({ files: [1] })).toBe(false);
    const anchor = { href: 'blob:https://x.example/1', getAttribute: () => 'certificate.png' };
    const preventDefault = vi.fn();
    onClick({ target: { closest: () => anchor }, preventDefault });
    await new Promise((r) => setTimeout(r, 0));
    expect(preventDefault).toHaveBeenCalled();
    expect(sent[1]).toEqual({ type: 'gn-file', name: 'certificate.png', mime: 'image/png', data: 'QUJD' });
    // An ordinary download link of the website is left to the phone.
    const plain = vi.fn();
    onClick({ target: { closest: () => ({ href: 'https://x.example/a.csv', getAttribute: () => '' }) }, preventDefault: plain });
    expect(plain).not.toHaveBeenCalled();
  });
});

describe('small things of the chat', () => {
  it('finds the link to show a card for, and reads the card', () => {
    expect(firstUrl('see https://example.org/a.')).toBe('https://example.org/a');
    expect(firstUrl('see <https://example.org/a>')).toBeNull();
    expect(previewOf({ preview: { url: 'u', title: 'T', description: 'D', image: 'http://no', site: 'S' } })).toEqual({ url: 'u', title: 'T', description: 'D', image: null, site: 'S' });
    expect(previewOf({ preview: null })).toBeNull();
  });

  it('takes the chosen background, and the classic one when there is none', () => {
    expect(wallpaperOf('{"preset":"sage","imageUrl":null}')).toEqual({ preset: 'sage' });
    expect(wallpaperOf('{"preset":"sage","imageUrl":"/api/wallpaper/chat?v=1"}')).toEqual({ image: '/api/wallpaper/chat?v=1' });
    expect(wallpaperOf('{"imageUrl":"https://evil.example/x"}')).toEqual({ preset: 'classic' });
    expect(wallpaperOf(null)).toEqual({ preset: 'classic' });
  });

  it('shares a gathering with the sharer’s invite', () => {
    expect(gatheringLink('https://x.example', 'e1', 'ABC', 'fr')).toBe('https://x.example/g/e1?ref=ABC&lang=fr&utm_source=app');
    expect(gatheringLink('https://x.example', 'e1', null, 'en')).toBe('https://x.example/g/e1?utm_source=app');
  });
});
