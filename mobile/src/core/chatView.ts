import type { OutboxItem, ServerMessage } from './chatStore';
import { getLang, t } from './texts';

// What the native chat screen shows, worked out from the saved messages (pure logic, tested on a computer).

export type Tick = 'sent' | 'delivered' | 'read';

/** The change the server reports for a recent message (ticks, reactions, edits, removals) — the "recent" list of the chat answer. */
export interface RecentChange { id: string; [key: string]: unknown }

/** Applies one reported change to a kept message and returns the new copy (the website does the same with the same fields). */
export function applyChange(m: ServerMessage, c: RecentChange): ServerMessage {
  const next: ServerMessage = { ...m };
  for (const key of ['deleted', 'deletedBySender', 'edited', 'body', 'translation', 'transcript', 'reactions', 'status'] as const) {
    if (key in c && c[key] !== undefined) next[key] = c[key];
  }
  if (c.deleted === true) {
    next.body = null;
    next.attachments = [];
    next.replyTo = null;
    next.reactions = [];
  }
  return next;
}

export function tickOf(status: unknown): Tick {
  return status === 'read' ? 'read' : status === 'delivered' ? 'delivered' : 'sent';
}

/** The tick marks as text: one grey for sent, two grey for delivered, two blue (the screen colours them) for read. */
export function tickText(t: Tick): string {
  return t === 'sent' ? '✓' : '✓✓';
}

export interface ShownAttachment { id: string; mimeType: string; durationMs: number | null; thumb: string | null }

export type Shown =
  | { kind: 'deleted'; text: string }
  | { kind: 'text'; text: string }
  | { kind: 'voice'; text: string; attachment: ShownAttachment }
  | { kind: 'photo'; text: string; attachment: ShownAttachment }
  | { kind: 'open'; text: string; why: 'file' | 'card' };

/**
 * How one message is shown on the native screen. Text, a voice message (played here) and a photo (shown here, with its caption) are
 * shown here; a file, a video, or one of the special cards (teaching, gathering, daily reading, rating) is shown as a line that opens
 * the same chat in the web view, which can show it.
 */
export function describe(m: ServerMessage): Shown {
  const x = m as Record<string, any>;
  if (x.deleted) return { kind: 'deleted', text: x.deletedBySender ? t('deleted') : t('removed') };
  if (x.kind === 'JOINED') return { kind: 'text', text: typeof x.body === 'string' && x.body ? x.body : t('joined') };
  if (x.teaching || x.series || x.kind === 'GATHERING' || x.kind === 'DAILY_READING' || x.kind === 'TEACHING_RATING' || x.liveTeaching) {
    return { kind: 'open', text: typeof x.teaching?.title === 'string' && x.teaching.title ? x.teaching.title : t('open_card'), why: 'card' };
  }
  const first = Array.isArray(x.attachments) ? x.attachments[0] : undefined;
  if (first) {
    const mime = String(first.mimeType ?? '');
    const caption = typeof x.body === 'string' ? x.body : '';
    const attachment: ShownAttachment = {
      id: String(first.id ?? ''),
      mimeType: mime,
      durationMs: typeof first.durationMs === 'number' ? first.durationMs : null,
      thumb: typeof first.thumb === 'string' ? first.thumb : null,
    };
    if (attachment.id && mime.startsWith('audio/')) return { kind: 'voice', text: caption, attachment };
    if (attachment.id && mime.startsWith('image/')) return { kind: 'photo', text: caption, attachment };
    const label = mime.startsWith('video/') ? `🎬 ${t('video')}` : mime.startsWith('audio/') ? `🎙️ ${t('voice_message')}` : mime.startsWith('image/') ? `📷 ${t('photo')}` : `📎 ${String(first.originalFilename ?? t('file'))}`;
    return { kind: 'open', text: caption ? `${label}\n${caption}` : label, why: 'file' };
  }
  return { kind: 'text', text: typeof x.body === 'string' ? x.body : '' };
}

export type Row =
  | { type: 'day'; key: string; label: string }
  | { type: 'message'; key: string; message: ServerMessage }
  | { type: 'pending'; key: string; item: OutboxItem };

const dayKey = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

/** "Today", "Yesterday" or the date. */
export function dayLabel(at: number, now: number = Date.now()): string {
  if (dayKey(at) === dayKey(now)) return t('today');
  if (dayKey(at) === dayKey(now - 24 * 3600 * 1000)) return t('yesterday');
  return new Date(at).toLocaleDateString(getLang() === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'long', year: new Date(at).getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric' });
}

export function timeLabel(t: number): string {
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * The list the screen draws, newest first (the screen is upside down so it opens at the newest): messages from the server and the
 * messages still waiting on the phone, with a day line between days.
 */
export function buildRows(messages: ServerMessage[], outbox: OutboxItem[], now: number = Date.now()): Row[] {
  const chrono: { at: number; row: Row }[] = [];
  for (const m of messages) chrono.push({ at: Date.parse(m.createdAt), row: { type: 'message', key: m.id, message: m } });
  for (const o of outbox) chrono.push({ at: o.createdAt, row: { type: 'pending', key: `out:${o.clientId}`, item: o } });
  chrono.sort((a, b) => a.at - b.at);
  const rows: Row[] = [];
  let lastDay = '';
  for (const c of chrono) {
    const k = dayKey(c.at);
    if (k !== lastDay) {
      rows.push({ type: 'day', key: `day:${k}`, label: dayLabel(c.at, now) });
      lastDay = k;
    }
    rows.push(c.row);
  }
  return rows.reverse();
}

/** The id of the newest message written by someone else (the one to mark as read when the screen is on), or null. */
export function newestOthersId(messages: ServerMessage[]): string | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) if (!(messages[i] as Record<string, unknown>).isOwn) return messages[i].id;
  return null;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

/** "typing…", "online", "last seen today at 10:45" for the line under a private chat's name; empty when nothing is known. */
export function presenceLabel(h: { online: boolean; lastSeenAt: string | null; typing: boolean; recording: boolean }, now: number = Date.now()): string {
  if (h.recording) return t('presence_recording');
  if (h.typing) return t('presence_typing');
  if (h.online) return t('presence_online');
  if (!h.lastSeenAt) return '';
  const at = Date.parse(h.lastSeenAt);
  if (Number.isNaN(at)) return '';
  const day = dayLabel(at, now);
  const near = day === t('today') || day === t('yesterday');
  return t('last_seen', { day: near ? day.toLowerCase() : getLang() === 'fr' ? `le ${day}` : day, time: timeLabel(at) });
}

/** "0:07", "1:05": a length in milliseconds, as shown next to a voice message. */
export function clock(ms: number | null | undefined): string {
  const total = Math.max(0, Math.round((ms ?? 0) / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
