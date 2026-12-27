import type { OutboxItem, ServerMessage } from './chatStore';
import { plainText } from './richText';
import { getLang, isLang, t, type Lang } from './texts';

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

export type AttachmentType = 'voice' | 'photo' | 'video' | 'file';
export interface ShownAttachment {
  id: string;
  type: AttachmentType;
  mimeType: string;
  name: string;
  byteSize: number;
  durationMs: number | null;
  pageCount: number | null;
  thumb: string | null;
  /** One of the two recordings of a message made in both languages. */
  language: Lang | null;
}

export type Shown =
  | { kind: 'deleted'; text: string }
  | { kind: 'text'; text: string }
  /** Files shown or played here, with the words sent along; `label`: the teaching this recording is a part of. */
  | { kind: 'media'; text: string; items: ShownAttachment[]; label: string | null }
  /** A special card (a teaching, a gathering, a daily reading, a rating): a line that opens the same chat in the website. */
  | { kind: 'open'; text: string };

const typeOf = (mime: string): AttachmentType => (mime.startsWith('audio/') ? 'voice' : mime.startsWith('image/') ? 'photo' : mime.startsWith('video/') ? 'video' : 'file');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function attachmentsOf(x: Record<string, any>): ShownAttachment[] {
  const list = (Array.isArray(x.attachments) ? x.attachments : [])
    .filter((a: any) => a && typeof a.id === 'string' && a.id)
    .map((a: any): ShownAttachment => {
      const mime = String(a.mimeType ?? '');
      return {
        id: a.id,
        type: typeOf(mime),
        mimeType: mime,
        name: String(a.originalFilename ?? ''),
        byteSize: num(a.byteSize) ?? 0,
        durationMs: num(a.durationMs),
        pageCount: num(a.pageCount),
        thumb: typeof a.thumb === 'string' ? a.thumb : null,
        language: isLang(a.language) ? a.language : null,
      };
    });
  // A voice message in both languages: the reader's own first.
  return list.sort((a, b) => Number(b.language === getLang()) - Number(a.language === getLang()));
}

/** How one message is shown on the app's own screen. */
export function describe(m: ServerMessage): Shown {
  const x = m as Record<string, any>;
  if (x.deleted) return { kind: 'deleted', text: x.deletedBySender ? t('deleted') : t('removed') };
  if (x.kind === 'JOINED') return { kind: 'text', text: typeof x.body === 'string' && x.body ? x.body : t('joined') };
  if (x.teaching || x.kind === 'GATHERING' || x.kind === 'DAILY_READING' || x.kind === 'TEACHING_RATING') {
    return { kind: 'open', text: typeof x.teaching?.title === 'string' && x.teaching.title ? x.teaching.title : typeof x.body === 'string' && x.body ? x.body : t('open_card') };
  }
  const text = typeof x.body === 'string' ? x.body : '';
  const items = attachmentsOf(x);
  if (!items.length) return { kind: 'text', text };
  const label = x.series ? [String(x.series.title ?? ''), t('part', { n: String(x.series.part ?? 1) })].filter(Boolean).join(' · ') : x.liveTeaching ? t('teaching') : null;
  return { kind: 'media', text, items, label };
}

const ICON: Record<AttachmentType, string> = { voice: '🎙️', photo: '📷', video: '🎬', file: '📎' };
export const attachmentLabel = (type: AttachmentType, name = ''): string => `${ICON[type]} ${type === 'voice' ? t('voice_message') : type === 'photo' ? t('photo') : type === 'video' ? t('video') : name || t('file')}`;

/** A message in one line (the reply bar, a preview). */
export function summaryOf(m: ServerMessage): string {
  const shown = describe(m);
  if (shown.kind !== 'media') return plainText(shown.text);
  return shown.text ? `${ICON[shown.items[0].type]} ${plainText(shown.text)}` : attachmentLabel(shown.items[0].type, shown.items[0].name);
}

export interface Translated { from: Lang; words: string }
/** The words in the reader's language, when the message was written in the other one. */
export function translationOf(m: ServerMessage): Translated | null {
  const x = (m as Record<string, any>).translation;
  return x && isLang(x.sourceLanguage) && typeof x.translatedBody === 'string' && x.translatedBody ? { from: x.sourceLanguage, words: x.translatedBody } : null;
}
/** What is said in a voice message, written down (and, when it was translated, the words as they were said). */
export function transcriptOf(m: ServerMessage): { text: string; from: Lang; original: string | null } | null {
  const x = (m as Record<string, any>).transcript;
  if (!x || typeof x.text !== 'string' || !x.text || !isLang(x.sourceLanguage)) return null;
  return { text: x.text, from: x.sourceLanguage, original: x.translated && typeof x.original === 'string' ? x.original : null };
}

/** "Ada is typing…", "3 people are typing…", or the same for a recording; empty when nobody is. */
export function groupActivity(typing: string[], recording: { name: string }[]): string {
  if (recording.length === 1) return t('recording_one', { name: recording[0].name });
  if (recording.length > 1) return t('recording_many', { count: String(recording.length) });
  if (typing.length === 1) return t('typing_one', { name: typing[0] });
  return typing.length > 1 ? t('typing_many', { count: String(typing.length) }) : '';
}

/** "1.4 MB", "320 KB". */
export function sizeLabel(bytes: number): string {
  if (bytes <= 0) return '';
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export type Row =
  | { type: 'day'; key: string; label: string }
  | { type: 'new'; key: string; count: number }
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
 * messages still waiting on the phone, with a day line between days and a "new messages" line above the first unread one (`fresh`).
 */
export function buildRows(messages: ServerMessage[], outbox: OutboxItem[], now: number = Date.now(), fresh: { id: string; count: number } | null = null): Row[] {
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
    if (fresh && c.row.type === 'message' && c.row.message.id === fresh.id) rows.push({ type: 'new', key: 'new', count: fresh.count });
    rows.push(c.row);
  }
  return rows.reverse();
}

export function initials(name: string): string {
  // Signs around a name ("|| HQ ASSEMBLY ||") are not letters of it.
  const parts = name.trim().split(/\s+/).filter((p) => /[\p{L}\p{N}]/u.test(p));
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
