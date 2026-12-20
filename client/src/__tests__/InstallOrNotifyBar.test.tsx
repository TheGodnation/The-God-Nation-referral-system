import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

const state = vi.hoisted(() => ({
  install: { installed: false, canPrompt: false, ios: false, android: false, inAppBrowser: false, install: vi.fn(async () => true) },
  status: 'not_subscribed' as string,
}));
vi.mock('../lib/installPrompt', () => ({ useInstallPrompt: () => state.install }));
vi.mock('../lib/push', () => ({ checkPushOnThisDevice: async () => state.status }));
vi.mock('../components/member/EnableNotificationsBanner', () => ({ EnableNotificationsBanner: () => <p data-testid="old-notify-bar">old bar</p> }));

import { InstallOrNotifyBar } from '../components/member/InstallOrNotifyBar';
import i18n from '../i18n';

const UA = window.navigator.userAgent;
const setUa = (ua: string) => Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true });
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1';

beforeEach(async () => {
  await i18n.changeLanguage('en');
  sessionStorage.clear();
  state.install = { installed: false, canPrompt: false, ios: false, android: false, inAppBrowser: false, install: vi.fn(async () => true) };
  state.status = 'not_subscribed';
  window.history.replaceState({}, '', '/member/chats');
});
afterEach(() => {
  setUa(UA);
  delete (navigator as any).share;
});

function iphone(status = 'ios_needs_home_screen') {
  setUa(IPHONE);
  state.install = { ...state.install, ios: true };
  state.status = status;
}

describe('Install strip (Chats / Updates)', () => {
  it('Android with the browser install prompt and notifications already on: one thin strip, the button opens the browser install question', async () => {
    state.status = 'subscribed';
    state.install = { ...state.install, canPrompt: true, android: true };
    render(<InstallOrNotifyBar compact />);
    expect(await screen.findByTestId('install-strip')).toHaveTextContent('Install the app to get community updatesKnow when someone writes to you, when a teaching starts or when your group meets.');
    expect(screen.queryByTestId('old-notify-bar')).toBeNull();
    fireEvent.click(screen.getByTestId('install-strip-button'));
    expect(state.install.install).toHaveBeenCalled();
    expect(screen.queryByTestId('ios-install')).toBeNull();
  });

  it('Android with notifications still off: notifications come first, the usual bar stays and there is no install strip', async () => {
    state.status = 'not_subscribed';
    state.install = { ...state.install, canPrompt: true, android: true };
    render(<InstallOrNotifyBar compact />);
    expect(await screen.findByTestId('old-notify-bar')).toBeInTheDocument();
    expect(screen.queryByTestId('install-strip')).toBeNull();
  });

  it('Android where notifications are blocked: the usual bar (with its guidance) stays', async () => {
    state.status = 'denied';
    state.install = { ...state.install, canPrompt: true, android: true };
    render(<InstallOrNotifyBar compact />);
    expect(await screen.findByTestId('old-notify-bar')).toBeInTheDocument();
  });

  it('already installed (or in the Play app): the notifications bar stays as it was', () => {
    state.install = { ...state.install, installed: true, canPrompt: true };
    render(<InstallOrNotifyBar />);
    expect(screen.getByTestId('old-notify-bar')).toBeInTheDocument();
    expect(screen.queryByTestId('install-strip')).toBeNull();
  });

  it('a browser that cannot install (no prompt): the notifications bar stays', () => {
    render(<InstallOrNotifyBar />);
    expect(screen.getByTestId('old-notify-bar')).toBeInTheDocument();
  });

  it('opened inside another app (Facebook, WhatsApp...): nothing can be installed, the notifications bar stays', async () => {
    iphone();
    state.install = { ...state.install, inAppBrowser: true };
    await act(async () => {
      render(<InstallOrNotifyBar />);
    });
    expect(screen.getByTestId('old-notify-bar')).toBeInTheDocument();
  });

  it('has no ✕: the strip stays until the app is installed', async () => {
    state.status = 'subscribed';
    state.install = { ...state.install, canPrompt: true };
    render(<InstallOrNotifyBar />);
    await screen.findByTestId('install-strip');
    expect(screen.queryByLabelText('Close')).toBeNull();
    expect(screen.getByTestId('install-strip')).not.toHaveTextContent('✕');
  });
});

