import { LengthNote } from '../LengthNote';
import { MAX_MESSAGE_CHARS, isTooLong } from '../../lib/textLimits';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';
import { Avatar } from '../Avatar';
import type { ChatMessage } from './types';
import { FormattedTextarea } from '../FormattedTextarea';
import { bodyAsShown } from '../../lib/shownBody';

// WhatsApp actions shared by the group and private chat screens:
// edit a message, forward it, and search inside the chat.

function Sheet({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/30" onClick={onClose}>
      <div
        role="dialog"
        aria-label={label}
        className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-white p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)]"
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}

/** ✏️ Edit message — change your own text (within 15 minutes). */
export function EditSheet({ message, onCancel, onSave }: { message: ChatMessage; onCancel: () => void; onSave: (body: string) => Promise<void> }) {
  const { t } = useTranslation();
  const [body, setBody] = useState(message.body ?? '');
  const [saving, setSaving] = useState(false);
  const trimmed = body.trim();
  return (
    <Sheet label={t('chatActions.edit_title')} onClose={onCancel}>
      <h2 className="mb-2 font-semibold text-slate-900">✏️ {t('chatActions.edit_title')}</h2>
      <label className="sr-only" htmlFor="edit-message">
        {t('chatActions.edit_title')}
      </label>
      <FormattedTextarea
        id="edit-message"
        value={body}
        onValueChange={setBody}
        rows={4}
        headings
        autoFocus
        className="w-full rounded-lg border border-slate-300 p-2 text-[15px]"
      />
      <LengthNote value={body} max={MAX_MESSAGE_CHARS} />
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="rounded-full px-4 py-2 text-sm text-slate-600">
          {t('chatActions.cancel')}
        </button>
        <button
          type="button"
          disabled={saving || !trimmed || trimmed === (message.body ?? '').trim() || isTooLong(trimmed, MAX_MESSAGE_CHARS)}
          onClick={async () => {
            setSaving(true);
            try {
              await onSave(trimmed);
            } finally {
              setSaving(false);
            }
          }}
          className="rounded-full bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {t('chatActions.save')}
        </button>
      </div>
    </Sheet>
  );
}

/** The messages as plain text for pasting (WhatsApp style: "[time, date] Name: words"). */
export function copyableText(messages: ChatMessage[], locale: string): string {
  return messages
    .filter((m) => m.body && !m.deleted)
    .map((m) => {
      const d = new Date(m.createdAt);
      const stamp = `${d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}, ${d.toLocaleDateString(locale)}`;
      return `[${stamp}] ${m.senderName}: ${bodyAsShown(m)}`;
    })
    .join('\n');
}

/** The bar that replaces the chat header while messages are being selected. */
export function SelectionBar({
  count,
  canCopy,
  onClose,
  onCopy,
  onForward,
  onPin,
  onUnpin,
  onDelete,
}: {
  count: number;
  canCopy: boolean;
  onClose: () => void;
  onCopy: () => void;
  onForward: () => void;
  /** The central admin only: pin or unpin everything selected. */
  onPin?: () => void;
  onUnpin?: () => void;
  /** Opens the delete choices (see DeleteSelectedSheet). */
  onDelete?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      role="toolbar"
      aria-label={t('chatActions.selecting') ?? ''}
      className="fixed inset-x-0 top-0 z-40 flex items-center gap-2 bg-brand-800 px-2 py-2 pt-[calc(env(safe-area-inset-top)+0.5rem)] text-white shadow"
      data-testid="selection-bar"
    >
      <button type="button" onClick={onClose} aria-label={t('chatActions.cancel_selection') ?? ''} className="px-2 text-2xl leading-none">
        ✕
      </button>
      <span className="min-w-0 flex-1 truncate text-base font-semibold">{t('chatActions.selected_count', { count })}</span>
      {canCopy && (
        <button type="button" onClick={onCopy} aria-label={t('groupChat.copy') ?? ''} title={t('groupChat.copy') ?? ''} className="shrink-0 px-2 py-1 text-xl">
          📋
        </button>
      )}
      {onPin && (
        <button type="button" onClick={onPin} aria-label={t('pins.pin_selected') ?? ''} data-testid="pin-selected" className="shrink-0 whitespace-nowrap rounded-full bg-amber-400 px-3 py-1.5 text-sm font-bold text-slate-900">
          📌 {t('pins.pin_selected')}
        </button>
      )}
      {onUnpin && (
        <button type="button" onClick={onUnpin} aria-label={t('pins.unpin_selected') ?? ''} data-testid="unpin-selected" className="shrink-0 whitespace-nowrap rounded-full bg-white/15 px-2.5 py-1.5 text-sm font-semibold">
          ✕📌
        </button>
      )}
      <button type="button" onClick={onForward} aria-label={t('chatActions.forward') ?? ''} title={t('chatActions.forward') ?? ''} className="shrink-0 px-2 py-1 text-xl">
        ↪️
      </button>
      {onDelete && (
        <button type="button" onClick={onDelete} aria-label={t('chatActions.delete_selected') ?? ''} title={t('chatActions.delete_selected') ?? ''} className="shrink-0 rounded-lg bg-white/15 px-2 py-1 text-xl" data-testid="delete-selected">
          🗑️
        </button>
      )}
    </div>
  );
}

