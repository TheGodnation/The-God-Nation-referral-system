import { useEffect, useRef, useState } from 'react';
import {
  ChatUploadError,
  UploadCancelled,
  baseMime,
  extensionFor,
  makeThumb,
  shrinkPhoto,
  uploadChatFile,
  voiceLengthOf,
  type UploadedAttachment,
  type UploadProblem,
} from './chatMedia';
import { isPdf, readPdf } from './pdfPreview';
import type { OutgoingMessage } from '../components/chat/ChatComposer';
import { forgetPending, markUploaded, pendingFor, savePending } from './pendingUploads';

// Photos, videos and documents sent the WhatsApp way: once Send is tapped
// on the preview screen they show in the chat as your own message with a progress circle,
// upload in the background, and are posted once every file is up. The ✕
// stops one; a failed one can be tried again without uploading what
// already went up.
export interface MediaPreview {
  name: string;
  kind: 'photo' | 'video' | 'document' | 'voice';
  previewUrl: string | null;
  byteSize: number;
  /** PDFs: the top of page 1 and the page count, once read. */
  thumb?: string;
  pageCount?: number;
  /** A voice note's recorded length in milliseconds, shown on the sending bubble straight away. */
  durationMs?: number;
}

// How long a PDF's preview may hold up the message once its upload is done.
const PDF_PREVIEW_GRACE_MS = 5000;

export interface MediaSendJob {
  id: string;
  items: MediaPreview[];
  /** 0–1 across all the files in this message. */
  progress: number;
  status: 'uploading' | 'sending' | 'failed';
  problem?: UploadProblem;
  caption?: string;
}

interface JobWork {
  files: File[];
  caption?: string;
  replyToMessageId?: string;
  controller: AbortController;
  uploaded?: UploadedAttachment[];
}

function kindOf(file: File): MediaPreview['kind'] {
  const type = baseMime(file.type);
  return type.startsWith('image/') ? 'photo' : type.startsWith('video/') ? 'video' : type.startsWith('audio/') ? 'voice' : 'document';
}

function objectUrl(b: Blob): string | null {
  return typeof URL.createObjectURL === 'function' ? URL.createObjectURL(b) : null;
}

let counter = 0;
/** Messages going up right now in this page (also those whose chat screen was left): a screen opened again must not start them twice. */
const live = new Set<string>();
/** A kept message younger than this is sent again by itself when the chat opens; an older one waits for a tap on Retry. */
const AUTO_RESUME_MS = 2 * 60 * 60 * 1000;
/** After a failed try because of the network, the next automatic try waits at least this long. */
const AUTO_RETRY_GAP_MS = 8000;

/**
 * `keep` (chats only): the files being sent are kept on the phone for this member until the message is posted, so a message cut off
 * when the phone freezes or closes the app comes back when the chat is opened again, and is sent again by itself when the network
 * returns or the person comes back to the app. Without `keep` nothing changes.
 */
