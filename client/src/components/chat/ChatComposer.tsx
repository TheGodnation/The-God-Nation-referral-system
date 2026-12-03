import { LengthNote } from '../LengthNote';
import { MAX_MESSAGE_CHARS, isTooLong } from '../../lib/textLimits';
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_ATTACHMENTS_PER_MESSAGE } from '../../lib/attachmentLimits';
import {
  ChatUploadError,
  baseMime,
  extensionFor,
  formatDuration,
  noteVoiceLength,
  pickRecorderMime,
  uploadChatFile,
  type UploadedAttachment,
  type UploadProblem,
} from '../../lib/chatMedia';
import { chatBitrate, enhanceMic, explainMicProblem, micProblemKey, openMic, reportMicProblem, type EnhancedMic } from '../../lib/voiceCapture';
import { VideoRecorder } from './VideoRecorder';
import { MediaPreview } from './MediaPreview';
import { ReplyQuote } from './MessageBubble';
import { VoiceInputButton } from '../VoiceInputButton';
import { ChatIcon } from './icons';
import type { ChatMessage } from './types';
import { loadDraft, saveDraft } from '../../lib/drafts';
import { cameroonLabel, fromLocalInput, toLocalInput } from '../../lib/scheduleTime';
import { LinkPreviewCard, firstUrl, withoutPreview } from '../LinkPreviewCard';
import { SelectionFormatBar } from '../FormatBar';
import { LiveFormatTextarea } from '../LiveFormatTextarea';
import { pasteIntoText } from '../../lib/pasteHtml';
import { waitForReload } from '../../lib/waitForReload';

export interface OutgoingMessage {
  body?: string;
  attachments?: UploadedAttachment[];
  replyToMessageId?: string;
  /** The central admin marked this message as a live teaching. */
  liveTeaching?: boolean;
}

// One recording of the central admin's two-language voice message.
interface Clip {
  blob: Blob;
  mime: string;
  ms: number;
  url: string;
  at: number;
}
type ClipLanguage = 'en' | 'fr';

// The emoji list is only downloaded the first time someone opens the panel.
const EmojiPanel = lazy(() => import('./EmojiPanel').then((m) => m ?? waitForReload()));

const MAX_VOICE_MS = 5 * 60 * 1000;
// How many bars the live waveform shows while recording (newest on the right).
const LIVE_BARS = 40;
const MIN_VOICE_MS = 700;
// WhatsApp's own per-message character limit — the server enforces the same.

