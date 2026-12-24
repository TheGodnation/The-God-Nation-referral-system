import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { EnableNotificationsBanner, bannerShowsThisVisit } from '../components/member/EnableNotificationsBanner';

function mockFetch(responses: Record<string, { status: number; body: unknown }>) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const key = Object.keys(responses).find((k) => {
        const [m, path] = k.split(' ');
        return m === method && url.includes(path);
      });
      const res = key ? responses[key] : { status: 404, body: { error: 'not found' } };
      return Promise.resolve({
        ok: res.status < 300,
        status: res.status,
        headers: { get: () => 'application/json' },
        json: async () => res.body,
      });
    }),
  );
}

function mockPushPlumbing({ alreadySubscribed = false }: { alreadySubscribed?: boolean } = {}) {
  const subscription = { endpoint: 'https://push.example/ep-1', keys: { p256dh: 'p', auth: 'a' }, toJSON: () => ({ endpoint: 'https://push.example/ep-1', keys: { p256dh: 'p', auth: 'a' } }), unsubscribe: vi.fn() };
  const pushManager = {
    getSubscription: vi.fn().mockResolvedValue(alreadySubscribed ? subscription : null),
    subscribe: vi.fn().mockResolvedValue(subscription),
  };
  const registration = { pushManager };
  vi.stubGlobal('PushManager', function PushManager() {});
  Object.defineProperty(global.navigator, 'serviceWorker', {
    configurable: true,
    value: { ready: Promise.resolve(registration), getRegistration: vi.fn().mockResolvedValue(registration) },
  });
  return { pushManager };
}

function mockUserAgent(ua: string) {
  Object.defineProperty(global.navigator, 'userAgent', { configurable: true, value: ua });
}

const IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

function mockNotificationGlobal(initialPermission: NotificationPermission, requestResult: NotificationPermission) {
  const requestPermission = vi.fn().mockResolvedValue(requestResult);
  (global as any).Notification = { permission: initialPermission, requestPermission };
  return requestPermission;
}

const ORIGINAL_UA = navigator.userAgent;

afterEach(() => {
  vi.unstubAllGlobals();
  delete (global as any).Notification;
  delete (global.navigator as any).serviceWorker;
  mockUserAgent(ORIGINAL_UA);
  localStorage.clear();
  sessionStorage.clear();
});

