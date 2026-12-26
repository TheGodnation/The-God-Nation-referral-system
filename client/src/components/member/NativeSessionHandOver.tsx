import { useEffect } from 'react';
import { api } from '../../lib/api';
import { isNativeShell, nativeHasSession, noteAppSignedIn, nativePlatform, postToNative } from '../../lib/nativeShell';

// Inside the phone app only: once the member is signed in on the page and the app does not yet hold its own sign-in, the page asks
// the server for the app's tokens and hands them to the app (which keeps them in the phone's secure storage). After that the app
// opens the website signed in by itself with a one-time code. On the web this does nothing.
export function NativeSessionHandOver() {
  useEffect(() => {
    if (!isNativeShell()) return;
    noteAppSignedIn(); // from now on a signed-out person here gets the sign-in page, not the newcomer's Welcome screen
    if (nativeHasSession()) return;
    let cancelled = false;
    void api
      .post<{ accessToken: string; refreshToken: string; expiresIn: number }>('/api/mobile/auth/from-session', { platform: nativePlatform() })
      .then((t) => {
        if (!cancelled && t?.accessToken && t?.refreshToken) postToNative({ type: 'gn-session', accessToken: t.accessToken, refreshToken: t.refreshToken, expiresIn: t.expiresIn });
      })
      .catch(() => {
        /* the member simply signs in again next time */
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return null;
}