// The WhatsApp-style bar at the bottom of a chat: the smiley opens an emoji
// panel in the keyboard's place, then the message box, the paperclip
// (photos/videos/documents/video recording) and the camera; the big round
// button records a voice note, or sends once something is typed. Recording
// needs no holding: it shows a live waveform with Delete, Pause/Resume and
// Send.
export function ChatComposer({
  uploadPath,
  replyTo,
  onCancelReply,
  onSend,
  onPickMedia,
  onTyping,
  onRecording,
  bilingual = false,
  onSchedule,
  onNewTeaching,
  draftKey,
  voiceOnly = false,
}: {
  /** Where to ask for an upload link (group or private chat). */
  uploadPath: string;
  replyTo: ChatMessage | null;
  onCancelReply: () => void;
  onSend: (msg: OutgoingMessage) => Promise<boolean>;
  /** Photos/videos/documents sent from the preview screen, with their
   * caption: the chat shows them straight away as a message with a progress
   * circle and sends them (see useMediaUploads). */
  onPickMedia: (files: File[], caption?: string) => void;
  /** Only for the central admin in an assembly: opens the "new teaching" screen. */
  onNewTeaching?: () => void;
  /** Tells the others "typing…" (sent at most every few seconds). */
  onTyping?: (typing: boolean) => void;
  /** Tells the others "recording a voice message…" while a recording is open (`live`: it is a live teaching). */
  onRecording?: (recording: boolean, live: boolean) => void;
  /** Only for the central admin in an assembly: a voice message recorded in English and French. */
  bilingual?: boolean;
  /** "Send later" for the two-language voice message: keeps it for a group and a time instead of sending it now. */
  onSchedule?: (msg: OutgoingMessage, postAtIso: string) => Promise<boolean>;
  /** Where to keep what is typed but not sent yet (see lib/drafts). The
   * parent keys the composer by this, so each chat has its own box. */
  draftKey?: string;
  /** "Voice notes only" in this group (the central admin's switch): no text box, photos or files; the microphone stays. */
  voiceOnly?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [text, setText] = useState(() => loadDraft(draftKey));
  // The link whose preview card the writer took off: it is sent without the card.
  const [noCardFor, setNoCardFor] = useState<string | null>(null);
  const latestText = useRef(text);
  // In "voice notes only" there is no text to send.
  useEffect(() => {
    if (voiceOnly) setText('');
  }, [voiceOnly]);
  latestText.current = text;

  // Keep the draft as it is typed, and again whenever the page is left or
  // hidden (switching apps), so nothing typed is lost.
  useEffect(() => {
    if (!draftKey) return;
    const timer = window.setTimeout(() => saveDraft(draftKey, text), 300);
    return () => window.clearTimeout(timer);
  }, [draftKey, text]);
  useEffect(() => {
    if (!draftKey) return;
    const flush = () => saveDraft(draftKey, latestText.current);
    const onHide = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      flush();
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [draftKey]);
  const lastTypingSent = useRef(0);

  function signalTyping(value: string) {
    if (!onTyping) return;
    const now = Date.now();
    if (!value.trim()) {
      if (lastTypingSent.current) onTyping(false);
      lastTypingSent.current = 0;
      return;
    }
    if (now - lastTypingSent.current > 3000) {
      lastTypingSent.current = now;
      onTyping(true);
    }
  }
  const [menuOpen, setMenuOpen] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  // The Bold / Italic / Strikethrough bar: shown while words are selected in the box.
  const [hasSelection, setHasSelection] = useState(false);
  const barPressedAt = useRef(0);
  // Where the caret was in the message box, so an emoji picked while the
  // keyboard is hidden still lands in the right place.
  const cursorRef = useRef<{ start: number; end: number } | null>(null);
  const [videoOpen, setVideoOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const textRef = useRef<HTMLTextAreaElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  // Picked files wait on the WhatsApp-style preview screen (caption, add
  // more, remove) until Send.
  const [preview, setPreview] = useState<File[] | null>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const docRef = useRef<HTMLInputElement>(null);

  // Voice note recording
  const [recording, setRecording] = useState<{ locked: boolean; paused: boolean } | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  // The voice clean-up (compressor, limiter) between the microphone and the recording; let go of when the recording ends.
  const enhancedRef = useRef<EnhancedMic | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const lockedRef = useRef(false);
  // Recorded time leaves out paused stretches: time banked before the last
  // pause, plus the time since the last start/resume.
  const bankedMsRef = useRef(0);
  const resumedAtRef = useRef(0);
  const pausedRef = useRef(false);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  // Listening to what was recorded so far, while paused.
  const [listening, setListening] = useState(false);
  const listenRef = useRef<{ audio: HTMLAudioElement; url: string } | null>(null);
  // The two-language voice message: the panel, its clips, and which clip is being recorded now.
  const [dual, setDual] = useState<{ clips: Partial<Record<ClipLanguage, Clip>>; live: boolean; later: boolean; when: string } | null>(null);
  const [scheduledNote, setScheduledNote] = useState<string | null>(null);
  const dualTargetRef = useRef<ClipLanguage | null>(null);

  useEffect(() => {
    if (replyTo) textRef.current?.focus();
  }, [replyTo]);

  const isRecording = recording !== null;
  const dualLive = Boolean(dual?.live);
  // "…is recording" for the others, kept alive every few seconds while the recorder is open.
  useEffect(() => {
    if (!isRecording || !onRecording) return;
    onRecording(true, dualLive);
    const timer = window.setInterval(() => onRecording(true, dualLive), 4000);
    return () => {
      window.clearInterval(timer);
      onRecording(false, dualLive);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRecording, dualLive]);
  useEffect(() => {
    if (!isRecording) return;
    const timer = window.setInterval(() => {
      const ms = recordedMs();
      setElapsed(ms);
      if (ms >= MAX_VOICE_MS) finishVoice(true);
      else if (!pausedRef.current) setLevels((prev) => [...prev, micLevel()].slice(-LIVE_BARS));
    }, 100);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRecording]);

  useEffect(
    () => () => {
      streamRef.current?.getTracks().forEach((tr) => tr.stop());
      enhancedRef.current?.close();
      enhancedRef.current = null;
      void audioCtxRef.current?.close().catch(() => {});
      stopListeningNow();
    },
    [],
  );

  function problemText(reason: UploadProblem) {
    if (reason === 'storage') return t('groupChat.storage_off');
    if (reason === 'size') return t('groupChat.too_big');
    if (reason === 'type') return t('groupChat.wrong_type');
    return t('groupChat.upload_failed');
  }

  function resizeText(el: HTMLTextAreaElement) {
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }

  // Dictation (Web Speech API) — distinct from the 🎤 voice-NOTE recorder
  // below, which records and sends audio instead of typing it. The
  // textarea is controlled, so resizing happens in the effect below once
  // the new value actually reaches the DOM (unlike typing's onChange,
  // which can resize synchronously off the browser's own DOM update).
  function onVoiceInputResult(transcript: string) {
    const next = text.trim() ? `${text.trim()} ${transcript}` : transcript;
    setText(next);
    signalTyping(next);
  }

  useEffect(() => {
    if (textRef.current) resizeText(textRef.current);
  }, [text]);

  // ---------- Emoji panel ----------
  function rememberCursor(el: HTMLTextAreaElement) {
    cursorRef.current = { start: el.selectionStart ?? el.value.length, end: el.selectionEnd ?? el.value.length };
  }

  function caret() {
    const c = cursorRef.current;
    const start = Math.min(c?.start ?? text.length, text.length);
    return { start, end: Math.max(start, Math.min(c?.end ?? start, text.length)) };
  }

  function insertEmoji(emoji: string) {
    const { start, end } = caret();
    const next = text.slice(0, start) + emoji + text.slice(end);
    if (next.length > MAX_MESSAGE_CHARS) return;
    cursorRef.current = { start: start + emoji.length, end: start + emoji.length };
    setText(next);
    signalTyping(next);
  }

  // The panel's delete key: removes the selection, or else one whole emoji
  // or letter before the caret (an emoji can be several characters long).
  function deleteBeforeCaret() {
    const { start, end } = caret();
    let from = start;
    if (start === end) {
      const before = text.slice(0, start);
      const Segmenter = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: string }) => { segment(s: string): Iterable<{ segment: string }> } }).Segmenter;
      const parts = Segmenter ? Array.from(new Segmenter(undefined, { granularity: 'grapheme' }).segment(before), (x) => x.segment) : Array.from(before);
      from = start - (parts[parts.length - 1]?.length ?? 0);
    }
    const next = text.slice(0, from) + text.slice(end);
    cursorRef.current = { start: from, end: from };
    setText(next);
    signalTyping(next);
  }

  function toggleEmoji() {
    if (emojiOpen) {
      setEmojiOpen(false);
      textRef.current?.focus();
    } else {
      // Hides the phone keyboard so the panel can take its place.
      textRef.current?.blur();
      setMenuOpen(false);
      setEmojiOpen(true);
    }
  }

  // ---------- Attachments ----------
  function addFiles(list: FileList | null) {
    setMenuOpen(false);
    setError(null);
    if (!list || list.length === 0) return;
    const picked = Array.from(list);
    const already = preview ?? [];
    const files = [...already, ...picked].slice(0, MAX_ATTACHMENTS_PER_MESSAGE);
    if (files.length < already.length + picked.length) setError(t('groupChat.max_files', { count: MAX_ATTACHMENTS_PER_MESSAGE }));
    setEmojiOpen(false);
    textRef.current?.blur();
    setPreview(files);
  }

  function sendPreview(caption: string) {
    if (!preview?.length) return;
    onPickMedia(preview, caption || undefined);
    setPreview(null);
    // What was typed in the bar became the caption.
    if (text) {
      setText('');
      signalTyping('');
      cursorRef.current = null;
    }
  }

  function onVideoRecorded(blob: Blob) {
    setVideoOpen(false);
    const mime = baseMime(blob.type);
    const file = new File([blob], `video-${Date.now()}.${extensionFor(mime)}`, { type: mime });
    const dt = typeof DataTransfer !== 'undefined' ? new DataTransfer() : null;
    if (dt) {
      dt.items.add(file);
      addFiles(dt.files);
    } else {
      addFiles({ 0: file, length: 1, item: () => file } as unknown as FileList);
    }
  }

  // ---------- Sending ----------
  const hasContent = text.trim().length > 0;

  async function send() {
    if (!hasContent || busy || isTooLong(text, MAX_MESSAGE_CHARS)) return;
    setBusy(true);
    setError(null);
    const trimmed = text.trim();
    const ok = await onSend({
      body: trimmed ? (noCardFor && firstUrl(trimmed) === noCardFor ? withoutPreview(trimmed) : trimmed) : undefined,
      replyToMessageId: replyTo?.id,
    });
    setBusy(false);
    if (ok) {
      signalTyping('');
      setNoCardFor(null);
      setText('');
      cursorRef.current = null;
      if (textRef.current) textRef.current.style.height = 'auto';
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    if (e.key === 'Enter' && !e.shiftKey && !coarse) {
      e.preventDefault();
      void send();
    }
  }

  // ---------- Voice notes ----------
  async function startVoice(): Promise<boolean> {
    setError(null);
    const mime = pickRecorderMime('audio');
    if (!navigator.mediaDevices?.getUserMedia || !mime) {
      setError(t('groupChat.no_recording'));
      return false;
    }
    let stream: MediaStream;
    try {
      stream = await openMic();
    } catch (err) {
      // The real reason, not always "blocked": refused, busy with another app (a call), no microphone, or something else.
      const { problem, permission } = await explainMicProblem(err);
      setError(t(micProblemKey(problem)));
      reportMicProblem(err, 'chat', permission);
      return false;
    }
    // What is recorded is the voice after a gentle clean-up (even, loud, never crackling) at a better quality than before; the
    // level meter on screen keeps listening to the plain microphone.
    const enhanced = enhanceMic(stream);
    enhancedRef.current = enhanced;
    const rec = new MediaRecorder(enhanced.stream, { mimeType: mime, audioBitsPerSecond: chatBitrate() });
    chunksRef.current = [];
    rec.ondataavailable = (e) => e.data.size > 0 && chunksRef.current.push(e.data);
    rec.start(500);
    recorderRef.current = rec;
    streamRef.current = stream;
    bankedMsRef.current = 0;
    resumedAtRef.current = Date.now();
    pausedRef.current = false;
    lockedRef.current = false;
    startLevelMeter(stream);
    setElapsed(0);
    setLevels([]);
    setEmojiOpen(false);
    setRecording({ locked: false, paused: false });
    return true;
  }

  function recordedMs() {
    return bankedMsRef.current + (pausedRef.current ? 0 : Date.now() - resumedAtRef.current);
  }

  // Listens to the microphone (without recording anything extra) so the
  // waveform moves with the voice. Phones without Web Audio get a flat line.
  function startLevelMeter(stream: MediaStream) {
    try {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(analyser);
      audioCtxRef.current = ctx;
      analyserRef.current = analyser;
    } catch {
      audioCtxRef.current = null;
      analyserRef.current = null;
    }
  }

  function stopLevelMeter() {
    void audioCtxRef.current?.close().catch(() => {});
    audioCtxRef.current = null;
    analyserRef.current = null;
  }

  function micLevel(): number {
    const analyser = analyserRef.current;
    if (!analyser) return 0.12;
    const data = new Uint8Array(analyser.fftSize);
    analyser.getByteTimeDomainData(data);
    let sum = 0;
    for (const v of data) sum += ((v - 128) / 128) ** 2;
    return Math.max(0.12, Math.min(1, Math.sqrt(sum / data.length) * 5));
  }

  function togglePause() {
    const rec = recorderRef.current;
    if (!rec || typeof rec.pause !== 'function') return;
    if (pausedRef.current) {
      stopListeningNow();
      rec.resume();
      resumedAtRef.current = Date.now();
      pausedRef.current = false;
    } else {
      rec.pause();
      bankedMsRef.current += Date.now() - resumedAtRef.current;
      pausedRef.current = true;
    }
    setElapsed(recordedMs());
    setRecording((r) => (r ? { ...r, paused: pausedRef.current } : r));
  }

  function lockVoice() {
    lockedRef.current = true;
    setRecording((r) => (r ? { ...r, locked: true } : r));
  }

  function finishVoice(send: boolean) {
    const rec = recorderRef.current;
    recorderRef.current = null;
    setRecording(null);
    stopLevelMeter();
    stopListeningNow();
    const target = dualTargetRef.current;
    dualTargetRef.current = null;
    if (!rec) return;
    const duration = recordedMs();
    const mime = baseMime(rec.mimeType || 'audio/webm');
    rec.onstop = () => {
      streamRef.current?.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
      enhancedRef.current?.close();
      enhancedRef.current = null;
      if (!send) return;
      if (duration < MIN_VOICE_MS) {
        setError(t('groupChat.hold_longer'));
        return;
      }
      const blob = new Blob(chunksRef.current, { type: mime });
      if (target) storeClip(target, blob, mime, duration);
      else void sendVoice(blob, mime, duration);
    };
    if (rec.state !== 'inactive') rec.stop();
    else rec.onstop?.(new Event('stop'));
  }

  // ---------- Listen while paused ----------
  function stopListeningNow() {
    const current = listenRef.current;
    listenRef.current = null;
    if (current) {
      current.audio.pause();
      URL.revokeObjectURL(current.url);
    }
    setListening(false);
  }

  // Plays back what has been recorded so far (the recording stays paused;
  // Resume carries on from where it stopped).
  async function listenSoFar() {
    const rec = recorderRef.current;
    if (!rec) return;
    if (listenRef.current) return stopListeningNow();
    // Make sure the last moments are in the recording before playing it.
    await new Promise<void>((resolve) => {
      const done = () => resolve();
      rec.addEventListener('dataavailable', done, { once: true });
      try {
        rec.requestData();
      } catch {
        resolve();
      }
      window.setTimeout(done, 500);
    });
    const blob = new Blob(chunksRef.current, { type: baseMime(rec.mimeType || 'audio/webm') });
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    audio.onended = () => stopListeningNow();
    listenRef.current = { audio, url };
    setListening(true);
    void audio.play().catch(() => stopListeningNow());
  }

  // ---------- Voice message in two languages (central admin) ----------
  function storeClip(language: ClipLanguage, blob: Blob, mime: string, ms: number) {
    if (ms < MIN_VOICE_MS) {
      setError(t('groupChat.hold_longer'));
      return;
    }
    noteVoiceLength(blob, ms);
    setDual((d) => {
      if (!d) return d;
      const old = d.clips[language];
      if (old) URL.revokeObjectURL(old.url);
      return { ...d, clips: { ...d.clips, [language]: { blob, mime, ms, url: URL.createObjectURL(blob), at: Date.now() } } };
    });
  }

  function removeClip(language: ClipLanguage) {
    setDual((d) => {
      if (!d) return d;
      const old = d.clips[language];
      if (old) URL.revokeObjectURL(old.url);
      const { [language]: _gone, ...rest } = d.clips;
      return { ...d, clips: rest };
    });
  }

  function closeDual() {
    setDual((d) => {
      Object.values(d?.clips ?? {}).forEach((c) => c && URL.revokeObjectURL(c.url));
      return null;
    });
  }

  async function recordClip(language: ClipLanguage) {
    if (recording || busy) return;
    dualTargetRef.current = language;
    const ok = await startVoice();
    if (ok) lockVoice();
    else dualTargetRef.current = null;
  }

  async function sendDual() {
    if (!dual) return;
    const clips = (['en', 'fr'] as const).flatMap((language) => (dual.clips[language] ? [{ language, clip: dual.clips[language]! }] : [])).sort((a, b) => a.clip.at - b.clip.at);
    if (clips.length === 0) return setError(t('bilingual.need_one'));
    // "Send later": only with a time that has not passed.
    const postAt = dual.later ? fromLocalInput(dual.when) : null;
    if (dual.later && (!postAt || new Date(postAt).getTime() < Date.now() + 60_000)) return setError(t('bilingual.need_time'));
    setBusy(true);
    setError(null);
    try {
      const uploaded: UploadedAttachment[] = [];
      for (const { language, clip } of clips) {
        const file = await uploadChatFile(uploadPath, clip.blob, `voice-note-${language}-${Date.now()}.${extensionFor(clip.mime)}`);
        // Two clips travel as an English + French pair; a single one is an ordinary voice note. A kept one always knows its language.
        uploaded.push(clips.length === 2 || postAt ? { ...file, language } : file);
      }
      if (postAt && onSchedule) {
        const ok = await onSchedule({ attachments: uploaded, liveTeaching: dual.live || undefined }, postAt);
        if (ok) {
          setScheduledNote(cameroonLabel(postAt, i18n.language));
          closeDual();
        }
        return;
      }
      const ok = await onSend({ attachments: uploaded, replyToMessageId: replyTo?.id, liveTeaching: dual.live || undefined });
      if (ok) closeDual();
    } catch (err) {
      setError(problemText(err instanceof ChatUploadError ? err.reason : 'failed'));
    } finally {
      setBusy(false);
    }
  }

  async function sendVoice(blob: Blob, mime: string, ms: number) {
    // The WhatsApp way: the voice note shows in the chat at once with a turning ring, uploads in the background and is
    // posted when it is up (a failed one can be tried again without recording it again). Its recorded length goes with it.
    if (typeof File === 'function') {
      const file = new File([blob], `voice-note-${Date.now()}.${extensionFor(mime)}`, { type: mime });
      noteVoiceLength(file, ms);
      onPickMedia([file]);
      return;
    }
    setBusy(true);
    try {
      noteVoiceLength(blob, ms);
      const uploaded = await uploadChatFile(uploadPath, blob, `voice-note-${Date.now()}.${extensionFor(mime)}`);
      await onSend({ attachments: [uploaded], replyToMessageId: replyTo?.id });
    } catch (err) {
      setError(problemText(err instanceof ChatUploadError ? err.reason : 'failed'));
    } finally {
      setBusy(false);
    }
  }

  // Tap to start recording (hands-free right away — no holding required,
  // the way the record bar's own Cancel/Send buttons expect you to stop).
  async function startRecording() {
    if (recording || busy) return;
    const ok = await startVoice();
    if (ok) lockVoice();
  }

  return (
    <div className="border-t border-slate-200 bg-[#f0f2f5] px-2 pb-[calc(env(safe-area-inset-bottom)+0.5rem)] pt-2">
      {error && (
        <p role="alert" className="mb-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      {replyTo && (
        <div className="mb-2 flex items-start gap-2 rounded-lg bg-white p-2">
          <div className="min-w-0 flex-1">
            <p className="mb-0.5 text-xs text-slate-500">{t('groupChat.replying_to', { name: replyTo.isOwn ? t('groupChat.you') : replyTo.senderName })}</p>
            <ReplyQuote
              reply={{
                id: replyTo.id,
                senderName: replyTo.isOwn ? t('groupChat.you') : replyTo.senderName,
                body: replyTo.body,
                deleted: replyTo.deleted,
                attachmentMimeType: replyTo.attachments[0]?.mimeType ?? null,
              }}
            />
          </div>
          <button type="button" onClick={onCancelReply} aria-label={t('groupChat.cancel_reply') ?? ''} className="px-1 text-slate-500">
            ✕
          </button>
        </div>
      )}

      {menuOpen && (
        <div className="mb-2 grid grid-cols-4 gap-2 rounded-xl bg-white p-3 text-center text-xs text-slate-700 shadow">
          <button type="button" onClick={() => galleryRef.current?.click()} className="flex flex-col items-center gap-1">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-violet-500 text-2xl">🖼️</span>
            {t('groupChat.gallery')}
          </button>
          <button type="button" onClick={() => cameraRef.current?.click()} className="flex flex-col items-center gap-1">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-rose-500 text-2xl">📷</span>
            {t('groupChat.camera')}
          </button>
          <button
            type="button"
            onClick={() => {
              setMenuOpen(false);
              setVideoOpen(true);
            }}
            className="flex flex-col items-center gap-1"
          >
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-sky-500 text-2xl">🎥</span>
            {t('groupChat.record_video')}
          </button>
          <button type="button" onClick={() => docRef.current?.click()} className="flex flex-col items-center gap-1">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-indigo-500 text-2xl">📄</span>
            {t('groupChat.document')}
          </button>
          {onNewTeaching && (
            <button type="button" onClick={onNewTeaching} className="flex flex-col items-center gap-1" data-testid="chat-new-teaching">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-600 text-2xl">📖</span>
              {t('teaching.menu')}
            </button>
          )}
        </div>
      )}

      <input ref={galleryRef} type="file" accept="image/*,video/*" multiple className="hidden" data-testid="chat-gallery-input" onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
      <input ref={docRef} type="file" accept="application/pdf" className="hidden" data-testid="chat-document-input" onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />

      {recording ? (
        <div className="rounded-2xl bg-white px-4 pb-3 pt-3 shadow-sm">
          <div className="flex items-center gap-3">
            <span className="w-14 shrink-0 font-mono text-xl text-slate-800" aria-live="polite">
              {formatDuration(elapsed)}
            </span>
            <div className="flex h-8 min-w-0 flex-1 items-center justify-end gap-[3px] overflow-hidden" aria-hidden>
              {Array.from({ length: LIVE_BARS }, (_, i) => {
                const level = levels[levels.length - LIVE_BARS + i];
                return (
                  <span
                    key={i}
                    className={`w-[3px] shrink-0 rounded-full ${level === undefined ? 'bg-slate-200' : recording.paused ? 'bg-slate-400' : 'bg-slate-600'}`}
                    style={{ height: `${Math.round((level ?? 0.12) * 100)}%` }}
                  />
                );
              })}
            </div>
          </div>
          {dualTargetRef.current && (
            <p className="mt-1 text-sm font-semibold text-slate-800">
              {dualTargetRef.current === 'en' ? '🇬🇧' : '🇫🇷'} {t('bilingual.recording_for', { language: t(dualTargetRef.current === 'en' ? 'bilingual.english' : 'bilingual.french') })}
              {dual?.live ? ' · 🔴' : ''}
            </p>
          )}
          <p className="mt-1 text-xs text-slate-500">
            {recording.paused ? t('groupChat.recording_paused') : (
              <>
                <span className="mr-1 inline-block h-2 w-2 animate-pulse rounded-full bg-red-500 align-middle" aria-hidden />
                {t('groupChat.recording')}
              </>
            )}
          </p>
          <div className="mt-2 flex items-center gap-3">
            <button
              type="button"
              onClick={() => finishVoice(false)}
              aria-label={t('groupChat.cancel') ?? ''}
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-red-50 text-red-600"
            >
              <ChatIcon name="trash" />
            </button>
            {typeof recorderRef.current?.pause === 'function' ? (
              <button
                type="button"
                onClick={togglePause}
                className="flex h-12 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-slate-100 font-medium text-slate-800"
              >
                {recording.paused ? (
                  <>
                    <ChatIcon name="mic" className="h-6 w-6 text-red-600" />
                    {t('groupChat.recording_resume')}
                  </>
                ) : (
                  <>
                    <ChatIcon name="pause" />
                    {t('groupChat.recording_pause')}
                  </>
                )}
              </button>
            ) : (
              <span className="flex-1" />
            )}
            {recording.paused && (
              <button
                type="button"
                onClick={() => void listenSoFar()}
                aria-pressed={listening}
                className="flex h-12 shrink-0 items-center justify-center gap-1 rounded-full bg-sky-50 px-4 font-medium text-sky-800"
              >
                {listening ? '⏹' : '▶'} {t(listening ? 'groupChat.recording_stop_listen' : 'groupChat.recording_listen')}
              </button>
            )}
            <button
              type="button"
              onClick={() => finishVoice(true)}
              aria-label={t('groupChat.send_voice') ?? ''}
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white"
            >
              <ChatIcon name="send" />
            </button>
          </div>
        </div>
      ) : dual ? (
        <div className="space-y-3 rounded-2xl bg-white px-4 pb-3 pt-3 shadow-sm" data-testid="dual-panel">
          <div>
            <p className="font-semibold text-slate-900">🌐 {t('bilingual.title')}</p>
            <p className="text-xs text-slate-500">{t('bilingual.help')}</p>
          </div>
          {(['en', 'fr'] as const).map((language) => {
            const clip = dual.clips[language];
            return (
              <div key={language} className="rounded-xl bg-slate-50 p-2" data-testid={`dual-row-${language}`}>
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 font-medium text-slate-800">
                    {language === 'en' ? '🇬🇧' : '🇫🇷'} {t(language === 'en' ? 'bilingual.english' : 'bilingual.french')}
                    {clip && <span className="ml-2 font-mono text-xs text-slate-500">{formatDuration(clip.ms)}</span>}
                  </span>
                  {clip && (
                    <button type="button" onClick={() => removeClip(language)} className="text-xs text-slate-500 underline">
                      {t('bilingual.remove')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void recordClip(language)}
                    disabled={busy}
                    className="flex h-10 items-center gap-1 rounded-full bg-emerald-600 px-4 text-sm font-medium text-white disabled:bg-emerald-300"
                  >
                    <ChatIcon name="mic" className="h-5 w-5" />
                    {clip ? t('bilingual.redo') : t('bilingual.record')}
                  </button>
                </div>
                {clip && <audio controls preload="metadata" src={clip.url} className="mt-2 h-9 w-full" aria-label={t(language === 'en' ? 'bilingual.english' : 'bilingual.french') ?? ''} />}
              </div>
            );
          })}
          <label className="flex items-center gap-2 text-sm font-medium text-slate-800">
            <input type="checkbox" checked={dual.live} onChange={(e) => setDual((d) => (d ? { ...d, live: e.target.checked } : d))} className="h-5 w-5 rounded border-slate-300 accent-red-600" />
            🔴 {t('bilingual.live')}
          </label>
          {onSchedule && (
            <div className="space-y-2 rounded-xl bg-slate-50 p-2" data-testid="dual-when">
              <div className="inline-flex overflow-hidden rounded-lg border border-slate-300" role="group" aria-label={t('bilingual.when') ?? ''}>
                {([false, true] as const).map((later) => (
                  <button key={String(later)} type="button" aria-pressed={dual.later === later} onClick={() => setDual((d) => (d ? { ...d, later } : d))} className={`px-4 py-1.5 text-sm font-semibold ${dual.later === later ? 'bg-brand-700 text-white' : 'bg-white text-slate-700'}`} data-testid={later ? 'dual-later' : 'dual-now'}>
                    {later ? t('bilingual.send_later') : t('bilingual.send_now')}
                  </button>
                ))}
              </div>
              {dual.later && (
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700" htmlFor="dual-when-input">{t('bilingual.when_label')}</label>
                  <input id="dual-when-input" type="datetime-local" className="input w-full" value={dual.when} min={toLocalInput(new Date())} onChange={(e) => setDual((d) => (d ? { ...d, when: e.target.value } : d))} data-testid="dual-when-input" />
                  {fromLocalInput(dual.when) && <p className="text-xs text-slate-600" data-testid="dual-when-cameroon">{t('bilingual.cameroon_time', { when: cameroonLabel(fromLocalInput(dual.when)!, i18n.language) })}</p>}
                  <p className="text-xs text-slate-500">{t('bilingual.later_help')}</p>
                </div>
              )}
            </div>
          )}
          <div className="flex items-center gap-3">
            <button type="button" onClick={closeDual} disabled={busy} className="btn-secondary flex-1 py-2">
              {t('bilingual.cancel')}
            </button>
            <button type="button" onClick={() => void sendDual()} disabled={busy || Object.keys(dual.clips).length === 0 || (dual.later && !dual.when)} className="btn-primary flex-1 py-2 disabled:opacity-50" data-testid="dual-send">
              {dual.later ? t('bilingual.schedule') : t('bilingual.send')}
            </button>
          </div>
        </div>
      ) : (
        <>
        {scheduledNote && (
          <p className="mb-2 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800" data-testid="scheduled-note">
            ✓ {t('bilingual.scheduled_for', { when: scheduledNote })}{' '}
            <a className="font-semibold underline" href="/member/me?tab=scheduled">{t('bilingual.see_scheduled')}</a>
            <button type="button" className="ml-2 text-emerald-700" aria-label={t('common.close') ?? ''} onClick={() => setScheduledNote(null)}>×</button>
          </p>
        )}
        {hasSelection && (
          <div
            className="mb-2 flex"
            onPointerDownCapture={() => (barPressedAt.current = Date.now())}
            onTouchStartCapture={() => (barPressedAt.current = Date.now())}
            onMouseDownCapture={() => (barPressedAt.current = Date.now())}
          >
            <SelectionFormatBar
              textareaRef={textRef}
              value={text}
              onChange={(next) => {
                setText(next);
                signalTyping(next);
              }}
            />
          </div>
        )}
        {/* What the message will show under its link, as WhatsApp does while typing; the x sends it without the card. */}
        {firstUrl(text) !== noCardFor && <LinkPreviewCard text={text} debounceMs={600} onDismiss={(u) => setNoCardFor(u)} />}
        {/* On a narrow phone the box keeps room for "Message": tighter icons, and a little smaller round buttons when
            the two-language voice button (🌐) sits beside the microphone. */}
        <div className={`flex items-end ${bilingual ? 'gap-1.5' : 'gap-2'}`}>
          {voiceOnly ? (
          <div className="flex min-h-[48px] min-w-0 flex-1 items-center rounded-3xl bg-white px-4 text-sm text-slate-500" data-testid="voice-only-note">
            🎙️ {t('groupChat.voice_only_note')}
          </div>
          ) : (
          <div className="flex min-h-[48px] min-w-0 flex-1 items-end rounded-3xl bg-white px-1">
            <button
              type="button"
              onClick={toggleEmoji}
              aria-label={t(emojiOpen ? 'groupChat.emoji_close' : 'groupChat.emoji_open') ?? ''}
              aria-expanded={emojiOpen}
              className="shrink-0 p-2 text-slate-500"
            >
              <ChatIcon name={emojiOpen ? 'keyboard' : 'smiley'} />
            </button>
            <LiveFormatTextarea
              ref={textRef}
              wrapperClassName="min-w-0 flex-1"
              rows={1}
              value={text}
              aria-label={t('groupChat.type_message') ?? ''}
              placeholder={t('groupChat.type_message') ?? ''}
              onChange={(e) => {
                setText(e.target.value);
                resizeText(e.target);
                signalTyping(e.target.value);
                rememberCursor(e.target);
              }}
              onSelect={(e) => {
                rememberCursor(e.currentTarget);
                setHasSelection(e.currentTarget.selectionEnd !== e.currentTarget.selectionStart);
              }}
              onKeyUp={(e) => setHasSelection(e.currentTarget.selectionEnd !== e.currentTarget.selectionStart)}
              onTouchEnd={(e) => {
                // A long-press selects words; the phone settles the selection a moment later.
                const el = e.currentTarget;
                window.setTimeout(() => setHasSelection(el.selectionEnd !== el.selectionStart), 120);
              }}
              onBlur={() => {
                // Tapping the bar itself blurs the box on some phones: keep the bar then.
                window.setTimeout(() => {
                  if (Date.now() - barPressedAt.current > 700) setHasSelection(false);
                }, 250);
              }}
              onFocus={() => setEmojiOpen(false)}
              onKeyDown={onKeyDown}
              onPaste={(e) => {
                // A teaching copied from Word, Google Docs or a web page keeps its headings, bold, lists and tables.
                const el = e.currentTarget;
                const start = el.selectionStart ?? text.length;
                const r = pasteIntoText({ html: e.clipboardData.getData('text/html'), plain: e.clipboardData.getData('text/plain') }, text, start, el.selectionEnd ?? start, MAX_MESSAGE_CHARS);
                if (!r) return;
                e.preventDefault();
                setText(r.next);
                signalTyping(r.next);
                window.requestAnimationFrame(() => {
                  resizeText(el);
                  el.focus();
                  el.setSelectionRange(r.cursor, r.cursor);
                  rememberCursor(el);
                });
              }}
              className={`block w-full max-h-[120px] resize-none border-0 bg-transparent px-1 py-3 text-[16px] leading-6 outline-none focus:ring-0 ${text ? '' : 'overflow-hidden whitespace-nowrap'}`}
            />
            <button
              type="button"
              onClick={() => {
                setEmojiOpen(false);
                setMenuOpen((v) => !v);
              }}
              aria-label={t('groupChat.attach') ?? ''}
              aria-expanded={menuOpen}
              className="shrink-0 -rotate-45 p-2 text-slate-500"
            >
              <ChatIcon name="paperclip" />
            </button>
            {!text.trim() && (
              <button
                type="button"
                onClick={() => cameraRef.current?.click()}
                aria-label={t('groupChat.take_photo') ?? ''}
                className="shrink-0 p-2 text-slate-500"
              >
                <ChatIcon name="camera" />
              </button>
            )}
            <VoiceInputButton onResult={onVoiceInputResult} className="shrink-0 p-2 text-lg" />
          </div>
          )}

          {hasContent ? (
            <button
              type="button"
              onClick={() => void send()}
              disabled={busy || isTooLong(text, MAX_MESSAGE_CHARS)}
              aria-label={t('groupChat.send') ?? ''}
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white disabled:bg-emerald-300"
            >
              <ChatIcon name="send" />
            </button>
          ) : (
            <>
            {bilingual && (
              <button
                type="button"
                onClick={() => setDual({ clips: {}, live: false, later: false, when: '' })}
                disabled={busy}
                aria-label={t('bilingual.open') ?? ''}
                title={t('bilingual.open') ?? ''}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white text-xl shadow-sm"
              >
                🌐
              </button>
            )}
            <button
              type="button"
              onClick={() => void startRecording()}
              disabled={busy}
              aria-label={t('groupChat.record_voice') ?? ''}
              title={t('groupChat.record_voice') ?? ''}
              className={`flex ${bilingual ? 'h-11 w-11' : 'h-12 w-12'} shrink-0 select-none items-center justify-center rounded-full bg-emerald-600 text-white disabled:bg-emerald-300`}
            >
              <ChatIcon name="mic" />
            </button>
            </>
          )}
        </div>
        <LengthNote value={text} max={MAX_MESSAGE_CHARS} className="px-3 pt-1" />
        </>
      )}

      {emojiOpen && !recording && (
        <Suspense fallback={<div className="mt-2 h-[300px] rounded-t-2xl bg-white" />}>
          <EmojiPanel onPick={insertEmoji} onBackspace={deleteBeforeCaret} />
        </Suspense>
      )}

      {videoOpen && <VideoRecorder onDone={onVideoRecorded} onClose={() => setVideoOpen(false)} />}

      {preview && preview.length > 0 && (
        <MediaPreview
          files={preview}
          initialCaption={text}
          maxCaption={MAX_MESSAGE_CHARS}
          canAddMore={preview.length < MAX_ATTACHMENTS_PER_MESSAGE}
          onAddMore={() => galleryRef.current?.click()}
          onRemove={(i) => setPreview((prev) => (prev && prev.length > 1 ? prev.filter((_, j) => j !== i) : null))}
          onClose={() => setPreview(null)}
          onSend={sendPreview}
        />
      )}
    </div>
  );
}
