import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

const push = vi.hoisted(() => ({ status: 'not_subscribed' as string, enable: vi.fn() }));
vi.mock('../lib/push', () => ({
  checkPushOnThisDevice: async () => push.status,
  enablePushNotifications: (...a: unknown[]) => push.enable(...a),
  prefetchPushKey: async () => ({ configured: true, publicKey: 'k' }),
}));

import { NotificationsAskScreen, SHOW_AFTER_SECONDS, LOOK_FOR_QUESTION_AFTER_MS, askIsDue } from '../components/member/NotificationsAskScreen';

const DAY = 24 * 60 * 60 * 1000;
const KEY = 'godnation:notifyAsk:v2';

async function wait(seconds: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(seconds * 1000);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  push.status = 'not_subscribed';
  push.enable.mockReset();
  window.history.replaceState({}, '', '/member/chats');
});
afterEach(() => {
  vi.useRealTimers();
});

describe('Asking to turn on notifications (full screen, a few seconds after the member is inside)', () => {
  it('comes after 25 seconds, with a warm message and one big button: no "Not now", no "tap Allow"', async () => {
    push.enable.mockResolvedValue({ ok: true });
    render(<NotificationsAskScreen />);
    await wait(SHOW_AFTER_SECONDS - 2);
    expect(screen.queryByTestId('notify-ask')).toBeNull();
    await wait(4);
    const dialog = screen.getByTestId('notify-ask');
    expect(dialog).toHaveTextContent("Don't miss any updates in the community");
    expect(dialog).toHaveTextContent('Without notifications, you will not hear when someone writes to you, when a teaching starts, or when your group meets.');
    expect(dialog).toHaveTextContent('Turn on notifications');
    expect(dialog).not.toHaveTextContent(/not now/i);
    expect(dialog).not.toHaveTextContent(/allow/i);
    expect(screen.queryByTestId('notify-ask-later')).toBeNull();
    fireEvent.click(screen.getByTestId('notify-ask-yes'));
    await wait(0);
    expect(screen.queryByTestId('notify-ask')).toBeNull();
    expect(push.enable).toHaveBeenCalledTimes(1);
  });

  it('goes away the moment "Allow" is given, without waiting for the connection to finish', async () => {
    push.enable.mockImplementation((opts: { onGranted?: () => void }) => {
      opts.onGranted?.();
      return new Promise(() => {});
    });
    render(<NotificationsAskScreen />);
    await wait(SHOW_AFTER_SECONDS + 1);
    fireEvent.click(screen.getByTestId('notify-ask-yes'));
    await wait(0);
    expect(screen.queryByTestId('notify-ask')).toBeNull();
  });

  it('shows where to find the browser’s question when it is not answered after a few seconds', async () => {
    push.enable.mockImplementation(() => new Promise(() => {}));
    render(<NotificationsAskScreen />);
    await wait(SHOW_AFTER_SECONDS + 1);
    fireEvent.click(screen.getByTestId('notify-ask-yes'));
    expect(screen.queryByTestId('notify-ask-look')).toBeNull();
    await wait(LOOK_FOR_QUESTION_AFTER_MS / 1000 + 0.1);
    expect(screen.getByTestId('notify-ask-look')).toHaveTextContent('next to the web address');
    expect(screen.getByTestId('notify-ask-look')).not.toHaveTextContent(/not now/i);
  });

  it('says it did not work, rather than turning for ever, when connecting fails', async () => {
    push.enable.mockResolvedValue({ ok: false, reason: 'failed' });
    render(<NotificationsAskScreen />);
    await wait(SHOW_AFTER_SECONDS + 1);
    fireEvent.click(screen.getByTestId('notify-ask-yes'));
    await wait(0);
    expect(screen.getByRole('alert')).toHaveTextContent('Could not turn on notifications');
    expect(screen.getByTestId('notify-ask-yes')).not.toBeDisabled();
  });

  it('a tap outside the card closes it, a tap on the card does not, and it does not come back for a day', async () => {
    const { unmount } = render(<NotificationsAskScreen />);
    await wait(SHOW_AFTER_SECONDS + 1);
    fireEvent.click(screen.getByTestId('notify-ask-card'));
    expect(screen.getByTestId('notify-ask')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('notify-ask'));
    expect(screen.queryByTestId('notify-ask')).toBeNull();
    unmount();
    render(<NotificationsAskScreen />);
    await wait(SHOW_AFTER_SECONDS + 5);
    expect(screen.queryByTestId('notify-ask')).toBeNull();
  });

  it('the Back gesture also closes it (nobody is stuck) and it does not come back for a day', async () => {
    const { unmount } = render(<NotificationsAskScreen />);
    await wait(SHOW_AFTER_SECONDS + 1);
    expect(screen.getByTestId('notify-ask')).toBeInTheDocument();
    // Back: the added history step is taken away and the page stays.
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.queryByTestId('notify-ask')).toBeNull();
    unmount();
    render(<NotificationsAskScreen />);
    await wait(SHOW_AFTER_SECONDS + 5);
    expect(screen.queryByTestId('notify-ask')).toBeNull();
  });

  it('comes back after 1 day, then 3 days, then 7 days, and after that once every week', () => {
    const now = Date.now();
    expect(askIsDue(now)).toBe(true); // never shown
    localStorage.setItem(KEY, JSON.stringify({ count: 1, last: now - DAY + 1000 }));
    expect(askIsDue(now)).toBe(false);
    localStorage.setItem(KEY, JSON.stringify({ count: 1, last: now - DAY - 1000 }));
    expect(askIsDue(now)).toBe(true);
    localStorage.setItem(KEY, JSON.stringify({ count: 2, last: now - 2 * DAY }));
    expect(askIsDue(now)).toBe(false);
    localStorage.setItem(KEY, JSON.stringify({ count: 2, last: now - 3 * DAY - 1000 }));
    expect(askIsDue(now)).toBe(true);
    localStorage.setItem(KEY, JSON.stringify({ count: 3, last: now - 6 * DAY }));
    expect(askIsDue(now)).toBe(false);
    localStorage.setItem(KEY, JSON.stringify({ count: 3, last: now - 7 * DAY - 1000 }));
    expect(askIsDue(now)).toBe(true);
    // After the 7 days: once a week, for as long as notifications are off.
    localStorage.setItem(KEY, JSON.stringify({ count: 4, last: now - 6 * DAY }));
    expect(askIsDue(now)).toBe(false);
    localStorage.setItem(KEY, JSON.stringify({ count: 9, last: now - 7 * DAY - 1000 }));
    expect(askIsDue(now)).toBe(true);
  });

  it('never shows when notifications are already on, blocked, or cannot be turned on here', async () => {
    for (const status of ['subscribed', 'denied', 'unsupported', 'ios_needs_home_screen']) {
      push.status = status;
      localStorage.clear();
      const { unmount } = render(<NotificationsAskScreen />);
      await wait(SHOW_AFTER_SECONDS + 5);
      expect(screen.queryByTestId('notify-ask')).toBeNull();
      unmount();
    }
  });

  it('waits while the member is typing, and on pages where nothing may interrupt (an exam, a payment)', async () => {
    render(<NotificationsAskScreen />);
    await wait(SHOW_AFTER_SECONDS - 3);
    act(() => {
      document.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await wait(5);
    expect(screen.queryByTestId('notify-ask')).toBeNull();
    await wait(4);
    expect(screen.getByTestId('notify-ask')).toBeInTheDocument();
  });

  it('does not come on an exam or payment page', async () => {
    window.history.replaceState({}, '', '/member/exams/abc');
    render(<NotificationsAskScreen />);
    await wait(SHOW_AFTER_SECONDS + 10);
    expect(screen.queryByTestId('notify-ask')).toBeNull();
  });
});
