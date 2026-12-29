import { reportClientError } from './reportError';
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
import { newClientId } from './chatSync';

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
  /** The message's own id, the same for every try. */
  clientId: string;
  /** Kept from long ago: only a tap on Retry sends it. */
  old?: boolean;
  /** How many times it was tried again by itself. */
  autoTries?: number;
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
/** What is being sent, shared by every chat screen of this page: a screen rebuilt while a file is still going up takes it over. */
const workMap = new Map<string, JobWork>();
interface Shared {
  scope: string;
  owner: string;
  job: MediaSendJob;
  lastProgressAt: number;
}
/** The kept-chat messages going up, as last reported: what a screen opened again shows (see the `keep` option). */
const shared = new Map<string, Shared>();
interface Evt {
  id: string;
  patch?: Partial<MediaSendJob>;
  item?: { index: number; patch: Partial<MediaPreview> };
  done?: boolean;
  from: number;
}
const listeners = new Set<(e: Evt) => void>();
let instances = 0;
/** Tells the other chat screens about a change of a kept message, and notes it for screens opened later. */
function emit(e: Evt) {
  const row = shared.get(e.id);
  if (!row) return;
  if (e.done) shared.delete(e.id);
  else {
    if (e.patch) {
      row.job = { ...row.job, ...e.patch };
      if (e.patch.progress !== undefined || e.patch.status === 'uploading') row.lastProgressAt = Date.now();
    }
    if (e.item) row.job = { ...row.job, items: row.job.items.map((it, k) => (k === e.item!.index ? { ...it, ...e.item!.patch } : it)) };
  }
  listeners.forEach((l) => l(e));
}
/** An upload that made no progress for this long, seen when the person comes back, is started again. */
const STALL_MS = 45000;
/** A kept message younger than this is sent again by itself when the chat opens; an older one waits for a tap on Retry. */
const AUTO_RESUME_MS = 2 * 60 * 60 * 1000;
/** After a failed try because of the network, the next automatic try waits at least this long. */
const AUTO_RETRY_GAP_MS = 8000;
/** While the chat stays open, what failed is looked at again this often, and tried by itself this many times in all. */
const AUTO_EVERY_MS = 20_000;
const MAX_AUTO_TRIES = 6;

/**
 * `keep` (chats only): the files being sent are kept on the phone for this member until the message is posted, so a message cut off
 * when the phone freezes or closes the app comes back when the chat is opened again, and is sent again by itself when the network
 * returns or the person comes back to the app. Without `keep` nothing changes.
 */
