import { useMyLeader } from '../lib/useMyLeader';
import { YourLeaderBadge } from '../components/member/YourLeaderBadge';
import { CoordinatorBadge } from '../components/CoordinatorBadge';
import { ReactionsSheet, type ReactorList } from '../components/ReactionsSheet';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { isNativeShell, nativePrivateChatSupported, onNativeChatClosed, openNativePrivateChat } from '../lib/nativeShell';
import { useTranslation } from 'react-i18next';
import { api, ApiError, NetworkError, RequestCancelled } from '../lib/api';
import { AUTO_OLDER_RETRY_MS, nearTop, notFilled } from '../lib/autoOlder';
import { refreshAfterSend } from '../lib/chatRefresh';
import { KEPT_WAIT_MS, keepUnread, loadThread, saveThread } from '../lib/chatCache';
import { isOfflineError } from '../lib/offlineStore';
import { useMemberAuth } from '../lib/MemberAuthContext';
import { appendNew, applyRecent, lastServerId, newClientId, useAdaptivePoll, useOutbox, type RecentChange } from '../lib/chatSync';
import { useLivePoke } from '../lib/liveLine';
import { Avatar } from '../components/Avatar';
import { MessageBubble } from '../components/chat/MessageBubble';
import { resolveWallpaperStyle } from '../lib/wallpaper';
import { usePublicSettings } from '../lib/usePublicSettings';
import { ChatComposer, type OutgoingMessage } from '../components/chat/ChatComposer';
import { UploadingBubble } from '../components/chat/UploadingBubble';
import { TrainingAgreeBar } from '../components/chat/TrainingAgreeBar';
import { useMediaUploads } from '../lib/useMediaUploads';
import { REACTIONS, canEditMessage, canUnsendMessage, type ChatAttachment, type ChatMessage, type ChatReaction } from '../components/chat/types';
import { ChatSearch, DeleteSelectedSheet, EditSheet, ForwardSheet, SelectionBar, copyableText, findAndJump } from '../components/chat/ChatActions';
import { draftKeyFor, saveDraft } from '../lib/drafts';
import { QuickAsk, WalkingStrip } from '../components/chat/FounderChatExtras';
import { bodyAsShown } from '../lib/shownBody';
import { postReliably } from '../lib/reliablePost';

interface PrivateRow {
  id: string;
  isOwn: boolean;
  body: string | null;
  createdAt: string;
  deleted?: boolean;
  deletedBySender?: boolean;
  edited?: boolean;
  forwarded?: boolean;
  attachments?: ChatAttachment[];
  replyTo?: { id: string; isOwn: boolean; body: string | null; deleted?: boolean; attachmentMimeType: string | null } | null;
  reactions?: ChatReaction[];
  status?: 'sent' | 'delivered' | 'read';
  /** Set once "Translate" has been tapped on the message (by either person). */
  detectedLanguage?: 'en' | 'fr';
  translation?: { sourceLanguage: 'en' | 'fr'; translatedBody: string } | null;
}

interface PrivateResponse {
  items: PrivateRow[];
  hasMore: boolean;
  newerOverflow?: boolean;
  recent?: RecentChange[];
  unreadCount: number;
  otherPartyType: 'CENTRAL_AUTHORITY' | 'LEADER' | 'MEMBER';
  otherPartyName?: string | null;
  otherPartyPersonId?: string;
  otherPartyPhotoUrl?: string | null;
  otherPartyBadge?: 'NATIONAL_COORDINATOR' | null;
  /** Only sent to the organization side (a leader or the coordinator) so they know which language to write in. */
  otherPartyLanguage?: 'en' | 'fr' | null;
  otherPartyPresence?: { online: boolean; lastSeenAt: string | null } | null;
  typing?: boolean;
  recording?: boolean;
}

const POLL_MS = 5000;

function dayKey(iso: string) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function mergeLatest(prev: ChatMessage[], latest: ChatMessage[]): ChatMessage[] {
  const pending = prev.filter((m) => m.pending);
  if (latest.length === 0) return pending;
  const ids = new Set(latest.map((m) => m.id));
  const oldest = latest[0].createdAt;
  const older = prev.filter((m) => !m.pending && !ids.has(m.id) && m.createdAt < oldest);
  return [...older, ...latest, ...pending];
}

