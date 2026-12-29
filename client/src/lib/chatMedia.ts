import { reportClientError } from './reportError';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from './api';
import { isAllowedAttachmentMime, maxBytesForMime } from './attachmentLimits';
import { useMemberAuth } from './MemberAuthContext';
import { getFile, mediaKey, saveMedia, MEDIA_FILE_MAX_BYTES } from './offlineStore';
import { isDataSaverOn } from './dataSaver';

// Voice notes on screen are kept on the phone in the background (WhatsApp style auto-download), one at a time so the
// network is never crowded, so they can be listened to later without internet. Not when "Save data" is on.
const keepQueue: (() => Promise<void>)[] = [];
let keepRunning = false;
function queueKeep(job: () => Promise<void>) {
  keepQueue.push(job);
  if (keepRunning) return;
  keepRunning = true;
  void (async () => {
    while (keepQueue.length > 0) {
      const next = keepQueue.shift()!;
      try {
        await next();
      } catch {
        // This one stays a plain link; the next goes on.
      }
    }
    keepRunning = false;
  })();
}

// Helpers for the WhatsApp-style group chat: uploading photos, voice notes
// and videos straight to storage, shrinking big photos first (so they send
// quickly on mobile data), and fetching short-lived links to show media.

export interface UploadedAttachment {
  storageKey: string;
  originalFilename: string;
  mimeType: string;
  byteSize: number;
  /** Tiny blurred preview of a photo (a few KB) for slow networks — for a
   * PDF, the top of its first page (see pdfPreview.ts). */
  thumb?: string;
  /** A PDF's number of pages. */
  pageCount?: number;
  /** A voice note's length in milliseconds, so every phone can show it before the audio downloads. */
  durationMs?: number;
  /** Which language this voice clip is in (the central admin's two-language voice message only). */
  language?: 'en' | 'fr';
}

// A voice note's recorded length is noted against the file the recorder made, so it travels with the upload.
const voiceLengths = new WeakMap<Blob, number>();
export function noteVoiceLength(file: Blob, ms: number): void {
  if (Number.isFinite(ms) && ms > 0) voiceLengths.set(file, Math.round(ms));
}
export function voiceLengthOf(file: Blob): number | undefined {
  return voiceLengths.get(file);
}

// What this phone has just sent is kept in memory for a little while, so your own voice note is playable the moment it
// appears in the chat, with no waiting for it to come back down from storage.
const JUST_SENT_MAX = 6;
const JUST_SENT_MAX_BYTES = 8 * 1024 * 1024;
const JUST_SENT_TTL_MS = 30 * 60 * 1000;
const justSent: { blob: Blob; mime: string; at: number }[] = [];

export function rememberJustSent(blob: Blob, mime: string): void {
  if (blob.size === 0 || blob.size > JUST_SENT_MAX_BYTES || !mime.startsWith('audio/')) return;
  justSent.push({ blob, mime, at: Date.now() });
  while (justSent.length > JUST_SENT_MAX) justSent.shift();
}

export function findJustSent(byteSize: number, mime: string): Blob | null {
  const now = Date.now();
  for (let i = justSent.length - 1; i >= 0; i--) {
    const s = justSent[i];
    if (now - s.at > JUST_SENT_TTL_MS) continue;
    if (s.blob.size === byteSize && s.mime === mime) return s.blob;
  }
  return null;
}

export type UploadProblem = 'type' | 'size' | 'storage' | 'failed';

export class ChatUploadError extends Error {
  reason: UploadProblem;
  constructor(reason: UploadProblem) {
    super(reason);
    this.reason = reason;
  }
}

/** "audio/webm;codecs=opus" -> "audio/webm" */
export function baseMime(type: string): string {
  return (type.split(';')[0] || '').trim().toLowerCase();
}

export function extensionFor(mime: string): string {
  const map: Record<string, string> = {
    'audio/mp4': 'm4a',
    'audio/webm': 'webm',
    'audio/wav': 'wav',
    'audio/ogg': 'ogg',
    'audio/mpeg': 'mp3',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/quicktime': 'mov',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'application/pdf': 'pdf',
  };
  return map[mime] ?? 'bin';
}

