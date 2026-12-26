import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { PlayStoreButton } from '../components/PlayStoreButton';
import { playStoreUrl, rememberInvite } from '../lib/playStore';
import { recordLandingVisitOnce } from '../lib/trackVisit';

const ANDROID = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/143.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15';
const setUa = (value: string) => Object.defineProperty(navigator, 'userAgent', { value, configurable: true });
const visits: Record<string, unknown>[] = [];
let playStore: boolean | undefined;
let visitStatus = 201;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  visits.length = 0;
  playStore = true;
  visitStatus = 201;
  setUa(ANDROID);
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const visit = url.includes('/api/referrals/visit');
    if (visit) visits.push(JSON.parse(String(init?.body)));
    const status = visit ? visitStatus : 200;
    return { ok: status < 300, status, headers: { get: () => 'application/json' }, json: async () => (visit ? { ok: true } : { content: {}, playStore }) };
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  // @ts-expect-error back to the test browser's own
  delete navigator.userAgent;
  window.history.replaceState({}, '', '/');
});
const inStore = () => new URLSearchParams(new URL(playStoreUrl()).searchParams.get('referrer')!);

describe('the invitation carried to the Play Store', () => {
  it('an invitation link opened first puts the member’s code in the store address', async () => {
    window.history.replaceState({}, '', '/daily/1?ref=MARY-01&utm_source=member_share&utm_medium=social');
    recordLandingVisitOnce();
    await waitFor(() => expect(visits).toHaveLength(1));
    expect(playStoreUrl()).toMatch(/^https:\/\/play\.google\.com\/store\/apps\/details\?id=org\.thegodnationacademy\.org&referrer=/);
    expect(inStore().get('ref')).toBe('MARY-01');
    expect(inStore().get('utm_source')).toBe('member_share');
    // A later ad does not take the credit away; a newer invitation does.
    rememberInvite({ utmSource: 'facebook' });
    expect(inStore().get('ref')).toBe('MARY-01');
    rememberInvite({ ref: 'PAUL' });
    expect(inStore().get('ref')).toBe('PAUL');
  });

  it('with no invitation there is simply no code', () => {
    expect(inStore().get('ref')).toBeNull();
  });

  it('the button shows on Android only, and only when the app is public', async () => {
    const { resetPublicSettingsCacheForTests } = await import('../lib/usePublicSettings');
    const first = render(<PlayStoreButton />);
    expect(await screen.findByText('Get the app on Google Play')).toBeInTheDocument();
    first.unmount();
    setUa(IPHONE);
    const iphone = render(<PlayStoreButton />);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('play-store')).toBeNull();
    iphone.unmount();
    setUa(ANDROID);
    playStore = false;
    resetPublicSettingsCacheForTests();
    render(<PlayStoreButton />);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('play-store')).toBeNull();
  });
});

describe('the app opened after an install', () => {
  it('records the invitation once it was really received, and only once', async () => {
    window.history.replaceState({}, '', '/member/hello?ref=MARY-01&utm_source=invite&via=play');
    visitStatus = 500; // the network or the server failed at the first start
    recordLandingVisitOnce();
    await waitFor(() => expect(visits.length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 20));
    const failed = visits.length;
    visitStatus = 201;
    recordLandingVisitOnce();
    await waitFor(() => expect(visits.length).toBe(failed + 1));
    expect(visits.at(-1)).toMatchObject({ ref: 'MARY-01', utmSource: 'invite' });
    await new Promise((r) => setTimeout(r, 20));
    recordLandingVisitOnce();
    await new Promise((r) => setTimeout(r, 20));
    expect(visits.length).toBe(failed + 1);
  });
});
