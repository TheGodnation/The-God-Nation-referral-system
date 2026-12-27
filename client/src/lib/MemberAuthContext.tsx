import { clearCommentOutbox } from './commentOutbox';
import { clearPostOutbox } from './postOutbox';
import { setAppBadgeCount } from './appBadge';
import { postToNative } from './nativeShell';
import { rememberSex } from './personSex';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, NetworkError } from './api';
import { deleteAllFor } from './offlineStore';
import { setReadCacheOwner } from './readCache';
import { clearAllDrafts, pruneDrafts } from './drafts';
import { clearAllOutboxes, dropUnownedOutboxes } from './chatSync';
import { clearAllPending } from './pendingUploads';

export interface CurrentMember {
  name: string;
  email: string;
  preferredLanguage: 'en' | 'fr';
  locationCountry: string | null;
  locationCity: string | null;
  locationArea: string | null;
  locationRegion?: string | null;
  locationDivision?: string | null;
  locationSubdivision?: string | null;
  locationQuarter?: string | null;
  // false only for a brand-new sign-up who still has to fill in their
  // details; missing (older server) is treated as complete.
  profileComplete?: boolean;
  // false when the member still has to accept the current Terms of Use and Privacy Policy;
  // missing (older server, or the saved offline copy) is treated as accepted.
  termsAccepted?: boolean;
  personId?: string;
  // True only for the central admin's own member profile (carries the assembly tools).
  isCentralAdmin?: boolean;
  // May record teachings to post later: the central admin, or a teacher the central admin allowed in a group.
  canTeach?: boolean;
  // Path of the member's own profile picture, or null when they have none.
  photoUrl?: string | null;
  /** Brother or sister (for the avatar when there is no photo); null until chosen. */
  sex?: 'MALE' | 'FEMALE' | null;
  // The wide picture at the top of the member's wall, and a short line
  // about themselves.
  coverUrl?: string | null;
  bio?: string | null;
  // When the account was created (ISO). Missing (older server, or the saved offline copy) means "not new".
  joinedAt?: string | null;
}