/** Thrown when someone cancels an upload (the ✕ on a photo being sent). */
export class UploadCancelled extends Error {
  constructor() {
    super('cancelled');
  }
}

// Sends the file with XMLHttpRequest, the one browser tool that reports how
// much has gone up so far (fetch can't), for the progress circle.
/** How long to wait before sending a file again after the network dropped it. */
const RETRY_WAITS_MS = [1500, 4000, 10_000];
/** A file that is not moving for this long is stopped and sent again (a weak network can leave it hanging for ever at 99%). */
export const STALL_MS = 45_000;
/** After the last byte has left the page it may still be on its way: the answer is waited for longer the bigger the file
 * (as if the network carried 8 KB a second). */
export const answerWaitMs = (bytes: number) => STALL_MS + Math.round(bytes / 8);
/** A request to the server that gets no answer in this long counts as lost. */
const ASK_MS = 30_000;

function putWithProgress(url: string, body: Blob, mimeType: string, onProgress: (fraction: number) => void, signal?: AbortSignal) {
  return new Promise<number>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let timer = 0;
    let stalled = false;
    const wait = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        stalled = true;
        xhr.abort();
      }, ms);
    };
    const end = (status: number) => {
      window.clearTimeout(timer);
      resolve(status);
    };
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', mimeType);
    xhr.upload.onprogress = (e) => {
      wait(STALL_MS);
      if (e.lengthComputable && e.total > 0) onProgress(e.loaded / e.total);
    };
    xhr.upload.onload = () => wait(answerWaitMs(body.size));
    xhr.onload = () => end(xhr.status);
    xhr.onerror = () => end(0);
    xhr.onabort = () => {
      if (stalled) return end(0);
      window.clearTimeout(timer);
      reject(new UploadCancelled());
    };
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    wait(STALL_MS);
    xhr.send(body);
  });
}

/** authorizePath: the chat's "ask for an upload link" address (group or private chat).
 * With `onProgress`, reports 0–1 as the file goes up; `signal` cancels it. */
export async function uploadChatFile(
  authorizePath: string,
  file: Blob,
  filename: string,
  opts: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
): Promise<UploadedAttachment> {
  const mimeType = baseMime(file.type);
  if (!isAllowedAttachmentMime(mimeType)) throw new ChatUploadError('type');
  if (file.size > (maxBytesForMime(mimeType) ?? 0)) throw new ChatUploadError('size');
  // Storage checks the exact type it signed, so send the plain type.
  const body = file.type === mimeType ? file : new Blob([file], { type: mimeType });

  const ask = () =>
    api.post<{ storageKey: string; uploadUrl: string }>(authorizePath, { originalFilename: filename, mimeType, byteSize: body.size }, { timeoutMs: ASK_MS });
  let auth: { storageKey: string; uploadUrl: string } | null = null;
  // A weak network drops requests: each step is tried again by itself before the person is asked to. What finally fails is reported,
  // so it can be seen which step it was.
  const send = async (): Promise<number> => {
    try {
      // A new link for every try: an old one may have run out while the first try was crawling.
      auth = await ask();
    } catch (err) {
      if (err instanceof ApiError && err.status === 503) throw new ChatUploadError('storage');
      if (err instanceof ApiError && /too large/i.test(err.message)) throw new ChatUploadError('size');
      if (err instanceof ApiError && /type/i.test(err.message)) throw new ChatUploadError('type');
      auth = null;
      return err instanceof ApiError ? err.status : 0;
    }
    if (opts.signal?.aborted) throw new UploadCancelled();
    if (opts.onProgress && typeof XMLHttpRequest !== 'undefined') return putWithProgress(auth.uploadUrl, body, mimeType, opts.onProgress, opts.signal);
    const limit = new AbortController();
    const timer = setTimeout(() => limit.abort(), STALL_MS + answerWaitMs(body.size));
    opts.signal?.addEventListener('abort', () => limit.abort(), { once: true });
    const put = await fetch(auth.uploadUrl, { method: 'PUT', headers: { 'Content-Type': mimeType }, body, signal: limit.signal }).catch(() => {
      if (opts.signal?.aborted) throw new UploadCancelled();
      return null;
    });
    clearTimeout(timer);
    return !put ? 0 : put.ok ? 200 : (put.status ?? 400);
  };
  if (opts.signal?.aborted) throw new UploadCancelled();
  let status = await send();
  for (const wait of RETRY_WAITS_MS) {
    if (!(status === 0 || status === 408 || status === 429 || status >= 500)) break;
    await new Promise((r) => setTimeout(r, wait));
    if (opts.signal?.aborted) throw new UploadCancelled();
    status = await send();
  }
  if (status < 200 || status >= 300) {
    reportClientError('upload', new Error(`upload failed at storage: status ${status}, ${body.size} bytes, ${mimeType}, online=${typeof navigator === 'undefined' ? '?' : navigator.onLine}`));
    throw new ChatUploadError('failed');
  }
  rememberJustSent(body, mimeType);
  // A voice note carries the length its recorder measured (see noteVoiceLength).
  const durationMs = voiceLengthOf(file);
  return { storageKey: auth!.storageKey, originalFilename: filename, mimeType, byteSize: body.size, ...(durationMs ? { durationMs } : {}) };
}