describe('iPhone in Safari', () => {
  it('shows the strip (not the old bar) and never opens the card by itself', async () => {
    iphone();
    render(<InstallOrNotifyBar compact />);
    expect(await screen.findByTestId('install-strip')).toBeInTheDocument();
    expect(screen.queryByTestId('old-notify-bar')).toBeNull();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(screen.queryByTestId('ios-install')).toBeNull();
  });

  it('nothing flashes before the phone is checked', async () => {
    iphone();
    let container!: HTMLElement;
    act(() => {
      container = render(<InstallOrNotifyBar />).container;
    });
    expect(container).toBeEmptyDOMElement();
    await act(async () => {});
  });

  it('an iPhone Home Screen app on an old iOS keeps the old bar (installing would not help)', async () => {
    iphone('ios_too_old');
    render(<InstallOrNotifyBar />);
    expect(await screen.findByTestId('old-notify-bar')).toBeInTheDocument();
  });

  it('the strip button opens the 3-step card with the line to look for, the share button, "Do it later" and the arrow', async () => {
    iphone();
    (navigator as any).share = vi.fn(async () => {});
    render(<InstallOrNotifyBar compact />);
    fireEvent.click(await screen.findByTestId('install-strip-button'));
    const card = screen.getByTestId('ios-install-card');
    expect(card).toHaveTextContent('Install The God Nation on your iPhone to get community updates');
    expect(card).toHaveTextContent('On iPhone, notifications work only from the installed app. It takes 3 steps.');
    expect(card).toHaveTextContent('Tap the blue button below to open the Share menu.');
    expect(screen.getByTestId('ios-install-line')).toHaveTextContent('Add to Home Screen');
    expect(card).toHaveTextContent('Tap it, then tap Add. Done.');
    expect(screen.getByTestId('ios-install-share')).toHaveTextContent(/open the share menu/i);
    expect(screen.queryByTestId('ios-install-later')).toBeNull();
    expect(card).not.toHaveTextContent('Do it later');
    expect(screen.getByTestId('ios-install-arrow')).toBeInTheDocument();
    expect(screen.queryByTestId('ios-install-after')).toBeNull();
  });

  it('the big button opens the iPhone Share menu; the card stays open whether the member cancels or not, with a line for coming back', async () => {
    iphone();
    const share = vi.fn(async (_data: unknown) => {
      throw new DOMException('cancelled', 'AbortError');
    });
    (navigator as any).share = share;
    render(<InstallOrNotifyBar compact />);
    fireEvent.click(await screen.findByTestId('install-strip-button'));
    fireEvent.click(screen.getByTestId('ios-install-share'));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(share.mock.calls[0][0]).toMatchObject({ url: `${window.location.origin}/member/chats` });
    expect(screen.getByTestId('ios-install-card')).toBeInTheDocument();
    expect(screen.getByTestId('ios-install-after')).toHaveTextContent('Added it? Open the God Nation icon on your Home Screen.');
    // The member can use the button again.
    fireEvent.click(screen.getByTestId('ios-install-share'));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(2));
  });

  it('a phone without the share feature gets the manual step instead of the button', async () => {
    iphone();
    render(<InstallOrNotifyBar compact />);
    fireEvent.click(await screen.findByTestId('install-strip-button'));
    expect(screen.queryByTestId('ios-install-share')).toBeNull();
    expect(screen.getByTestId('ios-install-card')).toHaveTextContent('Tap the Share button at the bottom of Safari.');
  });

  it('a tap outside the card and Esc close it; the strip stays (there is no "later" button)', async () => {
    iphone();
    render(<InstallOrNotifyBar compact />);
    const open = async () => fireEvent.click(await screen.findByTestId('install-strip-button'));
    await open();
    fireEvent.click(screen.getByTestId('ios-install-card'));
    expect(screen.getByTestId('ios-install')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ios-install'));
    await waitFor(() => expect(screen.queryByTestId('ios-install')).toBeNull());
    await open();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('ios-install')).toBeNull());
    expect(screen.getByTestId('install-strip')).toBeInTheDocument();
  });

  it('the phone Back gesture closes the card and stays on the page', async () => {
    iphone();
    render(<InstallOrNotifyBar compact />);
    fireEvent.click(await screen.findByTestId('install-strip-button'));
    expect(window.history.state).toMatchObject({ gnInstallCard: true });
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() => expect(screen.queryByTestId('ios-install')).toBeNull());
    expect(window.location.pathname).toBe('/member/chats');
  });

  it('the French card says the same, with the French wording', async () => {
    await i18n.changeLanguage('fr');
    iphone();
    (navigator as any).share = vi.fn(async () => {});
    render(<InstallOrNotifyBar compact />);
    expect(await screen.findByTestId('install-strip')).toHaveTextContent('Installez l’application pour recevoir les actualités de la communauté');
    fireEvent.click(screen.getByTestId('install-strip-button'));
    const card = screen.getByTestId('ios-install-card');
    expect(card).toHaveTextContent('Installez The God Nation sur votre iPhone pour recevoir les actualités de la communauté');
    expect(card).toHaveTextContent('Touchez-la, puis touchez Ajouter. C’est fait.');
    expect(card).not.toHaveTextContent('Plus tard');
  });
});
