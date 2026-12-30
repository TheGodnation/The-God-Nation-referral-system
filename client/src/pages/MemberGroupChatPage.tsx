import { MutedBanner, type MuteInfo } from '../components/chat/MutedBanner';
import { ReactionsSheet, type ReactorList } from '../components/ReactionsSheet';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { GroupPeopleStrip, useGroupPeople } from '../components/assembly/GroupPeople';
import { FounderMessageBar } from '../components/chat/FounderMessageSign';
import { useFounderMessage } from '../lib/founderMessage';
import { useTranslation } from 'react-i18next';
import { api, ApiError, NetworkError, RequestCancelled } from '../lib/api';
import { AUTO_OLDER_RETRY_MS, nearTop, notFilled } from '../lib/autoOlder';
import { refreshAfterSend } from '../lib/chatRefresh';
import { KEPT_WAIT_MS, keepUnread, loadThread, saveThread } from '../lib/chatCache';
import { isOfflineError } from '../lib/offlineStore';
import { appendNew, applyRecent, lastServerId, newClientId, useAdaptivePoll, useOutbox, type RecentChange } from '../lib/chatSync';
import { useLivePoke } from '../lib/liveLine';
import { Avatar } from '../components/Avatar';
import { MessageBubble } from '../components/chat/MessageBubble';
import { resolveWallpaperStyle } from '../lib/wallpaper';
import { usePublicSettings } from '../lib/usePublicSettings';
import { ChatComposer, type OutgoingMessage } from '../components/chat/ChatComposer';
import { UploadingBubble } from '../components/chat/UploadingBubble';
import { useMediaUploads } from '../lib/useMediaUploads';
import { REACTIONS, canEditMessage, canUnsendMessage, type ChatMessage, type ChatReaction } from '../components/chat/types';
import { PinnedMessages, type ChatPin } from '../components/chat/PinnedMessages';
import { MyTurnStrip, useMyTurn } from '../components/chat/ScriptureTurn';
import { TeachingTodayStrip } from '../components/chat/TeachingTodayStrip';
import { TeachingLiveBanner } from '../components/chat/TeachingLiveBanner';
import { ChatSearch, DeleteSelectedSheet, EditSheet, ForwardSheet, SelectionBar, copyableText, findAndJump } from '../components/chat/ChatActions';
import { useMemberAuth } from '../lib/MemberAuthContext';
import { LiveCard } from '../components/chat/LiveCard';
import { isNativeShell, nativeChatSupported, onNativeChatClosed, openNativeChat } from '../lib/nativeShell';
import { draftKeyFor } from '../lib/drafts';
import { AssemblyAgreementCard } from '../components/chat/AssemblyAgreementCard';
import { TeachingFinishButton, TeachingRatingCard } from '../components/chat/TeachingRatingCard';
import { GatheringCard } from '../components/chat/GatheringCard';
import { DailyReadingCard, DailyReadingPostButton } from '../components/chat/DailyReadingCard';
import { bodyAsShown } from '../lib/shownBody';
import { postReliably } from '../lib/reliablePost';

interface MessagesResponse {
  items: ChatMessage[];
  hasMore: boolean;
  unreadCount: number;
  isAdministrator: boolean;
  canPost: boolean;
  agreementRequired?: boolean;
  mute?: MuteInfo | null;
  /** The central admin's switch: everyone writes, voice notes only, or only the central admin. */
  postingPolicy?: 'EVERYONE' | 'LEADERS_ONLY' | 'VOICE_ONLY' | 'ADMIN_ONLY';
  /** For the central admin: who is stopped from writing here. */
  stoppedPeople?: { personId: string; name: string }[];
  newerOverflow?: boolean;
  recent?: RecentChange[];
  memberCount?: number;
  onlineCount?: number;
  typing?: string[];
  recording?: { name: string; live: boolean }[];
}

interface InfoPerson {
  personId: string;
  name: string;
  photoUrl: string | null;
}

interface MessageInfo {
  status: 'sent' | 'delivered' | 'read';
  total: number;
  readBy: InfoPerson[];
  deliveredTo: InfoPerson[];
}

const POLL_MS = 6000;

function dayKey(iso: string) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/** Puts a fresh page of the newest messages together with what we already
 * have (older pages the member scrolled up to stay in place). */
function mergeLatest(prev: ChatMessage[], latest: ChatMessage[]): ChatMessage[] {
  const pending = prev.filter((m) => m.pending);
  if (latest.length === 0) return pending;
  const ids = new Set(latest.map((m) => m.id));
  const oldestLatest = latest[0].createdAt;
  const older = prev.filter((m) => !m.pending && !ids.has(m.id) && m.createdAt < oldestLatest);
  return [...older, ...latest, ...pending];
}

const TIP_KEY = 'chatTipSeen';

/** A one-time hint so people discover swipe-to-reply and hold-to-react. */
function ChatTip() {
  const { t } = useTranslation();
  const [show, setShow] = useState(() => {
    try {
      return localStorage.getItem(TIP_KEY) !== '1';
    } catch {
      return true;
    }
  });
  if (!show) return null;
  return (
    <div className="mx-auto mb-3 flex max-w-sm items-start gap-2 rounded-lg bg-[#fff5c4] px-3 py-2 text-xs text-slate-700 shadow-sm" role="note">
      <span className="flex-1">💡 {t('groupChat.tip')}</span>
      <button
        type="button"
        className="font-semibold text-slate-600"
        aria-label={t('groupChat.tip_close') ?? ''}
        onClick={() => {
          setShow(false);
          try {
            localStorage.setItem(TIP_KEY, '1');
          } catch {
            /* ignore */
          }
        }}
      >
        ✕
      </button>
    </div>
  );
}