// Light for slow networks: photos are sent at most 1280px wide (usually
// 150–300 KB), profile pictures at 512px.
const MAX_PHOTO_SIDE = 1280;
const SHRINK_ABOVE_BYTES = 400 * 1024;

/** Makes phone photos smaller (max 1280px, JPEG) — or `maxSide` if given.
 * Also turns photo types we can't send (like HEIC) into JPEG when the
 * browser can read them. Returns the original file when nothing needs
 * doing or shrinking fails. */
export async function shrinkPhoto(file: File, maxSide = MAX_PHOTO_SIDE): Promise<Blob> {
  const type = baseMime(file.type);
  const allowed = isAllowedAttachmentMime(type);
  if (allowed && file.size <= SHRINK_ABOVE_BYTES && maxSide >= MAX_PHOTO_SIDE) return file;
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file;
  let bitmap: ImageBitmap | null = null;
  const canvas = document.createElement('canvas');
  try {
    // Phones ran out of memory here ("low memory"): a camera photo opened at
    // full size takes 50–400 MB. So the photo is opened straight at the small
    // size when the browser can, and everything is let go of right after.
    const size = await imageSize(file);
    if (size && allowed && file.size <= SHRINK_ABOVE_BYTES && Math.max(size.width, size.height) <= maxSide) return file;
    bitmap = size ? await openSmall(file, size, maxSide) : null;
    if (!bitmap) bitmap = await createImageBitmap(file);
    if (allowed && file.size <= SHRINK_ABOVE_BYTES && Math.max(bitmap.width, bitmap.height) <= maxSide) return file;
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    bitmap = null;
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.78));
    if (!blob) return file;
    return allowed && blob.size >= file.size ? file : blob;
  } catch {
    return file;
  } finally {
    bitmap?.close();
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** A photo's width and height (as shown, after turning), read without
 * opening the whole picture. */
function imageSize(file: Blob): Promise<{ width: number; height: number } | null> {
  if (typeof Image === 'undefined' || typeof URL.createObjectURL !== 'function') return Promise.resolve(null);
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    const done = (size: { width: number; height: number } | null) => {
      URL.revokeObjectURL(url);
      img.src = '';
      resolve(size);
    };
    img.onload = () => done(img.naturalWidth && img.naturalHeight ? { width: img.naturalWidth, height: img.naturalHeight } : null);
    img.onerror = () => done(null);
    img.src = url;
  });
}

/** Opens the photo directly at (about) its final size, which takes a small
 * part of the memory. Null when the browser can't, or when the photo came
 * out the wrong way round (then it is opened normally). */
