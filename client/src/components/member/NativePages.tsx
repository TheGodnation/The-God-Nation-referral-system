import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { hideNativeChats, isNativeShell, letAppNavigate } from '../../lib/nativeShell';

// Inside the phone app: lets the app change the page of the website without loading it again, and makes sure the app's own Chats page
// never covers another page (the sign-in page, the details form, a post...). On the web it does nothing.
export function NativePages() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  useEffect(() => letAppNavigate((path) => navigate(path)), [navigate]);
  useEffect(() => {
    if (isNativeShell() && pathname !== '/member/chats') hideNativeChats();
  }, [pathname]);
  return null;
}

/** For something the member must answer first, shown in the place of the Chats page (the Terms). */
export function HideAppChats() {
  useEffect(() => {
    if (isNativeShell()) hideNativeChats();
  }, []);
  return null;
}