// A one-to-one chat, WhatsApp-style: the other person's photo and name at
// the top, bubbles, swipe to reply, hold to react, voice notes, photos,
// videos and documents. New messages show up every few seconds.
function MemberPrivateChatPageWeb() {
  const { t, i18n } = useTranslation();
  const { member } = useMemberAuth();
  const { chatWallpaper } = usePublicSettings();
  const { conversationId = '' } = useParams();
  const base = `/api/private-messages/conversations/${conversationId}`;
  const draftKey = draftKeyFor(member?.personId, `private:${conversationId}`);
  // A tap on a first-sentence chip (founder's chat) writes it into the box: the box is rebuilt with that draft.
  const [draftNonce, setDraftNonce] = useState(0);

  const [other, setOther] = useState<Pick<PrivateResponse, 'otherPartyType' | 'otherPartyName' | 'otherPartyPersonId' | 'otherPartyPhotoUrl' | 'otherPartyBadge' | 'otherPartyLanguage'> | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState(false);
  // Showing the copy kept on this phone (no internet): the last messages, until the connection is back.
  const [offlineCopy, setOfflineCopy] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  // Older pages open by themselves while scrolling up (see lib/autoOlder.ts).
  const olderBusy = useRef(false);
  const olderFailedAt = useRef(0);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [menuFor, setMenuFor] = useState<ChatMessage | null>(null);
  // Who reacted to a message (tapping its reactions).
  const [reactionsFor, setReactionsFor] = useState<ChatMessage | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [presence, setPresence] = useState<PrivateResponse['otherPartyPresence']>(null);
  const [otherTyping, setOtherTyping] = useState(false);
  const [otherRecording, setOtherRecording] = useState(false);
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [forwarding, setForwarding] = useState<ChatMessage[] | null>(null);
  // Several messages ticked at once (to copy or forward together), like WhatsApp.
  const [selected, setSelected] = useState<string[]>([]);
  const [searching, setSearching] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const keepOffsetFromBottom = useRef<number | null>(null);
  const lastReadId = useRef<string | null>(null);
  const otherNameRef = useRef('');

  const myLeader = useMyLeader();
  const isMyLeader = Boolean(myLeader && other?.otherPartyPersonId && other.otherPartyPersonId === myLeader.personId);
  const otherName =
    other?.otherPartyType === 'CENTRAL_AUTHORITY' ? t('privateChat.headquarters') : other?.otherPartyName || t('privateChat.someone');
  otherNameRef.current = otherName;
  const otherPhotoUrlRef = useRef<string | null | undefined>(null);
  otherPhotoUrlRef.current = other?.otherPartyPhotoUrl;
  const ownPhotoUrlRef = useRef<string | null | undefined>(null);
  ownPhotoUrlRef.current = member?.photoUrl;

  const toChat = useCallback(
    (r: PrivateRow): ChatMessage => ({
      id: r.id,
      senderName: r.isOwn ? t('groupChat.you') : otherNameRef.current,
      senderPhotoUrl: r.isOwn ? ownPhotoUrlRef.current : otherPhotoUrlRef.current,
      isOwn: r.isOwn,
      body: r.body || null,
      createdAt: r.createdAt,
      deleted: Boolean(r.deleted),
      deletedBySender: r.deletedBySender,
      edited: r.edited,
      forwarded: r.forwarded,
      attachments: r.attachments ?? [],
      reactions: r.reactions ?? [],
      status: r.status,
      translation: r.translation ?? null,
      translationChecked: Boolean(r.detectedLanguage),
      replyTo: r.replyTo
        ? {
            id: r.replyTo.id,
            senderName: r.replyTo.isOwn ? t('groupChat.you') : otherNameRef.current,
            body: r.replyTo.body || null,
            deleted: Boolean(r.replyTo.deleted),
            attachmentMimeType: r.replyTo.attachmentMimeType,
          }
        : null,
    }),
    [t],
  );

  function markRead(items: PrivateRow[], unread: number) {
    const latest = items[items.length - 1];
    if (!latest || unread === 0 || lastReadId.current === latest.id) return;
    lastReadId.current = latest.id;
    keepUnread(member?.personId, { conversationId }, 0);
    api.post(`${base}/read`, { messageId: latest.id }).catch(() => {});
  }

  const messagesRef = useRef<ChatMessage[]>([]);
  messagesRef.current = messages;
  const pokeRef = useRef<() => void>(() => {});

  // Messages typed while offline: shown with 🕓, sent when the network is back.
  const outbox = useOutbox(
    member?.personId,
    `private:${conversationId}`,
    (out, signal) => api.post(`${base}/messages`, out, { signal }).then(() => undefined),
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

  // First load: the latest page. After that, only what is new.
  // Whether the latest request for new messages failed (used to ask again after sending, see chatRefresh).
  const refreshFailed = useRef(false);
  const fetchLatest = useCallback(
    (first = false): Promise<boolean> => {
      const lastId = first ? null : lastServerId(messagesRef.current);
      return api
        // When the kept messages are already on screen, a slow network gets only a short wait.
        .get<PrivateResponse>(`${base}/messages${lastId ? `?after=${encodeURIComponent(lastId)}` : ''}`, first && keptShown.current ? { timeoutMs: KEPT_WAIT_MS } : undefined)
        .then((raw): boolean | Promise<boolean> => {
          refreshFailed.current = false;
          // A reply that is not a proper list of messages is treated as "nothing new", never a crash.
          const res = { ...raw, items: Array.isArray(raw?.items) ? raw.items : [] } as PrivateResponse;
          if (lastId && res.newerOverflow) return fetchLatest(true);
          setOther({
            otherPartyType: res.otherPartyType,
            otherPartyName: res.otherPartyName,
            otherPartyPersonId: res.otherPartyPersonId,
            otherPartyPhotoUrl: res.otherPartyPhotoUrl,
            otherPartyBadge: res.otherPartyBadge,
            otherPartyLanguage: res.otherPartyLanguage,
          });
          setPresence(res.otherPartyPresence ?? null);
          setOtherTyping(Boolean(res.typing));
          setOtherRecording(Boolean(res.recording));
          if (res.otherPartyType === 'CENTRAL_AUTHORITY') otherNameRef.current = t('privateChat.headquarters');
          else otherNameRef.current = res.otherPartyName || t('privateChat.someone');
          const items = res.items.map(toChat);
          setMessages((prev) => {
            if (first) {
              const queued = queuedRef.current.map((q) => q.message).filter((q) => !prev.some((m) => m.id === q.id));
              return [...items, ...queued];
            }
            return lastId ? applyRecent(appendNew(prev, items), res.recent) : mergeLatest(prev, items);
          });
          if (first) setHasMore(res.hasMore);
          setLoadError(false);
          setOfflineCopy(false);
          markRead(res.items, res.unreadCount);
          return items.length > 0 || Boolean(res.typing) || Boolean(res.recording);
        })
        .catch((err) => {
          refreshFailed.current = true;
          if (err instanceof ApiError && err.status === 404) setNotFound(true);
          else if (first) {
            // No internet: the last messages kept on this phone, if there are any.
            const kept = isOfflineError(err) ? loadThread<typeof other>(member?.personId, conversationId) : null;
            if (kept) {
              setOther(kept.other);
              setMessages(kept.messages);
              setHasMore(false);
              setLoadError(false);
              setOfflineCopy(true);
              otherNameRef.current = kept.other?.otherPartyType === 'CENTRAL_AUTHORITY' ? t('privateChat.headquarters') : kept.other?.otherPartyName || t('privateChat.someone');
            } else setLoadError(true);
          }
          return false;
        })
        .finally(() => first && setLoaded(true));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [conversationId, toChat],
  );

  // Opening a chat: the last messages kept on this phone show at once (WhatsApp style); the server's answer then replaces them.
  const keptShown = useRef(false);
  useEffect(() => {
    stickToBottom.current = true;
    const kept = loadThread<typeof other>(member?.personId, conversationId);
    keptShown.current = false;
    if (kept && kept.messages.length > 0) {
      keptShown.current = true;
      if (kept.other) setOther(kept.other);
      otherNameRef.current = kept.other?.otherPartyType === 'CENTRAL_AUTHORITY' ? t('privateChat.headquarters') : kept.other?.otherPartyName || t('privateChat.someone');
      setMessages(kept.messages);
      setLoaded(true);
    }
    void fetchLatest(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchLatest]);

  // Checks every few seconds while chatting, up to every 30 s when quiet.
  const poke = useAdaptivePoll(() => fetchLatest(false), POLL_MS, loaded && !notFound);
  pokeRef.current = poke;
  // The live line: news in this chat is fetched at once.
  useLivePoke((p) => {
    if (p.k === '*' || (p.k === 'p' && p.id === conversationId)) poke();
  });

  // Keep the latest messages on the phone (a moment after they change), so this chat opens without internet.
  useEffect(() => {
    if (!loaded || notFound || offlineCopy || !other) return;
    const timer = window.setTimeout(() => saveThread(member?.personId, conversationId, other, messages), 1500);
    return () => window.clearTimeout(timer);
  }, [messages, other, loaded, notFound, offlineCopy, conversationId, member?.personId]);

  // Photos/videos/documents show in the chat at once with a progress
  // circle (UploadingBubble) and are posted when every file is up.
  const media = useMediaUploads(`${base}/attachments/authorize`, postMedia, member?.personId ? { owner: member.personId } : undefined);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (keepOffsetFromBottom.current !== null) {
      el.scrollTop = el.scrollHeight - keepOffsetFromBottom.current;
      keepOffsetFromBottom.current = null;
    } else if (stickToBottom.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, media.jobs.length]);

  function onScroll() {
    const el = scrollRef.current;
    if (!el) return;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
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
    return api.get<PrivateResponse>(`${base}/messages?before=${first.id}`).then((raw) => {
      const res = { ...raw, items: Array.isArray(raw?.items) ? raw.items : [] } as PrivateResponse;
      const el = scrollRef.current;
      if (el) keepOffsetFromBottom.current = el.scrollHeight - el.scrollTop;
      const older = res.items.map(toChat);
      messagesRef.current = [...older.filter((m) => !messagesRef.current.some((p) => p.id === m.id)), ...messagesRef.current];
      setMessages((prev) => [...older.filter((m) => !prev.some((p) => p.id === m.id)), ...prev]);
      setHasMore(res.hasMore);
      return res.hasMore && older.length > 0;
    });
  }

  function loadOlder(auto = false) {
    if (olderBusy.current || !messages.some((m) => !m.pending)) return;
    if (auto && Date.now() - olderFailedAt.current < AUTO_OLDER_RETRY_MS) return;
    olderBusy.current = true;
    setLoadingOlder(true);
    loadOlderPage()
      .catch(() => {
        olderFailedAt.current = Date.now();
        if (!auto) showToast(t('groupChat.load_failed'));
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
      const res = await api.patch<{ body: string }>(`${base}/messages/${m.id}`, { body });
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
      await api.post(`${base}/messages/${m.id}/unsend`);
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

  async function send(outgoing: OutgoingMessage): Promise<boolean> {
    // The same ID goes with every try of this message (also the ones made later from the waiting list).
    const out: OutgoingMessage = outgoing.clientId ? outgoing : { ...outgoing, clientId: newClientId() };
    const tempId = `pending-${Date.now()}`;
    const reply = replyTo;
    stickToBottom.current = true;
    setMessages((prev) => [
      ...prev,
      {
        id: tempId,
        senderName: t('groupChat.you'),
        isOwn: true,
        body: out.body ?? null,
        createdAt: new Date().toISOString(),
        deleted: false,
        attachments: [],
        pending: true,
        replyTo: reply
          ? { id: reply.id, senderName: reply.senderName, body: reply.body, deleted: false, attachmentMimeType: reply.attachments[0]?.mimeType ?? null }
          : null,
      },
    ]);
    setReplyTo(null);
    const controller = new AbortController();
    sending.current.set(tempId, controller);
    try {
      await api.post(`${base}/messages`, out, { signal: controller.signal });
      await refreshAfterSend(() => fetchLatest(false), () => refreshFailed.current);
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      poke();
      return true;
    } catch (err) {
      // Deleted by the person while it was being sent: nothing more to do (it is already out of the list).
      if (err instanceof RequestCancelled) return true;
      if (err instanceof NetworkError) {
        // No network: keep it with a 🕓 and send it when the network is back.
        const temp: ChatMessage = messagesRef.current.find((m) => m.id === tempId) ?? {
          id: tempId,
          senderName: t('groupChat.you'),
          isOwn: true,
          body: out.body ?? null,
          createdAt: new Date().toISOString(),
          deleted: false,
          attachments: [],
          pending: true,
        };
        setMessages((prev) => prev.map((m) => (m.id === tempId ? { ...m, queued: true } : m)));
        outbox.enqueue(tempId, out, temp);
        return true;
      }
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setReplyTo(reply);
      if (err instanceof ApiError && err.status === 503) showToast(t('groupChat.storage_off'));
      else if (err instanceof ApiError && err.status === 403) showToast(t('privateChat.blocked'));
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
  async function postMedia(out: OutgoingMessage): Promise<boolean> {
    try {
      await postReliably(`${base}/messages`, out);
      stickToBottom.current = true;
      await refreshAfterSend(() => fetchLatest(false), () => refreshFailed.current);
      poke();
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.status === 503) showToast(t('groupChat.storage_off'));
      else if (err instanceof ApiError && err.status === 403) showToast(t('privateChat.blocked'));
      else showToast(t('groupChat.send_failed'));
      return false;
    }
  }

  async function react(m: ChatMessage, emoji: string) {
    setMenuFor(null);
    const mine = (m.reactions ?? []).find((r) => r.mine);
    try {
      const res =
        mine?.emoji === emoji
          ? await api.delete<{ reactions: ChatReaction[] }>(`${base}/messages/${m.id}/reaction`)
          : await api.put<{ reactions: ChatReaction[] }>(`${base}/messages/${m.id}/reaction`, { emoji });
      setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, reactions: res.reactions } : x)));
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

  // 🗑️ in the selection bar: delete for everyone (your own messages, within 2 days) / delete for me (your own messages).
  const [deleting, setDeleting] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  async function deleteSelected(mode: 'everyone' | 'me') {
    setDeleteBusy(true);
    let failed = 0;
    for (const m of selectedMessages) {
      try {
        if (mode === 'me') {
          await api.post(`${base}/messages/${m.id}/hide`);
          setMessages((prev) => prev.filter((x) => x.id !== m.id));
        } else {
          await api.post(`${base}/messages/${m.id}/unsend`);
          setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, deleted: true, deletedBySender: true, body: null, attachments: [], reactions: [], replyTo: null, edited: false, forwarded: false } : x)));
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
    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);
    if (dayKey(iso) === dayKey(today.toISOString())) return t('groupChat.today');
    if (dayKey(iso) === dayKey(yesterday.toISOString())) return t('groupChat.yesterday');
    return new Date(iso).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
  }

  function lastSeenText(iso: string) {
    const d = new Date(iso);
    const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    if (dayKey(iso) === dayKey(new Date().toISOString())) return t('privateChat.last_seen_today', { time });
    if (dayKey(iso) === dayKey(yesterday.toISOString())) return t('privateChat.last_seen_yesterday', { time });
    return t('privateChat.last_seen_date', { date: d.toLocaleDateString([], { day: 'numeric', month: 'short' }), time });
  }

  const roleLabel =
    other?.otherPartyType === 'CENTRAL_AUTHORITY'
      ? t('privateChat.official')
      : other?.otherPartyType === 'LEADER'
        ? t('privateChat.leader')
        : t('privateChat.member');
  const subtitle = otherRecording
    ? t('privateChat.recording')
    : otherTyping
    ? t('privateChat.typing')
    : presence?.online
      ? t('privateChat.online')
      : presence?.lastSeenAt
        ? lastSeenText(presence.lastSeenAt)
        : roleLabel;

  const headerInner = (
    <>
      {other?.otherPartyType === 'CENTRAL_AUTHORITY' ? (
        <img src="/icons/icon-192.png" alt="" className="h-10 w-10 rounded-full bg-white object-contain p-0.5" />
      ) : (
        <Avatar name={otherName} photoUrl={other?.otherPartyPhotoUrl} size={40} personId={other?.otherPartyPersonId} noLink />
      )}
      <span className="min-w-0">
        <h1 className="truncate font-semibold">{other ? otherName : t('groupChat.loading')}</h1>
        {isMyLeader && <YourLeaderBadge className="mb-0.5" />}
        <CoordinatorBadge badge={other?.otherPartyBadge} className="mb-0.5 ml-0" />
        {other?.otherPartyLanguage && (
          <p className="text-xs font-semibold text-slate-700" data-testid="other-language">{t(other.otherPartyLanguage === 'fr' ? 'privateChat.lang_fr' : 'privateChat.lang_en')}</p>
        )}
        {other && (
          <p className={`truncate text-xs ${otherTyping || otherRecording || presence?.online ? 'font-semibold text-emerald-600' : 'text-slate-500'}`}>{subtitle}</p>
        )}
      </span>
    </>
  );

  return (
    <div className="fixed inset-0 flex flex-col" style={resolveWallpaperStyle(chatWallpaper?.preset ?? null, chatWallpaper?.imageUrl ?? null)}>
      <header className="flex items-center gap-3 border-b border-slate-200 bg-white px-2 py-2 pt-[calc(env(safe-area-inset-top)+0.5rem)] text-slate-900 shadow">
        <Link to="/member/chats" aria-label={t('groupChat.back') ?? ''} className="px-2 text-2xl leading-none text-slate-700">
          ←
        </Link>
        {other?.otherPartyPersonId ? (
          <Link to={`/member/people/${other.otherPartyPersonId}`} className="flex min-w-0 items-center gap-3">
            {headerInner}
          </Link>
        ) : (
          <div className="flex min-w-0 items-center gap-3">{headerInner}</div>
        )}
        <span className="flex-1" />
        <button type="button" onClick={() => setSearching(true)} aria-label={t('chatActions.search') ?? ''} className="px-2 text-xl text-slate-700">
          🔍
        </button>
      </header>

      {other?.otherPartyBadge === 'NATIONAL_COORDINATOR' && <WalkingStrip />}

      {selected.length > 0 && (
        <SelectionBar
          count={selected.length}
          canCopy={selectedMessages.some((m) => m.body)}
          onClose={() => setSelected([])}
          onCopy={() => void copySelected()}
          onForward={() => selectedMessages.length > 0 && setForwarding(selectedMessages)}
          onDelete={selectedMessages.length > 0 ? () => setDeleting(true) : undefined}
        />
      )}

      {searching && <ChatSearch searchPath={`${base}/search`} onPick={openSearchResult} onClose={() => setSearching(false)} />}

      <div ref={scrollRef} onScroll={onScroll} className="flex-1 overflow-y-auto overscroll-contain px-2 py-3" aria-live="polite">
        {!loaded && <p className="mt-10 text-center text-sm text-slate-500">{t('groupChat.loading')}</p>}
        {notFound && <p className="mx-auto mt-10 max-w-xs rounded-lg bg-white p-4 text-center text-sm text-slate-600">{t('privateChat.not_found')}</p>}
        {offlineCopy && (
          <p className="mx-auto mb-2 max-w-xs rounded-lg bg-amber-50 p-2 text-center text-xs text-amber-900" data-testid="offline-copy">
            {t('privateChat.offline_copy')}
          </p>
        )}
        {loadError && !notFound && (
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
        {loaded && !loadError && !notFound && messages.length === 0 && (
          <p className="mx-auto mt-10 max-w-xs rounded-lg bg-[#fff5c4] p-3 text-center text-sm text-slate-700">
            {t('privateChat.empty', { name: otherName })}
          </p>
        )}

        <div className="space-y-1">
          {messages.map((m, i) => {
            const prev = messages[i - 1];
            const newDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt);
            const gap = prev && !newDay && prev.isOwn !== m.isOwn;
            return (
              <div key={m.id} className={gap ? 'pt-2' : ''}>
                {newDay && (
                  <div className="my-3 text-center">
                    <span className="rounded-md bg-white/90 px-3 py-1 text-xs text-slate-600 shadow-sm">{dayLabel(m.createdAt)}</span>
                  </div>
                )}
                <MessageBubble
                  m={m}
                  mediaBase={base}
                  showSender={false}
                  privateChat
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

      {toast && (
        <div role="status" className="pointer-events-none absolute inset-x-0 bottom-28 flex justify-center px-4">
          <span className="rounded-full bg-slate-800/90 px-4 py-2 text-sm text-white">{toast}</span>
        </div>
      )}

      {!notFound && (
        <TrainingAgreeBar
          conversationId={conversationId}
          onAgreed={() => {
            stickToBottom.current = true;
            void fetchLatest(false);
          }}
          onQuestion={() => document.querySelector<HTMLTextAreaElement>('textarea')?.focus()}
        />
      )}

      {!notFound && loaded && other?.otherPartyBadge === 'NATIONAL_COORDINATOR' && !messages.some((m) => m.isOwn) && (
        <QuickAsk
          onPick={(text) => {
            saveDraft(draftKey, text);
            setDraftNonce((n) => n + 1);
            window.setTimeout(() => document.querySelector<HTMLTextAreaElement>('textarea')?.focus(), 50);
          }}
        />
      )}

      {!notFound && (
        <ChatComposer
          key={`${draftKey}:${draftNonce}`}
          draftKey={draftKey}
          uploadPath={`${base}/attachments/authorize`}
          replyTo={replyTo}
          onCancelReply={() => setReplyTo(null)}
          onSend={send}
            onPickMedia={(files, caption) => {
              stickToBottom.current = true;
              media.start(files, replyTo?.id, caption);
              setReplyTo(null);
            }}
          onTyping={(typing) => void api.post(`${base}/typing`, { typing }).catch(() => {})}
          onRecording={(on) => void api.post(`${base}/typing`, on ? { recording: true } : { typing: false }).catch(() => {})}
        />
      )}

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
              {canEditMessage(menuFor) && (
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
              {canUnsendMessage(menuFor) && (
                <button type="button" className="block w-full py-3 text-left text-red-700" onClick={() => void unsend(menuFor)}>
                  🗑️ {t('chatActions.delete_for_everyone')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {deleting && (
        <DeleteSelectedSheet
          count={selectedMessages.length}
          canEveryone={selectedMessages.length > 0 && selectedMessages.every((m) => canUnsendMessage(m))}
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
          source={{ kind: 'private', chatId: conversationId, messageIds: forwarding.map((m) => m.id) }}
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

      {reactionsFor && (
        <ReactionsSheet
          load={() => api.get<ReactorList & { reactions: ChatReaction[] }>(`${base}/messages/${reactionsFor.id}/reactions`)}
          onLoaded={(l) => {
            const m = reactionsFor;
            // The latest counts, with everyone's reactions.
            if (Array.isArray(l.reactions)) setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, reactions: l.reactions as ChatReaction[] } : x)));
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

/** Inside the phone app a private chat is shown on the app's own screen (same rules as the assembly chat; see MemberGroupChatPage). */
export function MemberPrivateChatPage() {
  const { i18n } = useTranslation();
  const { conversationId = '' } = useParams();
  const navigate = useNavigate();
  const { loaded, nativeChat } = usePublicSettings();
  const web = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search).get('web') === '1';
  const inApp = isNativeShell() && nativePrivateChatSupported() && !web;
  const handed = inApp && loaded && nativeChat !== false;
  useEffect(() => {
    if (!handed || !conversationId) return undefined;
    openNativePrivateChat(conversationId, i18n.language);
    return onNativeChatClosed(() => (window.history.length > 1 ? navigate(-1) : navigate('/member/chats', { replace: true })));
  }, [handed, conversationId, navigate, i18n]);
  if (inApp && !loaded) return <div className="min-h-screen bg-white" data-testid="native-chat-waiting" />;
  if (handed) return <div className="min-h-screen bg-white" data-testid="native-chat-handed" data-handed-to-app />;
  return <MemberPrivateChatPageWeb />;
}
