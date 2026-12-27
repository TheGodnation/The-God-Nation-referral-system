import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

// Inside the phone app the Chats page is the app's own; the page behind it only says who is signed in. Everywhere else, with the switch
// off on the server, or with "?web=1", the website's page opens as before.
const posted: any[] = [];
let listFlag: boolean | undefined = true;
vi.mock('../lib/usePublicSettings', () => ({ usePublicSettings: () => ({ loaded: true, content: {}, nativeChatList: listFlag }) }));
vi.mock('../lib/MemberAuthContext', () => ({ useMemberAuth: () => ({ member: { personId: 'p1', name: 'Ada Lovelace', photoUrl: '/api/people/p1/photo?v=1', sex: 'FEMALE' }, loading: false }) }));
vi.mock('../lib/api', async (orig) => {
  const real = await orig<typeof import('../lib/api')>();
  return { ...real, api: { get: vi.fn(async (p: string) => (p.startsWith('/api/notifications') ? { items: [1, 2, 3].map((n) => ({ id: String(n), type: 'POST_LIKED', readAt: null })), unreadCount: 3 } : p.includes('my-leader') ? { leader: { personId: 'l1', name: 'Ben', photoUrl: null } } : { items: [], unreadCount: 0 })), post: vi.fn(async () => ({})) } };
});

type W = Window & { ReactNativeWebView?: unknown; __GN_NATIVE?: unknown; __GN_GO?: (p: string) => void };
const win = window as W;
function enterApp(chatList: boolean) {
  win.ReactNativeWebView = { postMessage: (m: string) => posted.push(JSON.parse(m)) };
  win.__GN_NATIVE = { push: 'granted', hasSession: true, version: '2.0.0', platform: 'android', chat: true, chatPrivate: true, chatList };
}
async function open(path = '/member/chats') {
  const { MemberChatsPage } = await import('../pages/MemberChatsPage');
  const { NativePages } = await import('../components/member/NativePages');
  return render(
    <MemoryRouter initialEntries={[path]}>
      <NativePages />
      <Routes>
        <Route path="/member/chats" element={<MemberChatsPage />} />
        <Route path="/member/learn" element={<div data-testid="learn" />} />
      </Routes>
    </MemoryRouter>,
  );
}
const chats = () => posted.filter((m) => m.type === 'gn-chats');

beforeEach(() => {
  posted.length = 0;
  listFlag = true;
});
afterEach(() => {
  delete win.ReactNativeWebView;
  delete win.__GN_NATIVE;
  vi.resetModules();
});

describe('the Chats page inside the phone app', () => {
  it('asks the app for its own page, says who is signed in and the number of the bell', async () => {
    enterApp(true);
    await open();
    expect(screen.getByTestId('native-chats-handed')).toBeTruthy();
    await waitFor(() => expect(chats().at(-1)).toEqual({ type: 'gn-chats', show: true, lang: 'en', firstName: 'Ada', photoUrl: '/api/people/p1/photo?v=1', sex: 'FEMALE', isNew: expect.any(Boolean), leaderId: 'l1' }));
    await waitFor(() => expect(posted).toContainEqual({ type: 'gn-bell', count: 3 }));
  });

  it('the app can go to another page without loading the website again; its own page is then put away', async () => {
    enterApp(true);
    await open();
    await waitFor(() => expect(win.__GN_GO).toBeTypeOf('function'));
    await act(async () => win.__GN_GO!('/member/learn'));
    expect(screen.getByTestId('learn')).toBeTruthy();
    expect(chats().at(-1)).toEqual({ type: 'gn-chats', show: false });
  });

  it('uses the website page in an older app, with the switch off (the app is told), and with ?web=1', async () => {
    enterApp(false);
    let r = await open();
    expect(screen.queryByTestId('native-chats-handed')).toBeNull();
    expect(chats()).toEqual([]);
    r.unmount();
    enterApp(true);
    listFlag = false;
    r = await open();
    expect(screen.queryByTestId('native-chats-handed')).toBeNull();
    await waitFor(() => expect(chats()).toEqual([{ type: 'gn-chats', show: false, off: true }]));
    r.unmount();
    listFlag = true;
    await open('/member/chats?web=1');
    expect(screen.queryByTestId('native-chats-handed')).toBeNull();
    expect(chats().filter((m) => m.show)).toEqual([]);
  });
});
