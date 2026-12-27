import { useMyLeader } from '../../lib/useMyLeader';
import { YourLeaderBadge } from '../member/YourLeaderBadge';
import { useEffect, useRef, useState } from 'react';
import { useLivePoke } from '../../lib/liveLine';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { cachedFirst } from '../../lib/cachedGet';
import { chatListKey } from '../../lib/chatCache';
import { useMemberAuth } from '../../lib/MemberAuthContext';
import { Avatar } from '../Avatar';
import { mediaKind } from './types';
import { Ticks } from './MessageBubble';
import { DraftPreview, useChatDraft } from './DraftTag';
import { plainPreview } from '../../lib/richText';
import { CoordinatorBadge } from '../CoordinatorBadge';
import { MessageLine, MessageRow, TagPill, UnreadPill, cardClass } from './ChatCards';

export interface ConversationRow {
  id: string;
  createdAt: string;
  otherPartyType: 'CENTRAL_AUTHORITY' | 'LEADER' | 'MEMBER';
  otherPartyName?: string | null;
  otherPartyPersonId?: string;
  otherPartyPhotoUrl?: string | null;
  otherPartyBadge?: 'NATIONAL_COORDINATOR' | null;
  otherPartyLanguage?: 'en' | 'fr' | null;
  unreadCount: number;
  lastMessage?: { body: string | null; deleted?: boolean; attachmentMimeType: string | null; isOwn: boolean; createdAt: string; status?: 'sent' | 'delivered' | 'read' } | null;
}

/** "10:45" today, "Yesterday", or a short date — like WhatsApp's chat list. */
export function chatListTime(iso: string, language: string): string {
  const d = new Date(iso);
  const now = new Date();
  const yesterday = new Date();
  yesterday.setDate(now.getDate() - 1);
  const locale = language.startsWith('fr') ? 'fr-FR' : 'en-GB';
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === yesterday.toDateString()) return language.startsWith('fr') ? 'Hier' : 'Yesterday';
  return d.toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: '2-digit' });
}

/** The last message, or the red "Draft: …" when there is unsent text for this chat. */
function PrivatePreview({ chatId, fallback, unread }: { chatId: string; fallback: React.ReactNode; unread?: React.ReactNode }) {
  const draft = useChatDraft(`private:${chatId}`);
  return <>{draft ? <span className="mt-1.5 block rounded-2xl bg-brand-50 px-3 py-2 text-sm"><DraftPreview draft={draft} /></span> : fallback}{unread ? <span className="mt-1 flex justify-end">{unread}</span> : null}</>;
}

// Private chats as WhatsApp-style rows: photo, name, the last message and
// its time, and the number of new messages. Newest chats on top.
interface ListResponse {
  items: ConversationRow[];
  pagination?: { total: number };
}

const PAGE = 100;

