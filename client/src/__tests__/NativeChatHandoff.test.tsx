import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

// Inside the phone app the assembly chat is shown on the app's own screen; the page shows nothing and goes back when it is closed.
// Everywhere else (and when the app or the server says no) the website's own chat opens as before.
const posted: object[] = [];
let nativeChatFlag: boolean | undefined = true;
vi.mock('../lib/usePublicSettings', () => ({
  usePublicSettings: () => ({ loaded: true, content: {}, nativeChat: nativeChatFlag, chatWallpaper: undefined }),
}));
vi.mock('../lib/api', async (orig) => {
  const real = await orig<typeof import('../lib/api')>();
  return { ...real, api: { get: vi.fn(async () => ({ items: [], hasMore: false, unreadCount: 0, isAdministrator: false, canPost: true })), post: vi.fn(async () => ({})), put: vi.fn(async () => ({})), delete: vi.fn(async () => ({})), patch: vi.fn(async () => ({})) } };
});

type W = Window & { ReactNativeWebView?: unknown; __GN_NATIVE?: unknown };
const win = window as W;
function enterApp(chat: boolean, chatPrivate = false) {
  win.ReactNativeWebView = { postMessage: (m: string) => posted.push(JSON.parse(m)) };
  win.__GN_NATIVE = { push: 'granted', hasSession: true, version: '2.0.0', platform: 'android', chat, chatPrivate };
}

async function page(path = '/member/chats/group/g1') {
  const { MemberGroupChatPage } = await import('../pages/MemberGroupChatPage');
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/member/chats" element={<div data-testid="list">list</div>} />
        <Route path="/member/chats/group/:communityId" element={<MemberGroupChatPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  posted.length = 0;
  nativeChatFlag = true;
});
afterEach(() => {
  delete win.ReactNativeWebView;
  delete win.__GN_NATIVE;
  vi.resetModules();
  window.history.replaceState({}, '', '/');
});

describe('the assembly chat inside the phone app', () => {
  it('asks the app for its own screen and shows nothing itself', async () => {
    enterApp(true);
    await page();
    await waitFor(() => expect(posted).toEqual([{ type: 'gn-open-chat', communityId: 'g1', lang: 'en' }]));
    expect(screen.getByTestId('native-chat-handed')).toBeTruthy();
  });

  it('goes back to the chat list when the app closes its screen (no history to go back to)', async () => {
    enterApp(true);
    await page();
    await waitFor(() => expect(posted).toHaveLength(1));
    await act(async () => {
      window.dispatchEvent(new Event('gn-native-chat-closed'));
    });
    await waitFor(() => expect(screen.getByTestId('list')).toBeTruthy());
  });

  it('uses the website chat when the app has no chat screen, when the server switch is off, or with ?web=1', async () => {
    enterApp(false);
    await page();
    expect(screen.queryByTestId('native-chat-handed')).toBeNull();
    expect(posted).toEqual([]);
  });

  it('the server switch off sends the app back to the website chat', async () => {
    enterApp(true);
    nativeChatFlag = false;
    await page();
    expect(screen.queryByTestId('native-chat-handed')).toBeNull();
    expect(posted).toEqual([]);
  });

  it('?web=1 (the app\'s "Open in web") keeps the website chat', async () => {
    enterApp(true);
    window.history.replaceState({}, '', '/member/chats/group/g1?web=1');
    await page('/member/chats/group/g1?web=1');
    expect(screen.queryByTestId('native-chat-handed')).toBeNull();
    expect(posted).toEqual([]);
  });

  it('a normal browser never talks to an app', async () => {
    await page();
    expect(screen.queryByTestId('native-chat-handed')).toBeNull();
    expect(posted).toEqual([]);
  });
});

describe('a private chat inside the phone app', () => {
  async function privatePage(path = '/member/chats/private/c9') {
    const { MemberPrivateChatPage } = await import('../pages/MemberPrivateChatPage');
    return render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/member/chats" element={<div data-testid="list">list</div>} />
          <Route path="/member/chats/private/:conversationId" element={<MemberPrivateChatPage />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it('asks the app for its own screen (named p:id) when the app says it can show private chats', async () => {
    enterApp(true, true);
    await privatePage();
    await waitFor(() => expect(posted).toEqual([{ type: 'gn-open-chat', communityId: 'p:c9', lang: 'en' }]));
    expect(screen.getByTestId('native-chat-handed')).toBeTruthy();
    await act(async () => {
      window.dispatchEvent(new Event('gn-native-chat-closed'));
    });
    await waitFor(() => expect(screen.getByTestId('list')).toBeTruthy());
  });

  it('an app that only shows assembly chats, the server switch, ?web=1 and a browser keep the website chat', async () => {
    enterApp(true, false); // an older app: assembly chats only
    await privatePage();
    expect(screen.queryByTestId('native-chat-handed')).toBeNull();
    expect(posted).toEqual([]);
  });

  it('the server switch off keeps the website chat', async () => {
    enterApp(true, true);
    nativeChatFlag = false;
    await privatePage();
    expect(screen.queryByTestId('native-chat-handed')).toBeNull();
    expect(posted).toEqual([]);
  });
});