async function openSmall(file: Blob, size: { width: number; height: number }, maxSide: number): Promise<ImageBitmap | null> {
  const scale = Math.min(1, maxSide / Math.max(size.width, size.height));
  if (scale >= 1) return null;
  try {
    const bitmap = await createImageBitmap(file, {
      resizeWidth: Math.max(1, Math.round(size.width * scale)),
      resizeHeight: Math.max(1, Math.round(size.height * scale)),
      resizeQuality: 'high',
    });
    const sameShape = Math.abs(bitmap.width / bitmap.height - size.width / size.height) < 0.02;
    if (sameShape) return bitmap;
    bitmap.close();
    return null;
  } catch {
    return null;
  }
}

/** A tiny (48px) blurred-looking JPEG of a photo as a data URL — a few KB —
 * shown straight away in chats before the real photo downloads. */
export async function makeThumb(file: Blob): Promise<string | undefined> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return undefined;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = 48 / Math.max(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const url = canvas.toDataURL('image/jpeg', 0.5);
    return url.startsWith('data:image/jpeg;base64,') && url.length < 8000 ? url : undefined;
  } catch {
    return undefined;
  }
}

/** Best recording format this phone/browser supports. For voice: WebM first, the one every Android recording opened and converted
 * well; the server turns it into AAC, which every phone plays, a couple of minutes later (lib/audioConvert.ts). Asking newer Android
 * phones for AAC in MP4 gave some files that could not be opened at all (28 December 2026). Apple's own phones record AAC well. */
export function pickRecorderMime(kind: 'audio' | 'video'): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return undefined;
  const apple = typeof navigator !== 'undefined' && /apple/i.test(navigator.vendor ?? '');
  const options =
    kind === 'audio'
      ? [...(apple ? ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4'] : []), 'audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
      : ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm'];
  return options.find((t) => MediaRecorder.isTypeSupported(t) && isAllowedAttachmentMime(baseMime(t)));
}

// Short-lived download links, kept for 4 minutes so scrolling back and
// forth doesn't ask the server again and again.
const urlCache = new Map<string, { url: string; expires: number }>();

/** mediaBase: the chat's base address, e.g. /api/communities/:id/conversation
 * or /api/private-messages/conversations/:id. */
export async function getAttachmentUrl(mediaBase: string, messageId: string, attachmentId: string): Promise<string> {
  const hit = urlCache.get(attachmentId);
  if (hit && hit.expires > Date.now()) return hit.url;
  const res = await api.get<{ url: string; expiresAt?: string }>(
    `${mediaBase}/messages/${messageId}/attachments/${attachmentId}/download-url`,
  );
  // Keep the link until 10 minutes before it stops working (at least 4 min).
  const until = res.expiresAt ? new Date(res.expiresAt).getTime() - 10 * 60 * 1000 : 0;
  urlCache.set(attachmentId, { url: res.url, expires: Math.max(until, Date.now() + 4 * 60 * 1000) });
  return res.url;
}

/** True once the element has scrolled into view (always true where the
 * browser can't tell). */
export function useInView<T extends Element>(rootMargin = '300px'): [React.RefObject<T>, boolean] {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (inView || !ref.current || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true);
          obs.disconnect();
        }
      },
      { rootMargin },
    );
    obs.observe(ref.current);
    return () => obs.disconnect();
  }, [inView, rootMargin]);
  return [ref, inView];
}

/**
 * The address to show a chat attachment from. With `keep` (photos and voice notes), a copy kept on this phone is used first,
 * so it shows without internet; otherwise it is fetched once, shown, and kept for next time (within the size limits in
 * lib/offlineStore). If the copy cannot be fetched or kept, the plain link is used as before.
 */