export function useMediaUploads(uploadPath: string, post: (out: OutgoingMessage) => Promise<boolean>, keep?: { owner: string }) {
  const [jobs, setJobs] = useState<MediaSendJob[]>([]);
  const [me] = useState(() => (instances += 1));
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
    emit({ id, patch, from: me });
  }

  function setItem(id: string, index: number, patch: Partial<MediaPreview>) {
    setJobs((prev) => prev.map((j) => (j.id === id ? { ...j, items: j.items.map((it, k) => (k === index ? { ...it, ...patch } : it)) } : j)));
    emit({ id, item: { index, patch }, from: me });
  }

  function finish(id: string) {
    workMap.delete(id);
    live.delete(id);
    if (keep) void forgetPending(id);
    emit({ id, done: true, from: me });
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
    const w = workMap.get(id);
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
      const ok = await postRef.current({ body: w.caption, attachments: w.uploaded, replyToMessageId: w.replyToMessageId, clientId: w.clientId });
      if (!workMap.has(id)) return;
      if (ok) finish(id);
      else {
        reportClientError('upload', new Error(`file uploaded but the message could not be posted: ${w.uploaded?.length ?? 0} file(s), online=${navigator.onLine}`));
        update(id, { status: 'failed', problem: 'failed' });
      }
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
    const clientId = newClientId();
    workMap.set(id, { files, caption, replyToMessageId, clientId, controller: new AbortController() });
    live.add(id);
    if (keep) void savePending({ id, owner: keep.owner, scope: uploadPath, createdAt: Date.now(), files, caption, replyToMessageId, clientId });
    const job: MediaSendJob = { id, items, caption, progress: 0, status: 'uploading' };
    if (keep) shared.set(id, { scope: uploadPath, owner: keep.owner, job, lastProgressAt: Date.now() });
    setJobs((prev) => [...prev, job]);
    void run(id);
  }

  // A message cut off while the app was closed or frozen comes back: its files were kept on the phone.
  const keepOwner = keep?.owner;
  useEffect(() => {
    if (!keepOwner) return;
    let alive = true;
    // A chat screen rebuilt while a message is still going up (the phone came back to the app): show it again and follow it.
    const adopted = [...shared.entries()].filter(([id, r]) => r.scope === uploadPath && r.owner === keepOwner && workMap.has(id));
    if (adopted.length > 0) {
      setJobs((prev) => [
        ...prev,
        ...adopted
          .filter(([id]) => !prev.some((j) => j.id === id))
          .map(([id, r]) => {
            const w = workMap.get(id)!;
            return { ...r.job, items: r.job.items.map((it, k) => (w.files[k] && (it.kind === 'photo' || it.kind === 'video') ? { ...it, previewUrl: objectUrl(w.files[k]) } : it)) };
          }),
      ]);
    }
    const follow = (e: Evt) => {
      if (e.from === me || !jobsRef.current.some((j) => j.id === e.id)) return;
      if (e.done) {
        jobsRef.current.find((j) => j.id === e.id)?.items.forEach((i) => i.previewUrl && URL.revokeObjectURL?.(i.previewUrl));
        setJobs((prev) => prev.filter((j) => j.id !== e.id));
      } else if (e.patch) setJobs((prev) => prev.map((j) => (j.id === e.id ? { ...j, ...e.patch } : j)));
      else if (e.item) setJobs((prev) => prev.map((j) => (j.id === e.id ? { ...j, items: j.items.map((it, k) => (k === e.item!.index ? { ...it, ...e.item!.patch } : it)) } : j)));
    };
    listeners.add(follow);
    void pendingFor(keepOwner, uploadPath).then((rows) => {
      if (!alive) return;
      for (const row of rows) {
        if (live.has(row.id) || workMap.has(row.id) || jobsRef.current.some((j) => j.id === row.id)) continue;
        const items = row.files.map((f) => {
          const kind = kindOf(f);
          return { name: f.name, kind, byteSize: f.size, previewUrl: kind === 'photo' || kind === 'video' ? objectUrl(f) : null };
        });
        live.add(row.id);
        const fresh = Date.now() - row.createdAt <= AUTO_RESUME_MS && (typeof navigator === 'undefined' || navigator.onLine !== false);
        workMap.set(row.id, { files: row.files, caption: row.caption, replyToMessageId: row.replyToMessageId, clientId: row.clientId ?? newClientId(), controller: new AbortController(), uploaded: row.uploaded, old: !fresh });
        const job: MediaSendJob = { id: row.id, items, caption: row.caption, progress: row.uploaded ? 1 : 0, status: fresh ? (row.uploaded ? 'sending' : 'uploading') : 'failed', ...(fresh ? {} : { problem: 'failed' as const }) };
        shared.set(row.id, { scope: uploadPath, owner: keepOwner, job, lastProgressAt: Date.now() });
        setJobs((prev) => [...prev, job]);
        if (fresh) void run(row.id);
      }
    });
    return () => {
      alive = false;
      listeners.delete(follow);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keepOwner, uploadPath]);

  // Back on screen, the network back, or simply a little later: a message that stopped tries again by itself. It carries its own id,
  // so however often it is sent there is one copy in the chat.
  const lastAuto = useRef(new Map<string, number>());
  useEffect(() => {
    if (!keepOwner) return;
    // `back`: the person has just come back (or the network has): only then is an upload that stopped moving taken as frozen. While
    // the chat is simply open, the sending itself notices a stall (chatMedia.ts), and only what has failed is tried again.
    const again = (back: boolean) => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const now = Date.now();
      for (const job of jobsRef.current) {
        const w = workMap.get(job.id);
        if (!w || w.old || (w.autoTries ?? 0) >= MAX_AUTO_TRIES) continue;
        if (now - (lastAuto.current.get(job.id) ?? 0) < AUTO_RETRY_GAP_MS) continue;
        const stalled = back && job.status === 'uploading' && now - (shared.get(job.id)?.lastProgressAt ?? now) > STALL_MS;
        if (stalled) w.controller.abort(); // the phone froze it: start it again
        else if (job.status !== 'failed' || job.problem !== 'failed') continue;
        lastAuto.current.set(job.id, now);
        w.autoTries = (w.autoTries ?? 0) + 1;
        void run(job.id);
      }
    };
    const cameBack = () => again(true);
    window.addEventListener('online', cameBack);
    document.addEventListener('visibilitychange', cameBack);
    const timer = window.setInterval(() => again(false), AUTO_EVERY_MS);
    return () => {
      window.removeEventListener('online', cameBack);
      document.removeEventListener('visibilitychange', cameBack);
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keepOwner]);

  function cancel(id: string) {
    workMap.get(id)?.controller.abort();
    finish(id);
  }

  function retry(id: string) {
    void run(id);
  }

  return { jobs, start, cancel, retry };
}