export function useMediaUploads(uploadPath: string, post: (out: OutgoingMessage) => Promise<boolean>, keep?: { owner: string }) {
  const [jobs, setJobs] = useState<MediaSendJob[]>([]);
  const work = useRef(new Map<string, JobWork>());
  const jobsRef = useRef(jobs);
  jobsRef.current = jobs;
  const postRef = useRef(post);
  postRef.current = post;

  // Leaving the chat does NOT stop what is still going up: a voice note or photo that is on its way carries on and is posted, so it is
  // there when the chat is opened again (on a slow connection an upload can take a while, and people often leave the chat meanwhile).
  // Only the pictures shown for them on this screen are let go of.
  useEffect(
    () => () => {
      for (const job of jobsRef.current) job.items.forEach((i) => i.previewUrl && URL.revokeObjectURL?.(i.previewUrl));
    },
    [],
  );

  function update(id: string, patch: Partial<MediaSendJob>) {
    setJobs((prev) => prev.map((j) => (j.id === id ? { ...j, ...patch } : j)));
  }

  function setItem(id: string, index: number, patch: Partial<MediaPreview>) {
    setJobs((prev) => prev.map((j) => (j.id === id ? { ...j, items: j.items.map((it, k) => (k === index ? { ...it, ...patch } : it)) } : j)));
  }

  function finish(id: string) {
    work.current.delete(id);
    live.delete(id);
    if (keep) void forgetPending(id);
    setJobs((prev) => {
      prev.find((j) => j.id === id)?.items.forEach((i) => i.previewUrl && URL.revokeObjectURL?.(i.previewUrl));
      return prev.filter((j) => j.id !== id);
    });
  }

  async function uploadAll(id: string, w: JobWork): Promise<UploadedAttachment[]> {
    const fractions = w.files.map(() => 0);
    const report = () => update(id, { progress: fractions.reduce((a, b) => a + b, 0) / fractions.length });
    return Promise.all(
      w.files.map(async (file, i) => {
        const type = baseMime(file.type);
        let blob: Blob = file;
        let name = file.name || `file.${extensionFor(type)}`;
        let thumb: string | undefined;
        if (type.startsWith('image/')) {
          blob = await shrinkPhoto(file);
          if (blob !== file) name = name.replace(/\.[^.]+$/, '') + '.jpg';
          thumb = await makeThumb(blob);
        }
        // A PDF's first page is read while it uploads.
        const pdf = isPdf(type) ? readPdf(file) : null;
        void pdf?.then((info) => {
          if (info) setItem(id, i, { thumb: info.thumb, pageCount: info.pageCount });
        });
        const up = await uploadChatFile(uploadPath, blob, name, {
          signal: w.controller.signal,
          onProgress: (f) => {
            fractions[i] = f;
            report();
          },
        });
        fractions[i] = 1;
        report();
        if (pdf) {
          const info = await Promise.race([pdf, new Promise<null>((r) => window.setTimeout(() => r(null), PDF_PREVIEW_GRACE_MS))]);
          if (info) return { ...up, pageCount: info.pageCount, ...(info.thumb ? { thumb: info.thumb } : {}) };
        }
        return thumb ? { ...up, thumb } : up;
      }),
    );
  }

  async function run(id: string) {
    const w = work.current.get(id);
    if (!w) return;
    w.controller = new AbortController();
    const { signal } = w.controller;
    update(id, { status: w.uploaded ? 'sending' : 'uploading', problem: undefined });
    try {
      if (!w.uploaded) {
        w.uploaded = await uploadAll(id, w);
        if (keep && !signal.aborted) void markUploaded(id, w.uploaded);
      }
      if (signal.aborted) return;
      update(id, { status: 'sending', progress: 1 });
      const ok = await postRef.current({ body: w.caption, attachments: w.uploaded, replyToMessageId: w.replyToMessageId });
      if (!work.current.has(id)) return;
      if (ok) finish(id);
      else update(id, { status: 'failed', problem: 'failed' });
    } catch (err) {
      if (err instanceof UploadCancelled || signal.aborted) return;
      w.controller.abort(); // stop the message's other files too
      update(id, { status: 'failed', problem: err instanceof ChatUploadError ? err.reason : 'failed' });
    }
  }

  function start(files: File[], replyToMessageId?: string, caption?: string) {
    if (files.length === 0) return;
    counter += 1;
    const id = `upload-${Date.now()}-${counter}`;
    const items = files.map((f) => {
      const kind = kindOf(f);
      return { name: f.name, kind, byteSize: f.size, previewUrl: kind === 'photo' || kind === 'video' ? objectUrl(f) : null, durationMs: kind === 'voice' ? voiceLengthOf(f) : undefined };
    });
    work.current.set(id, { files, caption, replyToMessageId, controller: new AbortController() });
    live.add(id);
    if (keep) void savePending({ id, owner: keep.owner, scope: uploadPath, createdAt: Date.now(), files, caption, replyToMessageId });
    setJobs((prev) => [...prev, { id, items, caption, progress: 0, status: 'uploading' }]);
    void run(id);
  }

  // A message cut off while the app was closed or frozen comes back: its files were kept on the phone.
  const keepOwner = keep?.owner;
  useEffect(() => {
    if (!keepOwner) return;
    let alive = true;
    void pendingFor(keepOwner, uploadPath).then((rows) => {
      if (!alive) return;
      for (const row of rows) {
        if (live.has(row.id) || work.current.has(row.id)) continue;
        const items = row.files.map((f) => {
          const kind = kindOf(f);
          return { name: f.name, kind, byteSize: f.size, previewUrl: kind === 'photo' || kind === 'video' ? objectUrl(f) : null };
        });
        work.current.set(row.id, { files: row.files, caption: row.caption, replyToMessageId: row.replyToMessageId, controller: new AbortController(), uploaded: row.uploaded });
        live.add(row.id);
        const fresh = Date.now() - row.createdAt <= AUTO_RESUME_MS && (typeof navigator === 'undefined' || navigator.onLine !== false);
        setJobs((prev) => [...prev, { id: row.id, items, caption: row.caption, progress: row.uploaded ? 1 : 0, status: fresh ? (row.uploaded ? 'sending' : 'uploading') : 'failed', ...(fresh ? {} : { problem: 'failed' as const }) }]);
        if (fresh) void run(row.id);
      }
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keepOwner, uploadPath]);

  // Back on screen, or the network is back: a message that stopped while its files were going up tries again by itself (one that
  // already uploaded is posted only by a tap on Retry, so a message is never posted twice).
  const lastAuto = useRef(new Map<string, number>());
  useEffect(() => {
    if (!keepOwner) return;
    const again = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = Date.now();
      for (const job of jobsRef.current) {
        const w = work.current.get(job.id);
        if (job.status !== 'failed' || job.problem !== 'failed' || !w || w.uploaded) continue;
        if (now - (lastAuto.current.get(job.id) ?? 0) < AUTO_RETRY_GAP_MS) continue;
        lastAuto.current.set(job.id, now);
        void run(job.id);
      }
    };
    window.addEventListener('online', again);
    document.addEventListener('visibilitychange', again);
    return () => {
      window.removeEventListener('online', again);
      document.removeEventListener('visibilitychange', again);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keepOwner]);

  function cancel(id: string) {
    work.current.get(id)?.controller.abort();
    finish(id);
  }

  function retry(id: string) {
    void run(id);
  }

  return { jobs, start, cancel, retry };
}
