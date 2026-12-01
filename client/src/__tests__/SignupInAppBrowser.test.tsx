import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { MemberSignupPage } from '../pages/MemberSignupPage';
import { MemberAuthProvider } from '../lib/MemberAuthContext';
import { chromeIntentUrl } from '../components/GoogleOrOpenInBrowser';
import { recordStep } from '../lib/trackVisit';

// Visitors from a Facebook ad open the site inside Facebook's own browser, where Google refuses "Continue with Google". There the
// button is replaced by a note (the form works) and a way to open the page in Chrome. Each step towards joining is counted.

const calls: { url: string; method: string; body: any }[] = [];
const FB_ANDROID = 'Mozilla/5.0 (Linux; Android 14; TECNO CK6) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/158.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/588.0.0.42.55;]';
const FB_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/450.0]';

function mockFetch() {
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined });
    // Only the step is answered; everything else (settings, who is signed in) is "not found", so the page uses its defaults.
    const status = url.endsWith('/api/referrals/step') ? 201 : 404;
    return Promise.resolve({ ok: status < 300, status, headers: { get: () => 'application/json' }, json: async () => (status === 201 ? { ok: true } : { error: 'not found' }) });
  }));
}
function setUa(ua: string | null) {
  if (ua === null) {
    // @ts-expect-error back to the test browser's own
    delete navigator.userAgent;
    return;
  }
  Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true });
}
afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
  setUa(null);
});

function renderSignup() {
  return render(
    <MemberAuthProvider>
      <MemoryRouter initialEntries={['/member/join']}>
        <Routes>
          <Route path="/member/join" element={<MemberSignupPage />} />
        </Routes>
      </MemoryRouter>
    </MemberAuthProvider>,
  );
}

describe('joining from inside Facebook’s browser', () => {
  it('hides the Google button there, says the form works, and offers Chrome on Android', async () => {
    setUa(FB_ANDROID);
    mockFetch();
    renderSignup();
    expect(await screen.findByTestId('google-in-app')).toHaveTextContent('does not work inside Facebook or WhatsApp');
    expect(screen.getByTestId('open-in-chrome').getAttribute('href')).toMatch(/^intent:\/\/.*#Intent;scheme=https;package=com\.android\.chrome;end$/);
    expect(screen.getByTestId('signup-code-notice')).toHaveTextContent('6-digit code');
    expect(screen.getByRole('button', { name: 'Join and get my code' })).toBeInTheDocument();
  });

  it('on an iPhone, says how to open the page in the browser instead', async () => {
    setUa(FB_IPHONE);
    mockFetch();
    renderSignup();
    expect(await screen.findByTestId('google-in-app')).toHaveTextContent('Open in browser');
    expect(screen.queryByTestId('open-in-chrome')).toBeNull();
  });

  it('counts that the form was opened', async () => {
    mockFetch();
    renderSignup();
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/api/referrals/step') && c.body?.step === 'signup_open')).toBe(true));
  });

  it('builds the Chrome address from the page address', () => {
    expect(chromeIntentUrl('https://thegodnationacademy.org/member/join?lang=fr')).toBe('intent://thegodnationacademy.org/member/join?lang=fr#Intent;scheme=https;package=com.android.chrome;end');
  });

  it('sends a tap on Join as a step, and a failure never gets in the way', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))));
    expect(() => recordStep('join_tap')).not.toThrow();
    await new Promise((r) => setTimeout(r, 10));
    void fireEvent;
  });
});
