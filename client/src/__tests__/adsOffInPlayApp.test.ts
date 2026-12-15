import { describe, it, expect, afterEach } from 'vitest';
import { adsConfigured } from '../lib/adsTracking';

// Decided by the founder on 15 December 2026: the Google Play app never offers or loads ad measurement (the website keeps it).
const cfg = { metaPixelId: '123', tiktokPixelId: null, googleTagId: null } as never;
afterEach(() => sessionStorage.clear());

describe('ad measurement and the Play app', () => {
  it('is on in a browser when an ad tool is set up, and off in the Play app', () => {
    expect(adsConfigured(cfg)).toBe(true);
    sessionStorage.setItem('godnation:store-app', '1');
    expect(adsConfigured(cfg)).toBe(false);
  });
  it('is off when nothing is set up', () => {
    expect(adsConfigured(null)).toBe(false);
  });
});
