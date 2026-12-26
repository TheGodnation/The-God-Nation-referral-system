import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

let member: object | null = null;
vi.mock('../lib/MemberAuthContext', () => ({ useMemberAuth: () => ({ member, loading: false, verified: true, refresh: vi.fn(), logout: vi.fn() }) }));
vi.mock('../lib/AuthContext', () => ({ useAuth: () => ({ user: null, loading: false }) }));
vi.mock('../lib/trackVisit', () => ({ recordStep: vi.fn() }));
import { RequireMember } from '../components/RequireMember';
import { MemberAppWelcomePage } from '../pages/MemberAppWelcomePage';
import { noteAppSignedIn, signedOutPath } from '../lib/nativeShell';

type W = Window & { ReactNativeWebView?: unknown };
const win = window as W;
const enterApp = () => {
  win.ReactNativeWebView = { postMessage: () => {} };
};
function open(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/member/chats" element={member ? <p>chats</p> : <RequireMember><p>chats</p></RequireMember>} />
        <Route path="/member/hello" element={<MemberAppWelcomePage />} />
        <Route path="/member/login" element={<p>sign-in page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  member = null;
  localStorage.clear();
});
afterEach(() => {
  delete win.ReactNativeWebView;
});

describe("the phone app's first screen for a newcomer", () => {
  it('opens on Welcome, with Join first and the way in for members', () => {
    enterApp();
    open('/member/chats');
    expect(screen.getByTestId('app-welcome')).toBeInTheDocument();
    expect(screen.getByTestId('app-welcome-join')).toHaveAttribute('href', '/member/join');
    expect(screen.getByTestId('app-welcome-signin')).toHaveAttribute('href', '/member/login');
  });

  it('goes to the sign-in page once somebody has been signed in on this phone', () => {
    enterApp();
    noteAppSignedIn();
    open('/member/chats');
    expect(screen.getByText('sign-in page')).toBeInTheDocument();
  });

  it('changes nothing on the website', () => {
    expect(signedOutPath()).toBe('/member/login');
    open('/member/chats');
    expect(screen.getByText('sign-in page')).toBeInTheDocument();
  });

  it('takes a signed-in member straight to Chats', () => {
    enterApp();
    member = { name: 'A', personId: 'p1' };
    open('/member/hello');
    expect(screen.getByText('chats')).toBeInTheDocument();
  });
});
