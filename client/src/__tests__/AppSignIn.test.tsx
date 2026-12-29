import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import i18n from '../i18n';
import { MemberAppSignInPage } from '../pages/MemberAppSignInPage';
import { GoogleOrOpenInBrowser } from '../components/GoogleOrOpenInBrowser';
import { api } from '../lib/api';

vi.mock('../lib/MemberAuthContext', () => ({ useMemberAuth: () => ({ member: { name: 'Marie Example', personId: 'p' }, loading: false, refresh: async () => {}, logout: async () => {} }) }));
vi.mock('../components/PageShell', () => ({ PageShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  delete (window as never as Record<string, unknown>).ReactNativeWebView;
  delete (window as never as Record<string, unknown>).__GN_NATIVE;
  await i18n.changeLanguage('en');
});

const page = (query: string) => render(<MemoryRouter initialEntries={[`/member/app-sign-in${query}`]}><MemberAppSignInPage /></MemoryRouter>);

describe('signing in to the app through the browser', () => {
  it('hands the signed-in person back to the app that asked, only on their tap', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ code: 'abc123abc123abc123abc123' });
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    page(`?c=${'a'.repeat(64)}&s=godnationtest`);
    expect(screen.getByText('You are signed in as Marie Example.')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Continue in the app'));
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith('godnationtest://signin?code=abc123abc123abc123abc123'));
    expect(post).toHaveBeenCalledWith('/api/mobile/auth/handover', { challenge: 'a'.repeat(64) });
    vi.unstubAllGlobals();
  });

  it('refuses an address that did not come from the app', () => {
    page(`?c=${'a'.repeat(64)}&s=evil`);
    expect(screen.queryByText('Continue in the app')).toBeNull();
    expect(screen.getByText('Please start again from the God Nation app.')).toBeTruthy();
  });

  it('inside a newer app, "Continue with Google" asks the app to open the browser', () => {
    const sent: string[] = [];
    (window as never as Record<string, unknown>).ReactNativeWebView = { postMessage: (m: string) => sent.push(m) };
    (window as never as Record<string, unknown>).__GN_NATIVE = { google: true };
    render(<GoogleOrOpenInBrowser onSignedIn={() => {}} onCodeRequired={() => {}}><p>form</p></GoogleOrOpenInBrowser>);
    fireEvent.click(screen.getByTestId('app-google-button'));
    expect(sent).toEqual([JSON.stringify({ type: 'gn-google' })]);
    expect(screen.getByText('form')).toBeTruthy();
  });
});