export interface ChatTarget {
  kind: 'group' | 'private';
  chatId: string;
  name: string;
  photoUrl: string | null;
  /** When the chat last had a message (ms; 0 = never). */
  activityAt: number;
}

interface PrivateRow {
  id: string;
  otherPartyType: 'CENTRAL_AUTHORITY' | 'LEADER' | 'MEMBER';
  otherPartyName?: string | null;
  otherPartyPhotoUrl?: string | null;
  createdAt?: string;
  lastMessage?: { createdAt: string } | null;
}

/** The chats I used most recently first; chats with no activity at all after them, by name. */
export function byRecentActivity<T extends { name: string; activityAt: number }>(chats: T[]): T[] {
  return [...chats].sort((a, b) => b.activityAt - a.activityAt || a.name.localeCompare(b.name));
}

const MAX_TARGETS = 5;

/** ↪️ Forward — choose up to 5 chats (groups and private chats). */
export function ForwardSheet({
  source,
  isOwn,
  onClose,
  onDone,
}: {
  source: { kind: 'group' | 'private'; chatId: string; messageIds: string[] };
  /** Whether the person forwarding wrote the message (every message, when several) themselves. */
  isOwn: boolean;
  onClose: () => void;
  onDone: (count: number) => void;
}) {
  const { t } = useTranslation();
  const [chats, setChats] = useState<ChatTarget[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [filter, setFilter] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Only the central admin may send a copy without the "Forwarded" label;
  // the server decides, this just shows the switch to them.
  const [canHideLabel, setCanHideLabel] = useState(false);
  const [markForwarded, setMarkForwarded] = useState(true);

  useEffect(() => {
    let alive = true;
    api
      .get<{ canHideLabel: boolean }>('/api/chat/forward/options')
      .then((o) => alive && setCanHideLabel(Boolean(o.canHideLabel)))
      .catch(() => undefined);
    Promise.all([
      api
        .get<{ items: { communityId: string; communityName: string; status?: string }[] }>('/api/member/me/community-memberships')
        .catch(() => ({ items: [] as { communityId: string; communityName: string; status?: string }[] })),
      api.get<{ items: PrivateRow[] }>('/api/private-messages/conversations?pageSize=100').catch(() => ({ items: [] as PrivateRow[] })),
      api.get<{ groups: Record<string, string> }>('/api/chat/forward/activity').catch(() => ({ groups: {} as Record<string, string> })),
    ]).then(([groups, privates, activity]) => {
      if (!alive) return;
      const at = (iso?: string | null) => (iso ? new Date(iso).getTime() || 0 : 0);
      // The chat I wrote in most recently comes first (like the chat list), groups and private chats together.
      setChats(
        byRecentActivity<ChatTarget>([
          ...groups.items
            .filter((g) => !g.status || g.status === 'ACTIVE')
            .map((g) => ({ kind: 'group' as const, chatId: g.communityId, name: g.communityName, photoUrl: null, activityAt: at(activity.groups[g.communityId]) })),
          ...privates.items.map((p) => ({
            kind: 'private' as const,
            chatId: p.id,
            name: p.otherPartyType === 'CENTRAL_AUTHORITY' ? t('privateChat.headquarters') : p.otherPartyName || t('privateChat.someone'),
            photoUrl: p.otherPartyPhotoUrl ?? null,
            activityAt: at(p.lastMessage?.createdAt ?? p.createdAt),
          })),
        ]),
      );
    });
    return () => {
      alive = false;
    };
  }, [t]);

  const key = (c: { kind: string; chatId: string }) => `${c.kind}:${c.chatId}`;
  const shown = (chats ?? []).filter((c) => c.name.toLowerCase().includes(filter.trim().toLowerCase()));

  function toggle(c: ChatTarget) {
    const k = key(c);
    setPicked((cur) => (cur.includes(k) ? cur.filter((x) => x !== k) : cur.length >= MAX_TARGETS ? cur : [...cur, k]));
  }

  async function send() {
    setSending(true);
    setError(null);
    try {
      const targets = picked.map((k) => {
        const [kind, ...rest] = k.split(':');
        return { kind, chatId: rest.join(':') };
      });
      await api.post('/api/chat/forward', {
        source: { kind: source.kind, chatId: source.chatId, messageId: source.messageIds[0], messageIds: source.messageIds },
        targets,
        ...(canHideLabel && !isOwn ? { markForwarded } : {}),
      });
      onDone(targets.length);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 503 ? t('groupChat.storage_off') : t('chatActions.forward_failed'));
    } finally {
      setSending(false);
    }
  }

  return (
    <Sheet label={t('chatActions.forward_title')} onClose={onClose}>
      <h2 className="mb-1 font-semibold text-slate-900">↪️ {t('chatActions.forward_title')}</h2>
      <p className="mb-2 text-xs text-slate-500">{t('chatActions.forward_hint', { max: MAX_TARGETS })}</p>
      {canHideLabel && isOwn && <p className="mb-2 text-xs text-slate-500">{t('chatActions.forward_own_note')}</p>}
      {canHideLabel && !isOwn && (
        <label className="mb-2 flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={markForwarded} onChange={(e) => setMarkForwarded(e.target.checked)} className="h-4 w-4 accent-emerald-600" />
          {t('chatActions.forward_mark')}
        </label>
      )}
      <input
        type="search"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        placeholder={t('chatActions.search_chats') ?? ''}
        aria-label={t('chatActions.search_chats') ?? ''}
        className="mb-2 w-full rounded-full border border-slate-300 px-3 py-1.5 text-sm"
      />
      {!chats ? (
        <p className="py-4 text-center text-sm text-slate-500">{t('groupChat.loading')}</p>
      ) : shown.length === 0 ? (
        <p className="py-4 text-center text-sm text-slate-500">{t('chatActions.no_chats')}</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {shown.map((c) => {
            const on = picked.includes(key(c));
            return (
              <li key={key(c)}>
                <label className="flex cursor-pointer items-center gap-3 py-2">
                  <input type="checkbox" checked={on} onChange={() => toggle(c)} disabled={!on && picked.length >= MAX_TARGETS} className="h-5 w-5 accent-emerald-600" />
                  <Avatar name={c.name} photoUrl={c.photoUrl} size={36} />
                  <span className="min-w-0 flex-1 truncate text-[15px]">{c.name}</span>
                  <span className="text-xs text-slate-400">{c.kind === 'group' ? `👥 ${t('chatActions.group')}` : ''}</span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
      <div className="sticky bottom-0 mt-3 flex justify-end gap-2 bg-white pt-2">
        <button type="button" onClick={onClose} className="rounded-full px-4 py-2 text-sm text-slate-600">
          {t('chatActions.cancel')}
        </button>
        <button
          type="button"
          disabled={sending || picked.length === 0}
          onClick={() => void send()}
          className="rounded-full bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {t('chatActions.send_to', { count: picked.length })}
        </button>
      </div>
    </Sheet>
  );
}

interface SearchHit {
  id: string;
  senderName?: string;
  isOwn: boolean;
  body: string | null;
  createdAt: string;
}

/** 🔍 Search inside this chat. Tap a result to jump to it. */
export function ChatSearch({ searchPath, onPick, onClose }: { searchPath: string; onPick: (id: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [failed, setFailed] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (timer.current) window.clearTimeout(timer.current);
    const term = q.trim();
    if (term.length < 2) {
      setHits(null);
      return;
    }
    // Waits until typing stops, so a slow network isn't asked every letter.
    timer.current = window.setTimeout(() => {
      api
        .get<{ items: SearchHit[] }>(`${searchPath}?q=${encodeURIComponent(term)}`)
        .then((r) => {
          setHits(r.items);
          setFailed(false);
        })
        .catch(() => setFailed(true));
    }, 400);
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [q, searchPath]);

  function highlight(text: string) {
    const term = q.trim();
    const i = text.toLowerCase().indexOf(term.toLowerCase());
    if (i < 0 || !term) return text;
    return (
      <>
        {text.slice(0, i)}
        <mark className="rounded bg-amber-200">{text.slice(i, i + term.length)}</mark>
        {text.slice(i + term.length)}
      </>
    );
  }

  return (
    <div className="absolute inset-x-0 top-0 z-30 flex max-h-[70vh] flex-col bg-white shadow-lg">
      <div className="flex items-center gap-2 bg-brand-800 px-2 py-2 pt-[calc(env(safe-area-inset-top)+0.5rem)]">
        <button type="button" onClick={onClose} aria-label={t('chatActions.close_search') ?? ''} className="px-2 text-2xl leading-none text-white">
          ←
        </button>
        <input
          type="search"
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t('chatActions.search_placeholder') ?? ''}
          aria-label={t('chatActions.search_placeholder') ?? ''}
          className="flex-1 rounded-full px-3 py-1.5 text-sm text-slate-900"
        />
      </div>
      <div className="overflow-y-auto">
        {failed && <p className="p-3 text-sm text-red-700">{t('groupChat.load_failed')}</p>}
        {hits && hits.length === 0 && <p className="p-3 text-sm text-slate-500">{t('chatActions.no_results')}</p>}
        {hits && hits.length > 0 && (
          <ul className="divide-y divide-slate-100">
            {hits.map((h) => (
              <li key={h.id}>
                <button type="button" onClick={() => onPick(h.id)} className="block w-full px-3 py-2 text-left">
                  <span className="flex justify-between text-xs text-slate-500">
                    <span className="font-semibold">{h.isOwn ? t('groupChat.you') : h.senderName ?? ''}</span>
                    <span>{new Date(h.createdAt).toLocaleDateString([], { day: 'numeric', month: 'short' })}</span>
                  </span>
                  <span className="line-clamp-2 text-sm text-slate-800">{highlight(h.body ?? '')}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/**
 * Jump to a message, loading older pages first if it isn't on screen yet
 * (up to 10 pages). `loadOlderPage` resolves to false when nothing older
 * is left.
 */
export async function findAndJump(id: string, loadOlderPage: () => Promise<boolean>, jump: (id: string) => void, notFound: () => void) {
  const wait = () => new Promise((r) => window.setTimeout(r, 60));
  for (let i = 0; i <= 10; i++) {
    if (document.getElementById(`msg-${id}`)) {
      jump(id);
      return;
    }
    if (i === 10 || !(await loadOlderPage())) break;
    await wait();
  }
  if (document.getElementById(`msg-${id}`)) jump(id);
  else notFound();
}


/**
 * The choices after tapping 🗑️ in the selection bar: "Delete for everyone" (your own messages soon after sending; for the central admin,
 * any message) and "Delete for me" (your own messages). A choice that does not apply to everything selected is left out.
 */
export function DeleteSelectedSheet({
  count,
  canEveryone,
  canMe,
  busy,
  onEveryone,
  onMe,
  onClose,
}: {
  count: number;
  canEveryone: boolean;
  canMe: boolean;
  busy: boolean;
  onEveryone: () => void;
  onMe: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40" onClick={busy ? undefined : onClose} data-testid="delete-sheet">
      <div role="dialog" aria-label={t('chatActions.delete_title', { count }) ?? ''} className="w-full max-w-md rounded-t-3xl bg-white p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)]" onClick={(e) => e.stopPropagation()}>
        <h2 className="font-serif text-[18px] font-bold text-brand-900">{t('chatActions.delete_title', { count })}</h2>
        <div className="mt-2 divide-y divide-slate-100">
          {canEveryone && (
            <button type="button" disabled={busy} onClick={onEveryone} className="block w-full py-3 text-left disabled:opacity-50" data-testid="delete-everyone">
              <span className="block text-[15.5px] font-bold text-red-700">🗑️ {t('chatActions.delete_for_everyone')}</span>
              <span className="block text-[12.5px] text-slate-500">{t('chatActions.delete_everyone_help')}</span>
            </button>
          )}
          {canMe && (
            <button type="button" disabled={busy} onClick={onMe} className="block w-full py-3 text-left disabled:opacity-50" data-testid="delete-me">
              <span className="block text-[15.5px] font-bold text-slate-900">🗑️ {t('groupChat.delete_for_me')}</span>
              <span className="block text-[12.5px] text-slate-500">{t('chatActions.delete_me_help')}</span>
            </button>
          )}
          {!canEveryone && !canMe && <p className="py-3 text-[14px] text-slate-600">{t('chatActions.delete_not_allowed')}</p>}
          <button type="button" disabled={busy} onClick={onClose} className="block w-full py-3 text-left text-[15px] font-semibold text-slate-500">
            {t('chatActions.delete_cancel')}
          </button>
        </div>
      </div>
    </div>
  );
}