interface MemberAuthContextValue {
  member: CurrentMember | null;
  loading: boolean;
  /** True once the server has answered with this member's full details (until then `member` may be the short copy kept on the phone). */
  verified: boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

// The member signed in last on this phone (a few details only), for opening
// the app without internet. Cleared when they sign out or the server says
// nobody is signed in.
const LAST_MEMBER = 'member:last';

function remember(member: CurrentMember | null) {
  try {
    if (member?.personId) {
      const { name, email, preferredLanguage, personId, profileComplete, photoUrl, sex } = member;
      // The member's own avatar shows at once everywhere.
      if (personId && sex) rememberSex(personId, sex);
      localStorage.setItem(LAST_MEMBER, JSON.stringify({ name, email, preferredLanguage, personId, profileComplete, photoUrl, sex }));
    } else {
      localStorage.removeItem(LAST_MEMBER);
    }
  } catch {
    // Storage unavailable: the app simply needs the internet to open.
  }
}

function remembered(): CurrentMember | null {
  try {
    const raw = localStorage.getItem(LAST_MEMBER);
    if (!raw) return null;
    const m = JSON.parse(raw);
    return m && typeof m.personId === 'string'
      ? { locationCountry: null, locationCity: null, locationArea: null, ...m }
      : null;
  } catch {
    return null;
  }
}

// Phase 3C: entirely separate from AuthContext (Admin/Leader) — its own
// state, its own API calls (/api/member/auth/*), never shares a value with
// the Admin/Leader `user` context.
const MemberAuthContext = createContext<MemberAuthContextValue>({
  member: null,
  loading: true,
  verified: false,
  refresh: async () => {},
  logout: async () => {},
});

export function MemberAuthProvider({ children }: { children: ReactNode }) {
  // Opening the app: the member signed in last on this phone is used at once (WhatsApp style), so the saved chats, books and
  // screens show straight away; the server is asked in the background and corrects it (a member who was signed out goes back
  // to the sign-in page as soon as the server says so).
  const [member, setMember] = useState<CurrentMember | null>(() => {
    const m = remembered();
    // Set now (not in an effect), so the very first readings of the screens can already use this member's saved copies.
    setReadCacheOwner(m?.personId ?? null);
    return m;
  });
  const [loading, setLoading] = useState(() => remembered() === null);
  const [checked, setChecked] = useState(false);
  const [verified, setVerified] = useState(false);

  // Bumped on sign-out: a check with the server that started before it must not bring the member back when it answers.
  const signOuts = useRef(0);
  // A check still running when this provider has gone (the screen closed) must not save anything afterwards.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function refresh() {
    const startedAt = signOuts.current;
    // Only the first check (with nobody remembered) shows "loading"; later checks happen quietly.
    if (!checked && member === null) setLoading(true);
    try {
      let res: { member: CurrentMember | null };
      try {
        res = await api.get<{ member: CurrentMember | null }>('/api/member/auth/me');
      } catch {
        // One immediate retry: the server has an intermittent, momentary
        // database reconnect blip (recurring "Error in PostgreSQL
        // connection: Closed" on the server) that clears itself within a
        // second. Without this, a first page load that happens to land on
        // that exact instant leaves `member` stuck at null for the whole
        // visit — nothing else ever calls refresh() again.
        await new Promise((r) => setTimeout(r, 800));
        res = await api.get<{ member: CurrentMember | null }>('/api/member/auth/me');
      }
      // GET /api/member/auth/me never 401s — "not signed in" always comes
      // back as a normal 200 with member: null, handled right here. So
      // anything reaching the catch below (after the retry above also
      // failed) is a transient failure, never a real "you are logged out"
      // signal — it must not bounce an already-signed-in member to the
      // login screen and discard whatever they were in the middle of doing.
      if (signOuts.current !== startedAt || !mounted.current) return;
      setMember(res.member);
      remember(res.member);
      setVerified(res.member !== null);
    } catch (err) {
      // Intentionally left as-is: keep whatever `member` we already had.
      // With no internet at all (the app opened offline), use the member
      // who was signed in last time on this phone, so their downloaded
      // books still open; the server checks again once it is reachable.
      if (err instanceof NetworkError) setMember((current) => current ?? remembered());
    } finally {
      setLoading(false);
      setChecked(true);
    }
  }

  async function logout() {
    signOuts.current += 1;
    await api.post('/api/member/auth/logout');
    // The next person must not see this member's red number on the icon (and the phone app forgets its sign-in).
    setAppBadgeCount(0);
    postToNative({ type: 'gn-signed-out' });
    const personId = member?.personId;
    setMember(null);
    remember(null);
    // Books and documents downloaded for this member leave the phone with them.
    if (personId) void deleteAllFor(personId);
    // Unsent drafts leave the phone too, so the next person never sees them.
    clearAllDrafts();
    // So do messages still waiting for network: they must never be sent from the next person's account.
    clearAllOutboxes();
    clearCommentOutbox();
    void clearPostOutbox();
    // And files still being sent in a chat.
    void clearAllPending();
    // So do the lists kept for offline use (Learn, the School and its books).
    try {
      for (const k of Object.keys(localStorage)) if (/^(school|school-book|exam-world):/.test(k)) localStorage.removeItem(k);
    } catch {
      // Storage unavailable: nothing was kept.
    }
  }

  // The saved copies of what this member read are kept under their name (see lib/readCache.ts).
  useEffect(() => {
    setReadCacheOwner(member?.personId ?? null);
  }, [member?.personId]);

  useEffect(() => {
    pruneDrafts();
    dropUnownedOutboxes();
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <MemberAuthContext.Provider value={{ member, loading, verified, refresh, logout }}>{children}</MemberAuthContext.Provider>;
}

export function useMemberAuth() {
  return useContext(MemberAuthContext);
}