export function useAttachmentUrl(
  mediaBase: string,
  messageId: string,
  attachmentId: string,
  enabled: boolean,
  keep?: { mime: string; byteSize: number },
  /** own: this phone sent it (its own copy, still in memory, is used at once). instant: show it from the link as soon as the link is
   * known, and keep the copy for offline later with keepCopy() (voice notes: no waiting for the whole file to come down first). */
  opts: { own?: boolean; instant?: boolean } = {},
) {
  const { member } = useMemberAuth();
  const ownerId = member?.personId;
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const copyKept = useRef(false);
  // The in-memory address made from a kept file is let go when the picture or voice note leaves the screen.
  const made = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (made.current) URL.revokeObjectURL(made.current);
    },
    [],
  );
  useEffect(() => {
    if (!enabled || url) return;
    let alive = true;
    const show = (u: string, isObject = false) => {
      if (!alive) {
        if (isObject) URL.revokeObjectURL(u);
        return;
      }
      if (isObject) made.current = u;
      setUrl(u);
    };
    (async () => {
      try {
        // Your own voice note, still in memory from sending it: playable the moment it appears.
        if (keep && opts.own) {
          const sent = findJustSent(keep.byteSize, keep.mime);
          if (sent) {
            if (ownerId) void saveMedia(ownerId, attachmentId, sent, keep.mime).catch(() => {});
            copyKept.current = true;
            return show(URL.createObjectURL(sent), true);
          }
        }
        if (keep && ownerId) {
          const saved = await getFile(mediaKey(ownerId, attachmentId));
          if (saved) return show(URL.createObjectURL(saved.blob), true);
        }
        const link = await getAttachmentUrl(mediaBase, messageId, attachmentId);
        // A voice note is shown as soon as its link is known; the offline copy is kept in the background, not waited for.
        if (keep && opts.instant) {
          show(link);
          if (ownerId && !copyKept.current && keep.byteSize > 0 && keep.byteSize <= MEDIA_FILE_MAX_BYTES && !isDataSaverOn() && navigator.onLine !== false) {
            copyKept.current = true;
            const mime = keep.mime;
            queueKeep(async () => {
              if (await getFile(mediaKey(ownerId, attachmentId))) return;
              const res = await fetch(link);
              if (!res.ok) {
                copyKept.current = false;
                return;
              }
              const blob = await res.blob();
              await saveMedia(ownerId, attachmentId, blob.type ? blob : new Blob([blob], { type: mime }), mime);
            });
          }
          return;
        }
        if (keep && ownerId && keep.byteSize > 0 && keep.byteSize <= MEDIA_FILE_MAX_BYTES) {
          try {
            const res = await fetch(link);
            if (res.ok) {
              const blob = await res.blob();
              const typed = blob.type ? blob : new Blob([blob], { type: keep.mime });
              void saveMedia(ownerId, attachmentId, typed, keep.mime);
              return show(URL.createObjectURL(typed), true);
            }
          } catch {
            // Could not fetch it as a file (for example the storage refuses it): the plain link below still works.
          }
        }
        show(link);
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [enabled, url, attempt, mediaBase, messageId, attachmentId, ownerId, keep?.mime, keep?.byteSize, opts.own, opts.instant]);

  /** Try again after a failure, or when the link has stopped working (it asks the server for a fresh one). */
  function retry() {
    urlCache.delete(attachmentId);
    setFailed(false);
    setUrl(null);
    setAttempt((n) => n + 1);
  }

  /** Keeps a copy on this phone for offline listening, once the audio has come down (so it is not fetched twice at the same time). */
  async function keepCopy() {
    if (!keep || !ownerId || copyKept.current || keep.byteSize <= 0 || keep.byteSize > MEDIA_FILE_MAX_BYTES) return;
    copyKept.current = true;
    try {
      if (await getFile(mediaKey(ownerId, attachmentId))) return;
      const res = await fetch(await getAttachmentUrl(mediaBase, messageId, attachmentId));
      if (!res.ok) return;
      const blob = await res.blob();
      await saveMedia(ownerId, attachmentId, blob.type ? blob : new Blob([blob], { type: keep.mime }), keep.mime);
    } catch {
      copyKept.current = false;
    }
  }

  return { url, failed, retry, keepCopy };
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