describe('EnableNotificationsBanner', () => {
  it('says what to do (no button) when the browser cannot receive notifications at all', async () => {
    delete (global as any).Notification;
    render(<EnableNotificationsBanner />);
    expect(await screen.findByText(/This browser can't receive notifications/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Turn on notifications' })).not.toBeInTheDocument();
  });

  it('tells an iPhone user in Safari to add the app to the Home Screen first', async () => {
    delete (global as any).Notification;
    mockUserAgent(IPHONE_SAFARI);
    render(<EnableNotificationsBanner />);
    expect(await screen.findByText(/only work from the app on your Home Screen/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Turn on notifications' })).not.toBeInTheDocument();
  });

  it('renders nothing once this device is really subscribed, and re-confirms the subscription with the server', async () => {
    mockNotificationGlobal('granted', 'granted');
    mockPushPlumbing({ alreadySubscribed: true });
    mockFetch({ 'POST /push/subscribe': { status: 201, body: { ok: true } } });
    const { container } = render(<EnableNotificationsBanner />);
    await waitFor(() => {
      expect(vi.mocked(fetch).mock.calls.some(([url, init]) => String(url).includes('/push/subscribe') && init?.method === 'POST')).toBe(true);
    });
    expect(container).toBeEmptyDOMElement();
  });

  it('on the profile page, a phone with notifications on can send itself a test alert and is told what happened', async () => {
    mockNotificationGlobal('granted', 'granted');
    mockPushPlumbing({ alreadySubscribed: true });
    mockFetch({ 'POST /push/subscribe': { status: 201, body: { ok: true } }, 'POST /push/test': { status: 200, body: { devices: 1, sent: 1, expired: 0, failed: 0 } } });
    render(<EnableNotificationsBanner rule="always" />);
    expect(await screen.findByTestId('notifications-on')).toHaveTextContent('Notifications are on on this phone.');
    fireEvent.click(screen.getByTestId('notifications-self-test'));
    expect(await screen.findByTestId('notifications-self-test-result')).toHaveTextContent('You should see it on your phone');
    expect(vi.mocked(fetch).mock.calls.some(([url, init]) => String(url).includes('/push/test') && init?.method === 'POST')).toBe(true);
  });

  it('inside the phone app, the test alert also says whether the app is connected to the server', async () => {
    // The app answers the "register again" message at once, with the reason it gives.
    (window as any).ReactNativeWebView = {
      postMessage: () => {
        (window as any).__GN_NATIVE = { push: 'granted', diag: 'no phone address: test reason' };
        window.dispatchEvent(new Event('gn-native-state'));
      },
    };
    (window as any).__GN_NATIVE = { push: 'granted' };
    try {
      mockNotificationGlobal('granted', 'granted');
      mockPushPlumbing({ alreadySubscribed: true });
      mockFetch({ 'POST /push/test': { status: 200, body: { devices: 2, sent: 2, expired: 0, failed: 0, appDevices: 0 } } });
      render(<EnableNotificationsBanner rule="always" />);
      fireEvent.click(await screen.findByTestId('notifications-self-test'));
      expect(await screen.findByTestId('notifications-app-known')).toHaveTextContent('not connected to the server yet');
      expect(screen.getByTestId('notifications-app-known')).toHaveTextContent('no phone address: test reason');
    } finally {
      delete (window as any).ReactNativeWebView;
      delete (window as any).__GN_NATIVE;
    }
  });

  it('keeps asking when "Allow" was granted but this device has no push subscription', async () => {
    mockNotificationGlobal('granted', 'granted');
    mockPushPlumbing({ alreadySubscribed: false });
    render(<EnableNotificationsBanner />);
    expect(await screen.findByRole('button', { name: 'Turn on notifications' })).toBeInTheDocument();
  });

  it('keeps showing a "blocked" message (no button) when permission was already denied at the browser level', async () => {
    mockNotificationGlobal('denied', 'denied');
    mockPushPlumbing();
    render(<EnableNotificationsBanner />);
    expect(await screen.findByText(/blocked on this device/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Turn on notifications' })).not.toBeInTheDocument();
  });

  it('prompts, subscribes, and hides itself once the member enables notifications', async () => {
    mockNotificationGlobal('default', 'granted');
    mockPushPlumbing();
    mockFetch({
      'GET /push/vapid-public-key': { status: 200, body: { configured: true, publicKey: 'BPUBLICKEYVALUE' } },
      'POST /push/subscribe': { status: 201, body: { ok: true } },
    });

    render(<EnableNotificationsBanner />);
    fireEvent.click(await screen.findByRole('button', { name: 'Turn on notifications' }));

    await waitFor(() => {
      expect(screen.queryByText('Turn on notifications and get what matters to you, straight to your phone: community events, teachings and announcements, messages from friends and leaders.')).not.toBeInTheDocument();
    });
  });

  it('shows an error and stays visible if the server has no VAPID keys configured', async () => {
    mockNotificationGlobal('default', 'granted');
    mockPushPlumbing();
    mockFetch({
      'GET /push/vapid-public-key': { status: 200, body: { configured: false, publicKey: null } },
    });

    render(<EnableNotificationsBanner />);
    fireEvent.click(await screen.findByRole('button', { name: 'Turn on notifications' }));

    expect(await screen.findByText('Could not turn on notifications. Please try again.')).toBeInTheDocument();
  });

  it('switches to the "blocked" message (no button) when the member denies the browser permission prompt', async () => {
    mockNotificationGlobal('default', 'denied');
    mockPushPlumbing();

    render(<EnableNotificationsBanner />);
    fireEvent.click(await screen.findByRole('button', { name: 'Turn on notifications' }));

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Turn on notifications' })).not.toBeInTheDocument();
    });
    expect(screen.getByText(/blocked on this device/)).toBeInTheDocument();
  });

  it('stays closed while moving between pages in the same visit, rests for a few days, and then comes back', async () => {
    mockNotificationGlobal('default', 'granted');
    mockPushPlumbing();

    const first = render(<EnableNotificationsBanner />);
    fireEvent.click(await screen.findByLabelText('Hide for now'));
    first.unmount();

    // Another page in the same visit.
    const second = render(<EnableNotificationsBanner />);
    await new Promise((r) => setTimeout(r, 0));
    expect(second.container).toBeEmptyDOMElement();
    second.unmount();

    // Next visit straight away: it rests (at most twice a week, 3 days apart).
    sessionStorage.clear();
    const resting = render(<EnableNotificationsBanner />);
    await new Promise((r) => setTimeout(r, 30));
    expect(resting.container).toBeEmptyDOMElement();
    resting.unmount();

    // Four days later it is back.
    sessionStorage.clear();
    localStorage.setItem('notifyBannerShownAt', JSON.stringify([Date.now() - 4 * 24 * 60 * 60 * 1000]));
    render(<EnableNotificationsBanner />);
    expect(await screen.findByRole('button', { name: 'Turn on notifications' })).toBeInTheDocument();
  });
});


describe('how often the banner shows', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const NOW = new Date('2026-11-23T08:00:00Z').getTime();

  it('shows when the app is opened, at most twice in 7 days and at least 3 days apart, and keeps its answer for the whole visit', () => {
    // first visit: shows, and the answer stays the same while moving between pages
    expect(bannerShowsThisVisit(NOW)).toBe(true);
    expect(bannerShowsThisVisit(NOW + 1000)).toBe(true);
    // another visit (a new session) only 1 day later: resting
    sessionStorage.clear();
    expect(bannerShowsThisVisit(NOW + DAY)).toBe(false);
    expect(bannerShowsThisVisit(NOW + DAY + 1000)).toBe(false);
    // 3 days later: the second time this week
    sessionStorage.clear();
    expect(bannerShowsThisVisit(NOW + 3 * DAY)).toBe(true);
    // two already in the last 7 days: rests until the first one is more than a week old
    sessionStorage.clear();
    expect(bannerShowsThisVisit(NOW + 5 * DAY)).toBe(false);
    sessionStorage.clear();
    expect(bannerShowsThisVisit(NOW + 6.9 * DAY)).toBe(false);
    sessionStorage.clear();
    expect(bannerShowsThisVisit(NOW + 7.1 * DAY)).toBe(true); // the first one has aged out, the second is 4 days old
  });

  it('does not show on a visit that is resting, but the Me page version (always) still does and cannot be closed', async () => {
    mockNotificationGlobal('default', 'granted');
    mockPushPlumbing({ alreadySubscribed: false });
    localStorage.setItem('notifyBannerShownAt', JSON.stringify([Date.now() - DAY]));
    const resting = render(<EnableNotificationsBanner />);
    await new Promise((r) => setTimeout(r, 30));
    expect(resting.container).toBeEmptyDOMElement();
    resting.unmount();

    render(<EnableNotificationsBanner rule="always" />);
    expect(await screen.findByRole('button', { name: 'Turn on notifications' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    expect(screen.getByText(/Community events, teachings and announcements, messages from friends and leaders, straight to your phone\./)).toBeInTheDocument();
  });

  it('never shows to someone who already has notifications, and does not count that as a showing', async () => {
    mockNotificationGlobal('granted', 'granted');
    mockPushPlumbing({ alreadySubscribed: true });
    mockFetch({ 'POST /push/subscribe': { status: 201, body: { ok: true } } });
    const { container } = render(<EnableNotificationsBanner />);
    await new Promise((r) => setTimeout(r, 30));
    expect(container).toBeEmptyDOMElement();
    expect(localStorage.getItem('notifyBannerShownAt')).toBeNull();
  });
});