export function PrivateChatList({ onUnread, onRows, limit }: { onUnread?: (total: number, chats: number) => void; onRows?: (rows: ConversationRow[]) => void; limit?: number } = {}) {
  const { t, i18n } = useTranslation();
  const myLeader = useMyLeader();
  const { member } = useMemberAuth();
  const ownerId = member?.personId;
  const [items, setItems] = useState<ConversationRow[] | null>(null);
  // Older chats, loaded a page at a time when the member asks (the first page is the 100 most recently active).
  const [older, setOlder] = useState<ConversationRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [pagesLoaded, setPagesLoaded] = useState(1);
  // With a limit, only the newest few show until the member asks for all of them.
  const [showAll, setShowAll] = useState(false);

  const reloadRef = useRef<() => void>(() => {});
  // The live line: a new private message shows in the list at once.
  useLivePoke((p) => {
    if (p.k === '*' || p.k === 'p') reloadRef.current();
  });
  useEffect(() => {
    let alive = true;
    const show = (r: ListResponse) => {
      if (!alive) return;
      setItems(r.items);
      setTotal(r.pagination?.total ?? r.items.length);
    };
    function load(again = true) {
      // The list is also kept on the phone: it shows at once (also without internet), then the fresh one takes its place.
      const path = '/api/private-messages/conversations?pageSize=100';
      (ownerId ? cachedFirst<ListResponse>(path, chatListKey(ownerId), show, again) : api.get<ListResponse>(path).then(show)).catch(() => alive && setItems((prev) => prev ?? []));
    }
    load(false);
    reloadRef.current = () => load();
    const timer = window.setInterval(() => document.visibilityState === 'visible' && load(), 30000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [ownerId]);

  useEffect(() => {
    if (items) onRows?.(items);
  }, [items, onRows]);

  const unreadTotal = (items ?? []).reduce((n, c) => n + (c.unreadCount ?? 0), 0);
  useEffect(() => {
    if (items) onUnread?.(unreadTotal, items.length);
  }, [items, unreadTotal, onUnread]);

  if (!items || items.length === 0) return null;

  const firstIds = new Set(items.map((c) => c.id));
  const all = [...items, ...older.filter((c) => !firstIds.has(c.id))];
  const hasOlder = all.length < total;

  function showOlder() {
    if (loadingOlder) return;
    setLoadingOlder(true);
    const nextPage = pagesLoaded + 1;
    api
      .get<ListResponse>(`/api/private-messages/conversations?pageSize=${PAGE}&page=${nextPage}`)
      .then((r) => {
        setOlder((prev) => {
          const have = new Set([...firstIds, ...prev.map((c) => c.id)]);
          return [...prev, ...r.items.filter((c) => !have.has(c.id))];
        });
        setTotal(r.pagination?.total ?? total);
        setPagesLoaded(nextPage);
      })
      .catch(() => undefined)
      .finally(() => setLoadingOlder(false));
  }

  const sorted = [...all].sort(
    (a, b) => new Date(b.lastMessage?.createdAt ?? b.createdAt).getTime() - new Date(a.lastMessage?.createdAt ?? a.createdAt).getTime(),
  );

  const visible = limit && !showAll ? sorted.slice(0, limit) : sorted;
  const hiddenChats = sorted.length - visible.length;

  function preview(c: ConversationRow) {
    const m = c.lastMessage;
    if (!m) return t('privateChat.no_messages_yet');
    const kind = mediaKind(m.attachmentMimeType);
    const media =
      kind === 'photo'
        ? `📷 ${t('groupChat.photo')}`
        : kind === 'video'
          ? `🎥 ${t('groupChat.video')}`
          : kind === 'voice'
            ? `🎤 ${t('groupChat.voice')}`
            : kind === 'document'
              ? `📄 ${t('groupChat.document_label')}`
              : '';
    const text = m.deleted ? `🚫 ${m.isOwn ? t('chatActions.you_deleted') : t('chatActions.deleted')}` : plainPreview(m.body) || media;
    return text;
  }

  return (
    <section>
      <ul className="space-y-3">
        {visible.map((c) => {
          const name = c.otherPartyType === 'CENTRAL_AUTHORITY' ? t('privateChat.headquarters') : c.otherPartyName || t('privateChat.someone');
          const hq = c.otherPartyType === 'CENTRAL_AUTHORITY';
          const lastLine = (
            <MessageLine name={name} own={Boolean(c.lastMessage?.isOwn)} showName={false}>
              {c.lastMessage?.isOwn && c.lastMessage.status && (
                <>
                  <Ticks status={c.lastMessage.status} />{' '}
                </>
              )}
              {preview(c)}
            </MessageLine>
          );
          return (
            <li key={c.id}>
              <Link to={`/member/chats/private/${c.id}`} className={cardClass(false)} data-testid="private-card">
                <span className="flex items-center gap-3">
                  {hq ? (
                    <img src="/icons/icon-192.png" alt="" className="h-14 w-14 rounded-full border border-slate-200 object-contain p-0.5" />
                  ) : (
                    <Avatar name={name} photoUrl={c.otherPartyPhotoUrl} size={56} personId={c.otherPartyPersonId} noLink />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate font-serif text-lg font-bold text-slate-900">{name}</span>
                        {myLeader && c.otherPartyPersonId === myLeader.personId && <YourLeaderBadge />}
                        <CoordinatorBadge badge={c.otherPartyBadge} className="ml-0" />
                        {c.otherPartyLanguage && <span className="shrink-0 text-xs" title={t(c.otherPartyLanguage === 'fr' ? 'privateChat.lang_fr' : 'privateChat.lang_en') ?? ''} data-testid={`row-language-${c.id}`}>{c.otherPartyLanguage === 'fr' ? '🇫🇷' : '🇬🇧'}</span>}
                      </span>
                      {c.lastMessage && (
                        <span className={`shrink-0 text-xs ${c.unreadCount > 0 ? 'font-bold text-emerald-600' : 'text-slate-400'}`}>
                          {chatListTime(c.lastMessage.createdAt, i18n.language)}
                        </span>
                      )}
                    </span>
                    {hq ? (
                      <span className="flex items-center justify-between gap-2">
                        <TagPill tone="star">{t('chatsPage.tag_hq')}</TagPill>
                        {c.unreadCount > 0 && <UnreadPill count={c.unreadCount} />}
                      </span>
                    ) : (
                      // A person's chat needs no label: the last message comes up, under the name, with the button at its end.
                      <PrivatePreview chatId={c.id} fallback={<MessageRow className="mt-1.5" small iconOnly label={t('chatsPage.open_short')} line={lastLine} />} unread={c.unreadCount > 0 ? <UnreadPill count={c.unreadCount} /> : null} />
                    )}
                  </span>
                </span>
                {hq && <PrivatePreview chatId={c.id} fallback={<MessageRow small iconOnly label={t('chatsPage.open_short')} line={lastLine} />} />}
              </Link>
            </li>
          );
        })}
      </ul>
      {hiddenChats > 0 && (
        <button type="button" onClick={() => setShowAll(true)} className="mt-3 w-full rounded-2xl border border-brand-200 bg-brand-50 px-4 py-3 text-center text-sm font-bold text-brand-900 hover:bg-brand-100" data-testid="show-all-private">
          {t('chatsPage.all_private', { count: sorted.length })}
        </button>
      )}
      {hasOlder && (limit === undefined || showAll) && (
        <div className="mt-3 text-center">
          <button type="button" onClick={showOlder} disabled={loadingOlder} className="rounded-full bg-slate-100 px-4 py-1.5 text-sm font-semibold text-slate-700 disabled:opacity-60" data-testid="show-older-chats">
            {loadingOlder ? t('groupChat.loading') : t('privateChat.show_older')}
          </button>
        </div>
      )}
    </section>
  );
}
