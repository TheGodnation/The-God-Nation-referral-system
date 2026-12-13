import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MyNotificationsBox } from '../components/assembly/MyNotificationsBox';

const push = vi.hoisted(() => ({
  check: vi.fn(),
  enable: vi.fn(),
}));
vi.mock('../lib/push', () => ({
  checkPushOnThisDevice: push.check,
  enablePushNotifications: push.enable,
  prefetchPushKey: vi.fn(() => Promise.resolve({ configured: true, publicKey: 'k' })),
}));

function renderBox() {
  return render(
    <MemoryRouter>
      <MyNotificationsBox />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  push.check.mockReset();
  push.enable.mockReset();
});

describe('My notifications box (assembly page)', () => {
  it('already on: only a green "Notifications are on", nothing to ask', async () => {
    push.check.mockResolvedValue('subscribed');
    renderBox();
    expect(await screen.findByTestId('my-notifications-on')).toHaveTextContent('Notifications are on');
    expect(screen.queryByTestId('my-notifications-check')).toBeNull();
    expect(screen.queryByTestId('my-notifications-turn-on')).toBeNull();
  });

  it('off: plain reason and "Check my notifications"; checking shows the steps, and "Turn on now" turns them on', async () => {
    push.check.mockResolvedValue('not_subscribed');
    push.enable.mockImplementation(async (opts: { onGranted?: () => void }) => {
      opts.onGranted?.();
      return { ok: true };
    });
    renderBox();
    const box = await screen.findByTestId('my-notifications-off');
    expect(box).toHaveTextContent('Turn on notifications and your phone will tell you when something happens in the community.');
    expect(box).toHaveTextContent('If they are off, you will not know what is happening.');
    // The list of examples (a teaching, a prayer, a message) is not there.
    expect(box).not.toHaveTextContent(/a teaching/i);
    fireEvent.click(screen.getByTestId('my-notifications-check'));
    expect(await screen.findByTestId('my-notifications-steps')).toHaveTextContent('Tap Allow');
    fireEvent.click(screen.getByTestId('my-notifications-turn-on'));
    expect(await screen.findByTestId('my-notifications-on')).toBeInTheDocument();
    expect(push.enable).toHaveBeenCalledTimes(1);
  });

  it('checking when they have meanwhile been turned on shows the green line', async () => {
    push.check.mockResolvedValueOnce('not_subscribed').mockResolvedValueOnce('subscribed');
    renderBox();
    fireEvent.click(await screen.findByTestId('my-notifications-check'));
    expect(await screen.findByTestId('my-notifications-on')).toBeInTheDocument();
  });

  it('blocked in the phone: points to the phone-settings guide', async () => {
    push.check.mockResolvedValue('denied');
    renderBox();
    fireEvent.click(await screen.findByTestId('my-notifications-check'));
    await waitFor(() => expect(screen.getByText(/settings/i)).toBeInTheDocument());
    expect(screen.queryByTestId('my-notifications-turn-on')).toBeNull();
  });
});