// The WhatsApp-style group chat screen: full screen, bubbles, swipe to
// reply, hold for reactions, photos/videos/voice notes inline. New messages
// are checked every few seconds while the screen is open.
function MemberGroupChatPageWeb() {
  const { t, i18n } = useTranslation();
  const { chatWallpaper } = usePublicSettings();
  const { communityId = '' } = useParams();
  // The assembly's people for the line of faces under the name (kept on the phone, so it shows without internet).
  const { people: groupPeople } = useGroupPeople(communityId);
  // An unread private message from the National Coordinator: a thin gold line at the top of the chat, until it is read.
  const founderMessage = useFounderMessage();
  const { member } = useMemberAuth();
  const draftKey = draftKeyFor(member?.personId, `group:${communityId}`);
  const [groupName, setGroupName] = useState<string>('');
  const [groupPhoto, setGroupPhoto] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  // No internet: showing the last messages kept on this phone.
  const [offlineCopy, setOfflineCopy] = useState(false);
  const [notAllowed, setNotAllowed] = useState(false);
  // This person's own scripture teaching to come in this group, if they have one.
  const { turn: myTurn, reload: reloadTurn } = useMyTurn(communityId, !notAllowed);
  const teachingRef = useRef<(() => void) | null>(null);
  const [teachingRecording, setTeachingRecording] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  // Older pages open by themselves while scrolling up (see lib/autoOlder.ts).
  const olderBusy = useRef(false);
  const olderFailedAt = useRef(0);
  const [isAdministrator, setIsAdministrator] = useState(false);
  // Only the central admin's profile can post a teaching here.
  const [canPostTeaching, setCanPostTeaching] = useState(false);
  const navigate = useNavigate();
  const [canPost, setCanPost] = useState(true);
  const [mute, setMute] = useState<MuteInfo | null>(null);
  const [postingPolicy, setPostingPolicy] = useState<'EVERYONE' | 'LEADERS_ONLY' | 'VOICE_ONLY' | 'ADMIN_ONLY'>('EVERYONE');
  const [stoppedPeople, setStoppedPeople] = useState<{ personId: string; name: string }[]>([]);
  // A new member who has not agreed to this assembly's rules yet: reading and reacting only.
  const [mustAgree, setMustAgree] = useState(false);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [menuFor, setMenuFor] = useState<ChatMessage | null>(null);
  // Who reacted to a message (tapping its reactions).
  const [reactionsFor, setReactionsFor] = useState<ChatMessage | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [counts, setCounts] = useState<{ members: number; online: number } | null>(null);
  const [typingNames, setTypingNames] = useState<string[]>([]);
  const [recordingNow, setRecordingNow] = useState<{ name: string; live: boolean }[]>([]);
  const [info, setInfo] = useState<{ message: ChatMessage; data: MessageInfo | null } | null>(null);
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [forwarding, setForwarding] = useState<ChatMessage[] | null>(null);
  // Several messages ticked at once (to copy or forward together), like WhatsApp.
  const [selected, setSelected] = useState<string[]>([]);
  const [searching, setSearching] = useState(false);
  // Messages the central admin pinned to the top of this assembly's chat.
  const [pins, setPins] = useState<ChatPin[]>([]);
  const [canPin, setCanPin] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const keepOffsetFromBottom = useRef<number | null>(null);
  const lastReadId = useRef<string | null>(null);

  useEffect(() => {
    api
      .get<{ items: { communityId: string; communityName: string }[] }>('/api/member/me/community-memberships')
      .then((r) => setGroupName((cur) => cur || (r.items.find((m) => m.communityId === communityId)?.communityName ?? '')))
      .catch(() => {});
    // The group's picture and proper name (set by the admin), and what is pinned.
    const loadInfo = () =>
      api
        .get<{ name?: string | null; photoUrl?: string | null; canPostTeaching?: boolean; pins?: ChatPin[]; canPin?: boolean }>(`/api/communities/${communityId}/conversation`)
        .then((r) => {
          setCanPostTeaching(Boolean(r.canPostTeaching));
          if (r.name) setGroupName(r.name);
          setGroupPhoto(r.photoUrl ?? null);
          setPins(r.pins ?? []);
          setCanPin(Boolean(r.canPin));
        })
        .catch(() => {});
    void loadInfo();
    // Pins change rarely: look again now and then while the chat is open.
    const timer = window.setInterval(() => void loadInfo(), 60000);
    return () => window.clearInterval(timer);
  }, [communityId]);

  async function togglePin(m: ChatMessage) {
    setMenuFor(null);
    try {
      if (m.pinned) {
        const res = await api.delete<{ pins: ChatPin[] }>(`/api/communities/${communityId}/conversation/messages/${m.id}/pin`);
        setPins(res.pins);
        setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, pinned: false } : x)));
        showToast(t('pins.unpinned_toast'));
      } else {
        const res = await api.put<{ pins: ChatPin[] }>(`/api/communities/${communityId}/conversation/messages/${m.id}/pin`);
        setPins(res.pins);
        setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, pinned: true } : x)));
        showToast(t('pins.pinned_toast'));
      }
    } catch (err) {
      showToast(err instanceof ApiError && err.status === 409 ? t('pins.pin_limit') : t('groupChat.action_failed'));
    }
  }

  /** Pin or unpin every selected message in one go (the central admin only). */
  async function pinSelected(action: 'PIN' | 'UNPIN') {
    const ids = selectedMessages.map((m) => m.id);
    if (ids.length === 0) return;
    try {
      const res = await api.post<{ pins: ChatPin[]; changed: number }>(`/api/communities/${communityId}/conversation/pins`, { action, messageIds: ids });
      setPins(res.pins);
      setMessages((prev) => prev.map((x) => (ids.includes(x.id) ? { ...x, pinned: action === 'PIN' } : x)));
      setSelected([]);
      showToast(t(action === 'PIN' ? 'pins.pinned_many_toast' : 'pins.unpinned_many_toast', { count: ids.length }));
    } catch {
      showToast(t('groupChat.action_failed'));
    }
  }

  function markRead(items: ChatMessage[], unread: number) {
    const latest = items[items.length - 1];
    if (!latest || unread === 0 || lastReadId.current === latest.id) return;
    lastReadId.current = latest.id;
    keepUnread(member?.personId, { communityId }, 0);
    api.post(`/api/communities/${communityId}/conversation/read`, { messageId: latest.id }).catch(() => {});
  }

  // "Unread" goes down only as messages are really seen on the screen, not the moment the chat is opened: a member who
  // arrives with 25 new messages keeps seeing "25" on the Chats page until they have scrolled through all of them.
  // (Where the phone cannot tell what is on screen, opening the chat marks it read, as before.)
  const canObserve = typeof IntersectionObserver !== 'undefined';
  const unreadRef = useRef(0);
  const seen = useRef(new Set<string>());
  const readTimer = useRef(0);
  const jumpToUnread = useRef(false);
  const [showJump, setShowJump] = useState(false);

  /** The loaded messages, and the positions (oldest first) of the ones from others that this member has not read yet. */
  function unreadPositions(): { list: ChatMessage[]; idx: number[] } {
    const list = messagesRef.current.filter((m) => !m.pending && !m.queued);
    const idx: number[] = [];
    for (let i = list.length - 1; i >= 0 && idx.length < unreadRef.current; i--) {
      if (!list[i].kind && !list[i].isOwn) idx.push(i);
    }
    return { list, idx: idx.reverse() };
  }

  function advanceRead() {
    if (document.visibilityState === 'hidden' || unreadRef.current <= 0) return;
    const { list, idx } = unreadPositions();
    // Older unread messages are not loaded yet: wait until the member has scrolled up to them.
    if (idx.length < unreadRef.current || idx.length === 0) return;
    const firstUnseen = idx.find((i) => !seen.current.has(list[i].id));
    if (firstUnseen === idx[0]) return; // nothing read yet
    const upTo = firstUnseen === undefined ? list.length - 1 : firstUnseen - 1;
    const target = list[upTo];
    if (!target || lastReadId.current === target.id) return;
    lastReadId.current = target.id;
    unreadRef.current -= idx.filter((i) => i <= upTo).length;
    keepUnread(member?.personId, { communityId }, unreadRef.current);
    api.post(`/api/communities/${communityId}/conversation/read`, { messageId: target.id }).catch(() => {});
  }

  /** "Latest" button: the member chooses to skip ahead, so everything counts as read. */
  function jumpToLatest() {
    const el = scrollRef.current;
    if (el) el.scrollTo?.({ top: el.scrollHeight, behavior: 'smooth' });
    if (el && !el.scrollTo) el.scrollTop = el.scrollHeight;
    stickToBottom.current = true;
    const list = messagesRef.current.filter((m) => !m.pending && !m.queued);
    const latest = list[list.length - 1];
    if (latest && unreadRef.current > 0 && lastReadId.current !== latest.id) {
      lastReadId.current = latest.id;
      unreadRef.current = 0;
      keepUnread(member?.personId, { communityId }, 0);
      api.post(`/api/communities/${communityId}/conversation/read`, { messageId: latest.id }).catch(() => {});
    }
    setShowJump(false);
  }

  const messagesRef = useRef<ChatMessage[]>([]);
  messagesRef.current = messages;

  // Messages typed while offline: shown with 🕓, sent when the network is back.
  const outbox = useOutbox(
    member?.personId,
    `group:${communityId}`,
    (out, signal) => api.post(`/api/communities/${communityId}/conversation/messages`, out, { signal }).then(() => undefined),
    (tempId) => {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      pokeRef.current();
    },
    (tempId) => {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      showToast(t('groupChat.send_failed'));
    },
  );
  const queuedRef = useRef(outbox.queued);
  queuedRef.current = outbox.queued;
  // Messages being sent right now, so deleting one can stop it.
  const sending = useRef(new Map<string, AbortController>());
  const pokeRef = useRef<() => void>(() => {});

  // First load: the latest page. After that, only what is new (light on
  // data): `after` = the newest message we already have.
  // Whether the latest request for new messages failed (used to ask again after sending, see chatRefresh).
  const refreshFailed = useRef(false);
  const fetchLatest = useCallback(
    (first = false): Promise<boolean> => {
      const lastId = first ? null : lastServerId(messagesRef.current);
      const query = lastId ? `?after=${encodeURIComponent(lastId)}` : '';
      return api
        // When the kept messages are already on screen, a slow network gets only a short wait.
        .get<MessagesResponse>(`/api/communities/${communityId}/conversation/messages${query}`, first && keptShown.current ? { timeoutMs: KEPT_WAIT_MS } : undefined)
        .then((raw) => {
          refreshFailed.current = false;
          // A reply that is not a proper list of messages (a half-loaded or odd answer) is treated as "nothing new", never a crash.
          const res = { ...raw, items: Array.isArray(raw?.items) ? raw.items : [] } as MessagesResponse;
          if (lastId && res.newerOverflow) return fetchLatest(true);
          setMessages((prev) => {
            if (first) {
              const queued = queuedRef.current.map((q) => q.message).filter((q) => !prev.some((m) => m.id === q.id));
              return [...res.items, ...queued];
            }
            return lastId ? applyRecent(appendNew(prev, res.items), res.recent) : mergeLatest(prev, res.items);
          });
          if (first) setHasMore(res.hasMore);
          setIsAdministrator(res.isAdministrator);
          if (typeof res.memberCount === 'number') setCounts({ members: res.memberCount, online: res.onlineCount ?? 0 });
          setTypingNames(res.typing ?? []);
          setRecordingNow(res.recording ?? []);
          setCanPost(res.canPost !== false);
          setMute(res.mute ?? null);
          setPostingPolicy(res.postingPolicy ?? 'EVERYONE');
          setStoppedPeople(res.stoppedPeople ?? []);
          setMustAgree(res.agreementRequired === true);
          setLoadError(false);
          setOfflineCopy(false);
          unreadRef.current = res.unreadCount;
          if (!canObserve) markRead(res.items, res.unreadCount);
          else if (first && res.unreadCount > 0) jumpToUnread.current = true;
          return res.items.length > 0 || (res.typing ?? []).length > 0 || (res.recording ?? []).length > 0;
        })
        .catch((err) => {
          refreshFailed.current = true;
          if (err instanceof ApiError && (err.status === 403 || err.status === 404)) setNotAllowed(true);
          else if (first) {
            // No internet: the last messages kept on this phone, if there are any.
            const kept = isOfflineError(err) ? loadThread<{ name: string; photoUrl: string | null }>(member?.personId, `group:${communityId}`) : null;
            if (kept) {
              if (kept.other?.name) setGroupName((cur) => cur || kept.other.name);
              setGroupPhoto((cur) => cur ?? kept.other?.photoUrl ?? null);
              setMessages(kept.messages);
              setHasMore(false);
              setLoadError(false);
              setOfflineCopy(true);
            } else setLoadError(true);
          }
          return false;
        })
        .finally(() => first && setLoaded(true));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [communityId],
  );

  // Opening a chat: the last messages kept on this phone show at once (WhatsApp style); the server's answer then replaces them.
  const keptShown = useRef(false);
  useEffect(() => {
    stickToBottom.current = true;
    const kept = loadThread<{ name: string; photoUrl: string | null }>(member?.personId, `group:${communityId}`);
    keptShown.current = false;
    if (kept && kept.messages.length > 0) {
      keptShown.current = true;
      if (kept.other?.name) setGroupName((cur) => cur || kept.other.name);
      setGroupPhoto((cur) => cur ?? kept.other?.photoUrl ?? null);
      setMessages(kept.messages);
      setLoaded(true);
    }
    void fetchLatest(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchLatest]);

  // Keep the latest messages on the phone (a moment after they change), so this chat opens without internet.
  useEffect(() => {
    if (!loaded || notAllowed || offlineCopy || messages.length === 0) return;
    const timer = window.setTimeout(() => saveThread(member?.personId, `group:${communityId}`, { name: groupName, photoUrl: groupPhoto }, messages), 1500);
    return () => window.clearTimeout(timer);
  }, [messages, groupName, groupPhoto, loaded, notAllowed, offlineCopy, communityId, member?.personId]);

  // Switching the app's language: reload so messages come back translated
  // into the new one.
  const shownLanguage = useRef(i18n.language);
  useEffect(() => {
    if (shownLanguage.current === i18n.language) return;
    shownLanguage.current = i18n.language;
    void fetchLatest(true);
  }, [i18n.language, fetchLatest]);

  // Checks every few seconds while the chat is busy, up to every 30 s when quiet.
  const poke = useAdaptivePoll(() => fetchLatest(false), POLL_MS, loaded && !notAllowed);
  pokeRef.current = poke;
  // The live line: news in this chat is fetched at once.
  useLivePoke((p) => {
    if (p.k === '*' || (p.k === 'g' && p.id === communityId)) poke();
  });

  // Photos/videos/documents show in the chat at once with a progress
  // circle (UploadingBubble) and are posted when every file is up.
  const media = useMediaUploads(`/api/communities/${communityId}/attachments/authorize`, postMedia, member?.personId ? { owner: member.personId } : undefined);

  // Keep the view at the bottom for new messages, and in place when older
  // messages are added above.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (jumpToUnread.current && messages.length > 0) {
      jumpToUnread.current = false;
      const { list, idx } = unreadPositions();
      // Open at the first new message (when it is loaded and there is more than a screenful), like WhatsApp does.
      if (idx.length > 0 && idx.length === unreadRef.current && idx[0] < list.length - 3) {
        const node = el.querySelector(`[data-mid="${list[idx[0]].id}"]`) as HTMLElement | null;
        if (node) {
          stickToBottom.current = false;
          el.scrollTop = Math.max(0, node.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 8);
          setShowJump(true);
          return;
        }
      }
    }
    if (keepOffsetFromBottom.current !== null) {
      el.scrollTop = el.scrollHeight - keepOffsetFromBottom.current;
      keepOffsetFromBottom.current = null;
    } else if (stickToBottom.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, media.jobs.length]);


  // Which messages have really been on the screen (for "unread" above).
  useEffect(() => {
    const root = scrollRef.current;
    if (!canObserve || !root) return;
    const obs = new IntersectionObserver(
      (entries) => {
        let changed = false;
        for (const e of entries) {
          const id = e.isIntersecting ? (e.target as HTMLElement).dataset.mid : undefined;
          if (id && !seen.current.has(id)) {
            seen.current.add(id);
            changed = true;
          }
        }
        if (changed) {
          window.clearTimeout(readTimer.current);
          readTimer.current = window.setTimeout(advanceRead, 400);
        }
      },
      { root, threshold: 0.6 },
    );
    root.querySelectorAll('[data-mid]').forEach((n) => obs.observe(n));
    return () => {
      obs.disconnect();
      window.clearTimeout(readTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, loaded]);

  function onScroll() {
    const el = scrollRef.current;
    if (!el) return;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    setShowJump((cur) => (stickToBottom.current ? (cur ? false : cur) : unreadRef.current > 0 || cur));
    if (loaded && hasMore && nearTop(el)) loadOlder(true);
  }

  // A chat whose messages do not fill the screen cannot be scrolled up: bring in older ones by themselves until it does.
  useEffect(() => {
    const el = scrollRef.current;
    if (el && loaded && hasMore && notFilled(el)) loadOlder(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, hasMore, loaded]);

  /** Loads one page of older messages; false when there is nothing older. */
  function loadOlderPage(): Promise<boolean> {
    const first = messagesRef.current.find((m) => !m.pending);
    if (!first) return Promise.resolve(false);
    return api
      .get<MessagesResponse>(`/api/communities/${communityId}/conversation/messages?before=${first.id}`)
      .then((raw) => {
        const res = { ...raw, items: Array.isArray(raw?.items) ? raw.items : [] } as MessagesResponse;
        const el = scrollRef.current;
        if (el) keepOffsetFromBottom.current = el.scrollHeight - el.scrollTop;
        const next = [...res.items.filter((m) => !messagesRef.current.some((p) => p.id === m.id)), ...messagesRef.current];
        messagesRef.current = next;
        setMessages((prev) => [...res.items.filter((m) => !prev.some((p) => p.id === m.id)), ...prev]);
        setHasMore(res.hasMore);
        return res.hasMore && res.items.length > 0;
      });
  }

  function loadOlder(auto = false) {
    if (olderBusy.current || messages.length === 0) return;
    if (auto && Date.now() - olderFailedAt.current < AUTO_OLDER_RETRY_MS) return;
    olderBusy.current = true;
    setLoadingOlder(true);
    loadOlderPage()
      .catch(() => {
        olderFailedAt.current = Date.now();
        if (!auto) setToast(t('groupChat.load_failed'));
      })
      .finally(() => {
        olderBusy.current = false;
        setLoadingOlder(false);
      });
  }

  function openSearchResult(id: string) {
    setSearching(false);
    stickToBottom.current = false;
    void findAndJump(id, () => loadOlderPage().catch(() => false), jumpTo, () => showToast(t('groupChat.not_loaded')));
  }

  async function saveEdit(m: ChatMessage, body: string) {
    try {
      const res = await api.patch<{ body: string }>(`/api/communities/${communityId}/conversation/messages/${m.id}`, { body });
      setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, body: res.body, edited: true } : x)));
      setEditing(null);
    } catch (err) {
      setEditing(null);
      showToast(err instanceof ApiError && err.status === 400 ? t('chatActions.edit_too_late') : t('groupChat.action_failed'));
    }
  }

  async function unsend(m: ChatMessage) {
    setMenuFor(null);
    if (!window.confirm(t('chatActions.unsend_confirm') ?? '')) return;
    try {
      await api.post(`/api/communities/${communityId}/conversation/messages/${m.id}/unsend`);
      setMessages((prev) =>
        prev.map((x) =>
          x.id === m.id ? { ...x, deleted: true, deletedBySender: true, body: null, attachments: [], reactions: [], replyTo: null, edited: false, forwarded: false } : x,
        ),
      );
    } catch (err) {
      showToast(err instanceof ApiError && err.status === 400 ? t('chatActions.unsend_too_late') : t('groupChat.action_failed'));
    }
  }

  function showToast(text: string) {
    setToast(text);
    window.setTimeout(() => setToast((cur) => (cur === text ? null : cur)), 3500);
  }

  // The central admin's emergency tools: stop one person writing (or allow them again), and the group's writing switch.
  async function setWriting(personId: string, stop: boolean) {
    setMenuFor(null);
    try {
      await api.post(`/api/communities/${communityId}/conversation/${stop ? 'stop-writing' : 'allow-writing'}`, { personId });
      await fetchLatest(false);
    } catch (e) {
      window.alert(e instanceof ApiError ? e.message : t('groupChat.writing_failed'));
    }
  }
  async function send(outgoing: OutgoingMessage): Promise<boolean> {
    // The same ID goes with every try of this message (also the ones made later from the waiting list).
    const out: OutgoingMessage = outgoing.clientId ? outgoing : { ...outgoing, clientId: newClientId() };
    const tempId = `pending-${Date.now()}`;
    const reply = replyTo;
    const temp: ChatMessage = {
      id: tempId,
      senderName: t('groupChat.you'),
      isOwn: true,
      body: out.body ?? null,
      createdAt: new Date().toISOString(),
      deleted: false,
      attachments: [],
      pending: true,
      replyTo: reply
        ? {
            id: reply.id,
            senderName: reply.senderName,
            body: reply.body,
            deleted: reply.deleted,
            attachmentMimeType: reply.attachments[0]?.mimeType ?? null,
          }
        : null,
    };
    stickToBottom.current = true;
    setMessages((prev) => [...prev, temp]);
    setReplyTo(null);
    const controller = new AbortController();
    sending.current.set(tempId, controller);
    try {
      await api.post(`/api/communities/${communityId}/conversation/messages`, out, { signal: controller.signal });
      await refreshAfterSend(() => fetchLatest(false), () => refreshFailed.current);
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      poke();
      return true;
    } catch (err) {
      // Deleted by the person while it was being sent: nothing more to do (it is already out of the list).
      if (err instanceof RequestCancelled) return true;
      if (err instanceof NetworkError) {
        // No network: keep it with a 🕓 and send it when the network is back.
        setMessages((prev) => prev.map((m) => (m.id === tempId ? { ...m, queued: true } : m)));
        outbox.enqueue(tempId, out, temp);
        return true;
      }
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setReplyTo(reply);
      if (err instanceof ApiError && err.status === 503) showToast(t('groupChat.storage_off'));
      else if (err instanceof ApiError && err.status === 403 && err.code === 'AGREEMENT_REQUIRED') {
        setMustAgree(true);
        setCanPost(false);
      } else if (err instanceof ApiError && err.status === 403) showToast(t('groupChat.only_leaders'));
      else showToast(t('groupChat.send_failed'));
      return false;
    } finally {
      sending.current.delete(tempId);
    }
  }

  // Deletes a message that has not gone out yet: still being sent, or waiting for the network. It is taken out of the
  // list (and of the saved queue) and never sent.
  function cancelPending(m: ChatMessage) {
    if (!window.confirm(t('groupChat.cancel_sending_confirm') ?? '')) return;
    // It may have gone through while the question was open: then it is an ordinary message.
    if (!messagesRef.current.some((x) => x.id === m.id && x.pending)) {
      showToast(t('groupChat.cancel_sending_late'));
      return;
    }
    outbox.cancel(m.id);
    sending.current.get(m.id)?.abort();
    setMessages((prev) => prev.filter((x) => x.id !== m.id));
    showToast(t(m.queued ? 'groupChat.cancel_sending_done' : 'groupChat.cancel_sending_stopped'));
  }

  // Posts photos/videos/documents once they are uploaded. Their bubble is
  // already showing, so no extra "sending…" copy is added here.
  // "Send later": the central admin's two-language voice message is kept for this group and a time, instead of being sent now.
  async function schedule(out: OutgoingMessage, postAtIso: string): Promise<boolean> {
    try {
      await api.post('/api/member/scheduled-teachings', {
        communityId,
        postAt: postAtIso,
        liveTeaching: out.liveTeaching === true,
        clips: (out.attachments ?? []).map((a) => ({ language: a.language, storageKey: a.storageKey, mimeType: a.mimeType, byteSize: a.byteSize })),
      });
      return true;
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : t('groupChat.send_failed'));
      return false;
    }
  }

  async function postMedia(out: OutgoingMessage): Promise<boolean> {
    try {
      await postReliably(`/api/communities/${communityId}/conversation/messages`, out);
      stickToBottom.current = true;
      await refreshAfterSend(() => fetchLatest(false), () => refreshFailed.current);
      poke();
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.status === 503) showToast(t('groupChat.storage_off'));
      else if (err instanceof ApiError && err.status === 403) showToast(t('groupChat.only_leaders'));
      else showToast(t('groupChat.send_failed'));
      return false;
    }
  }

  function setReactions(messageId: string, reactions: ChatReaction[]) {
    setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, reactions } : m)));
  }

  async function react(m: ChatMessage, emoji: string) {
    setMenuFor(null);
    const mine = (m.reactions ?? []).find((r) => r.mine);
    try {
      const res =
        mine?.emoji === emoji
          ? await api.delete<{ reactions: ChatReaction[] }>(`/api/communities/${communityId}/conversation/messages/${m.id}/reaction`)
          : await api.put<{ reactions: ChatReaction[] }>(`/api/communities/${communityId}/conversation/messages/${m.id}/reaction`, { emoji });
      setReactions(m.id, res.reactions);
    } catch {
      showToast(t('groupChat.action_failed'));
    }
  }

  async function copy(m: ChatMessage) {
    setMenuFor(null);
    try {
      await navigator.clipboard.writeText(bodyAsShown(m) ?? '');
      showToast(t('groupChat.copied'));
    } catch {
      /* clipboard not available */
    }
  }

  async function openInfo(m: ChatMessage) {
    setMenuFor(null);
    setInfo({ message: m, data: null });
    try {
      const data = await api.get<MessageInfo>(`/api/communities/${communityId}/conversation/messages/${m.id}/info`);
      setInfo((cur) => (cur && cur.message.id === m.id ? { message: m, data } : cur));
    } catch {
      setInfo(null);
      showToast(t('groupChat.action_failed'));
    }
  }

  async function hideForMe(m: ChatMessage) {
    setMenuFor(null);
    if (!window.confirm(t('groupChat.hide_confirm') ?? '')) return;
    try {
      await api.post(`/api/communities/${communityId}/conversation/messages/${m.id}/hide`);
      setMessages((prev) => prev.filter((x) => x.id !== m.id));
    } catch {
      showToast(t('groupChat.action_failed'));
    }
  }

  async function removeForAll(m: ChatMessage, ratingCard: boolean | 'gathering' = false) {
    setMenuFor(null);
    if (!window.confirm((ratingCard === 'gathering' ? t('room.card_remove_confirm') : ratingCard ? t('teachingRota.card_remove_confirm') : t('groupChat.remove_confirm')) ?? '')) return;
    try {
      await api.delete(`/api/communities/${communityId}/conversation/messages/${m.id}`);
      setMessages((prev) =>
        prev.map((x) => (x.id === m.id ? { ...x, deleted: true, deletedBySender: false, body: null, attachments: [], reactions: [], replyTo: null } : x)),
      );
    } catch {
      showToast(t('groupChat.action_failed'));
    }
  }

  // 🗑️ in the selection bar: delete for everyone (own messages soon after sending, or any message for the central admin) / for me (own).
  const [deleting, setDeleting] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  async function deleteSelected(mode: 'everyone' | 'me') {
    setDeleteBusy(true);
    let failed = 0;
    for (const m of selectedMessages) {
      try {
        if (mode === 'me') {
          await api.post(`/api/communities/${communityId}/conversation/messages/${m.id}/hide`);
          setMessages((prev) => prev.filter((x) => x.id !== m.id));
        } else if (canUnsendMessage(m)) {
          await api.post(`/api/communities/${communityId}/conversation/messages/${m.id}/unsend`);
          setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, deleted: true, deletedBySender: true, body: null, attachments: [], reactions: [], replyTo: null, edited: false, forwarded: false } : x)));
        } else {
          await api.delete(`/api/communities/${communityId}/conversation/messages/${m.id}`);
          setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, deleted: true, deletedBySender: false, body: null, attachments: [], reactions: [], replyTo: null } : x)));
        }
      } catch {
        failed += 1;
      }
    }
    setDeleteBusy(false);
    setDeleting(false);
    setSelected([]);
    if (failed) showToast(t('groupChat.action_failed'));
  }

  function toggleSelect(m: ChatMessage) {
    setSelected((cur) => (cur.includes(m.id) ? cur.filter((x) => x !== m.id) : [...cur, m.id]));
  }

  // In the order they were written, whatever order they were ticked in.
  const selectedMessages = messages.filter((m) => selected.includes(m.id) && !m.deleted && !m.pending);

  async function copySelected() {
    const text = copyableText(selectedMessages, i18n.language.startsWith('fr') ? 'fr-FR' : 'en-GB');
    try {
      await navigator.clipboard.writeText(text);
      showToast(t('groupChat.copied'));
      setSelected([]);
    } catch {
      /* clipboard not available */
    }
  }

  function jumpTo(id: string) {
    const el = document.getElementById(`msg-${id}`);
    if (!el) {
      showToast(t('groupChat.not_loaded'));
      return;
    }
    el.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    setHighlightId(id);
    window.setTimeout(() => setHighlightId((cur) => (cur === id ? null : cur)), 1600);
  }

  function dayLabel(iso: string) {
    const d = new Date(iso);
    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);
    if (dayKey(iso) === dayKey(today.toISOString())) return t('groupChat.today');
    if (dayKey(iso) === dayKey(yesterday.toISOString())) return t('groupChat.yesterday');
    return d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
  }

  return (
    <div className="fixed inset-0 flex flex-col" style={resolveWallpaperStyle(chatWallpaper?.preset ?? null, chatWallpaper?.imageUrl ?? null)}>
      <header className="flex items-center gap-3 border-b border-slate-200 bg-white px-2 py-2 pt-[calc(env(safe-area-inset-top)+0.5rem)] text-slate-900 shadow">
        <Link to="/member/chats" aria-label={t('groupChat.back') ?? ''} className="px-2 text-2xl leading-none text-slate-700">
          ←
        </Link>
        <Link
          to={`/member/chats/group/${communityId}/info`}
          aria-label={t('groupChat.group_info') ?? ''}
          className="flex min-w-0 flex-1 items-center gap-3"
        >
        <Avatar name={groupName || '?'} photoUrl={groupPhoto} size={40} />
        <div className="min-w-0">
          <h1 className="truncate font-semibold">{groupName || t('groupChat.group')}</h1>
          <p className={`truncate text-xs ${typingNames.length || recordingNow.length ? 'font-semibold text-emerald-600' : 'text-slate-500'}`}>
            {recordingNow.length === 1
              ? t(recordingNow[0].live ? 'groupChat.recording_live' : 'groupChat.recording_one', { name: recordingNow[0].name })
              : recordingNow.length > 1
                ? t('groupChat.recording_many', { count: recordingNow.length })
                : typingNames.length === 1
              ? t('groupChat.typing_one', { name: typingNames[0] })
              : typingNames.length > 1
                ? t('groupChat.typing_many', { count: typingNames.length })
                : counts
                  ? t('groupChat.members_online', { members: counts.members, online: counts.online })
                  : t('groupChat.subtitle')}
          </p>
        </div>
        </Link>
        <button type="button" onClick={() => setSearching(true)} aria-label={t('chatActions.search') ?? ''} className="px-2 text-xl text-slate-700">
          🔍
        </button>
      </header>

      {founderMessage && <FounderMessageBar message={founderMessage} />}

      {/* Who is in the assembly: the leaders in gold rings, some members, "+N" and "Everyone ›" (opens the assembly's page). */}
      <GroupPeopleStrip communityId={communityId} people={groupPeople} />
      <LiveCard communityId={communityId} />

      <TeachingLiveBanner
        communityId={communityId}
        refreshKey={messages[messages.length - 1]?.id ?? null}
        onListen={(id) => {
          stickToBottom.current = false;
          void findAndJump(id, () => loadOlderPage().catch(() => false), jumpTo, () => showToast(t('groupChat.not_loaded')));
        }}
      />

      <TeachingTodayStrip communityId={communityId} />
      {!notAllowed && myTurn && !teachingRecording && <MyTurnStrip turn={myTurn} onChanged={() => void reloadTurn()} onRecord={!myTurn.kept && !mute && !mustAgree ? () => teachingRef.current?.() : undefined} />}

      <PinnedMessages pins={pins} onOpen={(id) => navigate(`/member/chats/group/${communityId}/pinned/${id}`)} />

      {selected.length > 0 && (
        <SelectionBar
          count={selected.length}
          canCopy={selectedMessages.some((m) => m.body)}
          onClose={() => setSelected([])}
          onCopy={() => void copySelected()}
          onForward={() => selectedMessages.length > 0 && setForwarding(selectedMessages)}
          onPin={canPin ? () => void pinSelected('PIN') : undefined}
          onUnpin={canPin ? () => void pinSelected('UNPIN') : undefined}
          onDelete={selectedMessages.length > 0 ? () => setDeleting(true) : undefined}
        />
      )}

      {searching && (
        <ChatSearch
          searchPath={`/api/communities/${communityId}/conversation/search`}
          onPick={openSearchResult}
          onClose={() => setSearching(false)}
        />
      )}

      <div ref={scrollRef} onScroll={onScroll} className="flex-1 overflow-y-auto overscroll-contain px-2 py-3" aria-live="polite">
        {offlineCopy && (
          <p className="mx-auto mb-2 max-w-xs rounded-lg bg-amber-50 p-2 text-center text-xs text-amber-900" data-testid="offline-copy">
            {t('groupChat.offline_copy')}
          </p>
        )}
        {!loaded && <p className="mt-10 text-center text-sm text-slate-500">{t('groupChat.loading')}</p>}
        {notAllowed && <p className="mx-auto mt-10 max-w-xs rounded-lg bg-white p-4 text-center text-sm text-slate-600">{t('groupChat.not_allowed')}</p>}
        {loadError && !notAllowed && (
          <div className="mx-auto mt-10 max-w-xs rounded-lg bg-white p-4 text-center text-sm">
            <p className="text-red-700">{t('groupChat.load_failed')}</p>
            <button type="button" className="mt-2 text-brand-700 underline" onClick={() => void fetchLatest(true)}>
              {t('groupChat.try_again')}
            </button>
          </div>
        )}

        {hasMore && (
          <div className="mb-3 text-center">
            <button type="button" onClick={() => loadOlder()} disabled={loadingOlder} className="rounded-full bg-white px-3 py-1 text-xs text-slate-600 shadow" data-testid="load-older">
              {loadingOlder ? t('groupChat.loading') : t('groupChat.load_older')}
            </button>
          </div>
        )}

        {loaded && !loadError && !notAllowed && messages.length === 0 && (
          <p className="mx-auto mt-10 max-w-xs rounded-lg bg-[#fff5c4] p-3 text-center text-sm text-slate-700">{t('groupChat.empty')}</p>
        )}

        {loaded && messages.length > 0 && <ChatTip />}

        <div className="space-y-1">
          {messages.map((m, i) => {
            const prev = messages[i - 1];
            const newDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt);
            const showSender = newDay || !prev || prev.senderName !== m.senderName || prev.isOwn !== m.isOwn;
            return (
              <div key={m.id} data-mid={m.id} className={showSender && !newDay ? 'pt-2' : ''}>
                {newDay && (
                  <div className="my-3 text-center">
                    <span className="rounded-md bg-white/90 px-3 py-1 text-xs text-slate-600 shadow-sm">{dayLabel(m.createdAt)}</span>
                  </div>
                )}
                {m.kind === 'JOINED' ? (
                  <div className="my-2 text-center" data-testid={`joined-${m.id}`}>
                    <span className="inline-block max-w-[90%] rounded-full bg-emerald-50 px-3 py-1 text-xs text-emerald-900 shadow-sm">
                      {m.body && /^\d+$/.test(m.body) ? (
                        t('groupChat.joined_many', { count: Number(m.body) })
                      ) : m.senderPersonId ? (
                        <>
                          <Link to={`/member/people/${m.senderPersonId}`} className="font-semibold underline">
                            {m.senderName}
                          </Link>{' '}
                          {t('groupChat.joined_one', { name: '' }).trim()}
                        </>
                      ) : (
                        t('groupChat.joined_one', { name: m.senderName })
                      )}
                    </span>
                  </div>
                ) : m.kind === 'GATHERING' ? (
                  // A meditation or prayer card: loaded and kept fresh by itself. A removed card leaves no trace.
                  m.deleted || !m.gathering ? null : <GatheringCard eventId={m.gathering.eventId} canRemoveAll={Boolean(member?.isCentralAdmin)} onRemove={member?.isCentralAdmin ? () => void removeForAll(m, 'gathering') : undefined} />
                ) : m.kind === 'DAILY_READING' ? (
                  m.deleted ? null : <DailyReadingCard messageId={m.id} initial={m.dailyCard} />
                ) : m.kind === 'TEACHING_RATING' ? (
                  // A removed card leaves no trace. Only the central admin sees a button to remove it (when nobody taught): group leaders
                  // often teach themselves, so they cannot remove a rating card.
                  m.deleted ? null : <TeachingRatingCard messageId={m.id} initial={m.ratingCard} onRemove={member?.isCentralAdmin ? () => void removeForAll(m, true) : undefined} />
                ) : (
                <MessageBubble
                  m={m}
                  mediaBase={`/api/communities/${communityId}/conversation`}
                  showSender={showSender}
                  highlighted={highlightId === m.id}
                  onReply={setReplyTo}
                  onMenu={setMenuFor}
                  onCancelPending={cancelPending}
                  onReact={react}
                  onJumpTo={jumpTo}
                  onOpenPhoto={setPhotoUrl}
                  onShowReactions={setReactionsFor}
                  selecting={selected.length > 0}
                  selected={selected.includes(m.id)}
                  onToggleSelect={toggleSelect}
                />
                )}
              </div>
            );
          })}
        </div>
        {media.jobs.length > 0 && (
          <div className="mt-1 space-y-1">
            {media.jobs.map((job) => (
              <UploadingBubble key={job.id} job={job} onCancel={() => media.cancel(job.id)} onRetry={() => media.retry(job.id)} />
            ))}
          </div>
        )}
      </div>

      {showJump && (
        <button
          type="button"
          onClick={jumpToLatest}
          className="absolute bottom-28 right-3 z-20 rounded-full bg-white px-3 py-2 text-sm font-semibold text-brand-800 shadow-lg ring-1 ring-brand-200"
          data-testid="jump-latest"
        >
          ↓ {t('groupChat.latest')}
        </button>
      )}

      {toast && (
        <div role="status" className="pointer-events-none absolute inset-x-0 bottom-28 flex justify-center px-4">
          <span className="rounded-full bg-slate-800/90 px-4 py-2 text-sm text-white">{toast}</span>
        </div>
      )}

      {!notAllowed && <TeachingFinishButton communityId={communityId} onPosted={() => void fetchLatest(false)} sending={media.jobs.some((j) => j.status !== 'failed')} />}
      {!notAllowed && <DailyReadingPostButton communityId={communityId} onPosted={() => void fetchLatest(false)} />}

      {!notAllowed && member?.isCentralAdmin && (postingPolicy === 'VOICE_ONLY' || postingPolicy === 'ADMIN_ONLY' || stoppedPeople.length > 0) && (
        <div className="space-y-1.5 border-t border-slate-200 bg-white px-3 py-2 text-xs" data-testid="writing-bar">
          {/* Who can write is changed on the group info page; here only a short reminder while it is restricted. */}
          {(postingPolicy === 'VOICE_ONLY' || postingPolicy === 'ADMIN_ONLY') && (
            <Link to={`/member/chats/group/${communityId}/info`} className="block font-semibold text-brand-800 underline" data-testid="writing-policy-note">
              {t(`groupChat.policy_${postingPolicy}`)} · {t('groupChat.who_writes_change')}
            </Link>
          )}
          {stoppedPeople.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-red-800" data-testid="stopped-list">
              <span className="font-semibold">🚫 {t('groupChat.stopped_here', { count: stoppedPeople.length })}</span>
              {stoppedPeople.map((p) => (
                <button key={p.personId} type="button" className="rounded-full border border-red-200 bg-red-50 px-2 py-0.5" onClick={() => void setWriting(p.personId, false)} data-testid={`allow-${p.personId}`}>
                  {p.name} · ✅ {t('groupChat.allow_writing')}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {!notAllowed &&
        (canPost || (myTurn && !myTurn.kept && !mute && !mustAgree) ? (
          <ChatComposer
            voiceOnly={(postingPolicy === 'VOICE_ONLY' && !member?.isCentralAdmin) || !canPost}
            turn={myTurn}
            turnOnly={!canPost}
            teachingRef={teachingRef}
            onTeachingRecording={setTeachingRecording}
            onTurnGiven={(posted) => {
              showToast(t(posted ? 'scripture.given' : 'scripture.kept_toast'));
              void reloadTurn();
              if (posted) {
                stickToBottom.current = true;
                void fetchLatest(false);
              }
            }}
            key={draftKey}
            draftKey={draftKey}
            uploadPath={`/api/communities/${communityId}/attachments/authorize`}
            replyTo={replyTo}
            onCancelReply={() => setReplyTo(null)}
            onSend={send}
            onPickMedia={(files, caption) => {
              stickToBottom.current = true;
              media.start(files, replyTo?.id, caption);
              setReplyTo(null);
            }}
            onTyping={(typing) => void api.post(`/api/communities/${communityId}/conversation/typing`, { typing }).catch(() => {})}
            onRecording={(on, live) => void api.post(`/api/communities/${communityId}/conversation/typing`, on ? { recording: true, live } : { typing: false }).catch(() => {})}
            bilingual={canPostTeaching}
            openTeaching={new URLSearchParams(window.location.search).get('teach') === 'record'}
            communityId={communityId}
            onSchedule={canPostTeaching ? schedule : undefined}
            onNewTeaching={canPostTeaching ? () => navigate(`/member/chats/group/${communityId}/teaching/new`) : undefined}
          />
        ) : mute ? (
          <MutedBanner mute={mute} onChanged={() => setMute({ ...mute, excuseSent: true })} />
        ) : postingPolicy === 'ADMIN_ONLY' ? (
          <p className="bg-[#f0f2f5] px-4 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-3 text-center text-sm text-slate-700" data-testid="admin-only-note">
            🔒 {t('groupChat.admin_only_note')}
            <br />
            <span className="text-base">👍 ❤️ 😂 😮 😢 🙏</span>
          </p>
        ) : mustAgree ? (
          <AssemblyAgreementCard
            communityId={communityId}
            onAgreed={() => {
              setMustAgree(false);
              setCanPost(true);
              void fetchLatest(false);
            }}
          />
        ) : (
          <p className="bg-[#f0f2f5] px-4 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-3 text-center text-sm text-slate-600">{t('groupChat.only_leaders')}</p>
        ))}

      {menuFor && (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/30" onClick={() => setMenuFor(null)}>
          <div
            role="dialog"
            aria-label={t('groupChat.options') ?? ''}
            className="w-full max-w-md rounded-t-2xl bg-white p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex justify-around rounded-full bg-slate-100 py-2 text-2xl">
              {REACTIONS.map((emoji) => {
                const mine = (menuFor.reactions ?? []).some((r) => r.mine && r.emoji === emoji);
                return (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => void react(menuFor, emoji)}
                    aria-label={t('groupChat.react_with', { emoji }) ?? ''}
                    aria-pressed={mine}
                    className={`rounded-full px-1.5 transition-transform active:scale-125 ${mine ? 'bg-emerald-100' : ''}`}
                  >
                    {emoji}
                  </button>
                );
              })}
            </div>
            <div className="divide-y divide-slate-100 text-[15px]">
              {canPost && (
                <button
                  type="button"
                  className="block w-full py-3 text-left"
                  onClick={() => {
                    setReplyTo(menuFor);
                    setMenuFor(null);
                  }}
                >
                  ↩️ {t('groupChat.reply')}
                </button>
              )}
              {canPin && !menuFor.deleted && !menuFor.pending && (
                <button type="button" className="block w-full py-3 text-left" onClick={() => void togglePin(menuFor)}>
                  📌 {menuFor.pinned ? t('pins.unpin_menu') : t('pins.pin_menu')}
                </button>
              )}
              {menuFor.body && (
                <button type="button" className="block w-full py-3 text-left" onClick={() => void copy(menuFor)}>
                  📋 {t('groupChat.copy')}
                </button>
              )}
              <button
                type="button"
                className="block w-full py-3 text-left"
                onClick={() => {
                  setSelected([menuFor.id]);
                  setMenuFor(null);
                }}
              >
                ☑️ {t('chatActions.select')}
              </button>
              <button
                type="button"
                className="block w-full py-3 text-left"
                onClick={() => {
                  setForwarding([menuFor]);
                  setMenuFor(null);
                }}
              >
                ↪️ {t('chatActions.forward')}
              </button>
              {canPost && canEditMessage(menuFor) && (
                <button
                  type="button"
                  className="block w-full py-3 text-left"
                  onClick={() => {
                    setEditing(menuFor);
                    setMenuFor(null);
                  }}
                >
                  ✏️ {t('chatActions.edit')}
                </button>
              )}
              {menuFor.isOwn && (
                <button type="button" className="block w-full py-3 text-left" onClick={() => void openInfo(menuFor)}>
                  ℹ️ {t('groupChat.message_info')}
                </button>
              )}
              {menuFor.isOwn && (
                <button type="button" className="block w-full py-3 text-left" onClick={() => void hideForMe(menuFor)}>
                  🗑️ {t('groupChat.delete_for_me')}
                </button>
              )}
              {canUnsendMessage(menuFor) && (
                <button type="button" className="block w-full py-3 text-left text-red-700" onClick={() => void unsend(menuFor)}>
                  🗑️ {t('chatActions.delete_for_everyone')}
                </button>
              )}
              {isAdministrator && (
                <button type="button" className="block w-full py-3 text-left text-red-700" onClick={() => void removeForAll(menuFor)}>
                  🚫 {t('groupChat.remove_all')}
                </button>
              )}
              {member?.isCentralAdmin && !menuFor.isOwn && menuFor.senderPersonId && (
                stoppedPeople.some((p) => p.personId === menuFor.senderPersonId) ? (
                  <button type="button" className="block w-full py-3 text-left text-emerald-700" onClick={() => void setWriting(menuFor.senderPersonId!, false)} data-testid="menu-allow-writing">
                    ✅ {t('groupChat.allow_writing')}
                  </button>
                ) : (
                  <button type="button" className="block w-full py-3 text-left text-red-700" onClick={() => void setWriting(menuFor.senderPersonId!, true)} data-testid="menu-stop-writing">
                    🔇 {t('groupChat.stop_writing')}
                  </button>
                )
              )}
            </div>
          </div>
        </div>
      )}

      {deleting && (
        <DeleteSelectedSheet
          count={selectedMessages.length}
          canEveryone={selectedMessages.length > 0 && selectedMessages.every((m) => canUnsendMessage(m) || isAdministrator)}
          canMe={selectedMessages.length > 0 && selectedMessages.every((m) => m.isOwn)}
          busy={deleteBusy}
          onEveryone={() => void deleteSelected('everyone')}
          onMe={() => void deleteSelected('me')}
          onClose={() => setDeleting(false)}
        />
      )}

      {editing && <EditSheet message={editing} onCancel={() => setEditing(null)} onSave={(body) => saveEdit(editing, body)} />}

      {forwarding && (
        <ForwardSheet
          source={{ kind: 'group', chatId: communityId, messageIds: forwarding.map((m) => m.id) }}
          isOwn={forwarding.every((m) => m.isOwn)}
          onClose={() => setForwarding(null)}
          onDone={(count) => {
            setForwarding(null);
            setSelected([]);
            showToast(t('chatActions.forwarded_to', { count }));
            poke();
          }}
        />
      )}

      {info && (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/30" onClick={() => setInfo(null)}>
          <div
            role="dialog"
            aria-label={t('groupChat.message_info') ?? ''}
            className="max-h-[80vh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-white p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)]"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="mb-1 font-semibold text-slate-900">ℹ️ {t('groupChat.message_info')}</h2>
            {info.message.body && <p className="mb-3 line-clamp-3 rounded-lg bg-[#d9fdd3] px-3 py-2 text-sm">{info.message.body}</p>}
            {!info.data ? (
              <p className="text-sm text-slate-500">{t('groupChat.loading')}</p>
            ) : (
              <>
                <p className="mb-2 text-sm font-semibold text-sky-600">
                  ✓✓ {t('groupChat.seen_by', { count: info.data.readBy.length, total: info.data.total })}
                </p>
                <ul className="mb-4 space-y-2">
                  {info.data.readBy.map((p) => (
                    <li key={p.personId} className="flex items-center gap-2 text-sm">
                      <Avatar name={p.name} photoUrl={p.photoUrl} size={28} personId={p.personId} />
                      {p.name}
                    </li>
                  ))}
                </ul>
                {info.data.deliveredTo.length > 0 && (
                  <>
                    <p className="mb-2 text-sm font-semibold text-slate-500">
                      ✓✓ {t('groupChat.delivered_to', { count: info.data.deliveredTo.length })}
                    </p>
                    <ul className="space-y-2">
                      {info.data.deliveredTo.map((p) => (
                        <li key={p.personId} className="flex items-center gap-2 text-sm text-slate-600">
                          <Avatar name={p.name} photoUrl={p.photoUrl} size={28} personId={p.personId} />
                          {p.name}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {reactionsFor && (
        <ReactionsSheet
          load={() => api.get<ReactorList & { reactions: ChatReaction[] }>(`${`/api/communities/${communityId}/conversation`}/messages/${reactionsFor.id}/reactions`)}
          onLoaded={(l) => {
            const m = reactionsFor;
            // The latest counts, with everyone's reactions.
            if (Array.isArray(l.reactions)) setReactions(m.id, l.reactions as ChatReaction[]);
          }}
          onRemoveMine={() => {
            const mine = (reactionsFor.reactions ?? []).find((r) => r.mine);
            if (mine) void react(reactionsFor, mine.emoji);
          }}
          onClose={() => setReactionsFor(null)}
        />
      )}
      {photoUrl && (
        <div role="dialog" aria-label={t('groupChat.photo') ?? ''} className="fixed inset-0 z-50 flex flex-col bg-black">
          <div className="flex justify-end p-3">
            <button type="button" onClick={() => setPhotoUrl(null)} aria-label={t('groupChat.close') ?? ''} className="text-2xl text-white">
              ✕
            </button>
          </div>
          <div className="flex flex-1 items-center justify-center overflow-auto">
            <img src={photoUrl} alt={t('groupChat.photo') ?? ''} className="max-h-full max-w-full object-contain" />
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Inside the phone app, the assembly chat is shown on the app's own screen (opens at once, keeps unsent messages, works offline);
 * this page then shows nothing and goes back when that screen is closed. Everywhere else (a browser, the installed web app, an
 * older app, the switch off on the server, or "?web=1" from the app's "Open in web") the website's own chat below is used.
 */
export function MemberGroupChatPage() {
  const { i18n } = useTranslation();
  const { communityId = '' } = useParams();
  const navigate = useNavigate();
  const { loaded, nativeChat } = usePublicSettings();
  const web = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search).get('web') === '1';
  const inApp = isNativeShell() && nativeChatSupported() && !web;
  const handed = inApp && loaded && nativeChat !== false;
  useEffect(() => {
    if (!handed || !communityId) return undefined;
    openNativeChat(communityId, i18n.language);
    return onNativeChatClosed(() => (window.history.length > 1 ? navigate(-1) : navigate('/member/chats', { replace: true })));
  }, [handed, communityId, navigate, i18n]);
  if (inApp && !loaded) return <div className="min-h-screen bg-white" data-testid="native-chat-waiting" />;
  if (handed) return <div className="min-h-screen bg-white" data-testid="native-chat-handed" data-handed-to-app />;
  return <MemberGroupChatPageWeb />;
}
