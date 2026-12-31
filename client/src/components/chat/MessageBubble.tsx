import { LinkPreviewCard, firstUrl } from '../LinkPreviewCard';
import { SharedPostChatCard, sharedPostLink } from './SharedPostChatCard';
import { CoordinatorBadge } from '../CoordinatorBadge';
import { LeaderBadge } from '../assembly/GroupPeople';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Avatar } from '../Avatar';
import { TranslationNote } from '../TranslationNote';
import { ComfortButton, ComfortReader } from '../ComfortReader';
import { formatBytes } from '../../lib/attachmentLimits';
import { getAttachmentUrl, useAttachmentUrl, useInView } from '../../lib/chatMedia';
import { isPdf } from '../../lib/pdfPreview';
import { DocumentCard } from './DocumentCard';
import { PdfViewer } from './PdfViewer';
import { useMemberAuth } from '../../lib/MemberAuthContext';
import { docKey, getFile } from '../../lib/offlineStore';
import { useDataSaver } from '../../lib/dataSaver';
import { VoiceNotePlayer } from './VoiceNotePlayer';
import { ShowText } from './ShowText';
import { TeachingCard } from '../teaching/TeachingCard';
import { mediaKind, type ChatAttachment, type ChatMessage, type ChatReplyPreview } from './types';
import { RichText, plainPreview } from '../../lib/richText';
import { markOriginalShown } from '../../lib/shownBody';

const NAME_COLORS = ['text-rose-700', 'text-emerald-700', 'text-violet-700', 'text-amber-700', 'text-sky-700', 'text-fuchsia-700', 'text-teal-700', 'text-orange-700'];

// Same thresholds as UpdatesFeed.tsx's own long-post truncation — a message
// this long would otherwise fill the whole chat screen on its own.
const LONG_MESSAGE_CHARS = 300;
// Text longer than this gets a "Read in comfort" button.
const COMFORT_MIN_CHARS = 400;
// A pasted teaching (a heading line or a table) is shown with the roomy layout; ordinary messages stay compact.
const STRUCTURED = /^(#{1,3}\s+\S|\|.*\|\s*$)/m;
const LONG_MESSAGE_LINES = 5;
// A voice note's written text (and its translation) folds sooner: a teaching's text is long, and the voice note is the main thing.
const LONG_TRANSCRIPT_CHARS = 220;
const LONG_TRANSCRIPT_LINES = 4;
// In a one-to-one chat a long message is usually one that was written to you to be read (the founder's welcome, an
// instruction): it is shown in full, and only an extremely long one is cut with "Read more".
const LONG_PRIVATE_CHARS = 3000;
const LONG_PRIVATE_LINES = 60;

export function nameColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) | 0;
  return NAME_COLORS[Math.abs(h) % NAME_COLORS.length];
}

function timeOf(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** "📷 Photo", "🎤 Voice message", … for a reply preview with no text. */
export function useMediaLabel() {
  const { t } = useTranslation();
  return (mime: string | null | undefined) => {
    const kind = mediaKind(mime);
    if (kind === 'photo') return `📷 ${t('groupChat.photo')}`;
    if (kind === 'video') return `🎥 ${t('groupChat.video')}`;
    if (kind === 'voice') return `🎤 ${t('groupChat.voice')}`;
    if (kind === 'document') return `📄 ${t('groupChat.document_label')}`;
    return '';
  };
}

export function ReplyQuote({ reply, onClick, own }: { reply: ChatReplyPreview; onClick?: () => void; own?: boolean }) {
  const { t } = useTranslation();
  const label = useMediaLabel();
  const text = reply.deleted ? t('groupChat.removed') : plainPreview(reply.body) || label(reply.attachmentMimeType);
  return (
    <button
      type="button"
      onClick={onClick}
      className={`mb-1 block w-full rounded-md border-l-4 border-emerald-600 px-2 py-1 text-left text-xs ${own ? 'bg-emerald-900/10' : 'bg-slate-900/5'}`}
    >
      <span className={`block font-semibold ${nameColor(reply.senderName)}`}>{reply.senderName}</span>
      <span className="line-clamp-2 text-slate-600">{text}</span>
    </button>
  );
}

function PhotoAttachment({ mediaBase, messageId, a, onOpen }: { mediaBase: string; messageId: string; a: ChatAttachment; onOpen: (url: string) => void }) {
  const { t } = useTranslation();
  const saver = useDataSaver();
  const [wanted, setWanted] = useState(false);
  const [ref, inView] = useInView<HTMLDivElement>();
  // With "Save data" on, the real photo only downloads after a tap.
  const { url, failed } = useAttachmentUrl(mediaBase, messageId, a.id, inView && (!saver || wanted), { mime: a.mimeType, byteSize: a.byteSize });
  const [loaded, setLoaded] = useState(false);
  return (
    <div ref={ref} className="relative min-h-[8rem] min-w-[12rem] overflow-hidden rounded-md bg-slate-200">
      {a.thumb && !loaded && (
        <img src={a.thumb} alt="" aria-hidden className="absolute inset-0 h-full w-full scale-110 object-cover blur-md" />
      )}
      {url && (
        <button type="button" className="relative block w-full" onClick={() => onOpen(url)} aria-label={t('groupChat.open_photo') ?? ''}>
          <img
            src={url}
            alt={t('groupChat.photo') ?? ''}
            onLoad={() => setLoaded(true)}
            className={`max-h-80 w-full object-cover transition-opacity ${loaded ? 'opacity-100' : 'opacity-0'}`}
          />
        </button>
      )}
      {!url && (
        <div className="relative flex h-48 w-full items-center justify-center">
          {failed ? (
            <span className="text-2xl">⚠️</span>
          ) : saver && !wanted ? (
            <button
              type="button"
              onClick={() => setWanted(true)}
              className="rounded-full bg-black/55 px-3 py-2 text-sm font-semibold text-white"
              aria-label={t('network.download_photo', { size: formatBytes(a.byteSize) }) ?? ''}
            >
              ⬇ {formatBytes(a.byteSize)}
            </button>
          ) : (
            !a.thumb && <span className="text-2xl text-slate-400">📷</span>
          )}
        </div>
      )}
    </div>
  );
}

function PlayableAttachment({
  mediaBase,
  messageId,
  a,
  senderName,
  senderPhotoUrl,
  isOwn,
  tapToHear = false,
}: {
  mediaBase: string;
  messageId: string;
  a: ChatAttachment;
  senderName: string;
  senderPhotoUrl?: string | null;
  isOwn: boolean;
  /** The recording in the other language of a two-language message: it comes down only when the person taps it (to save their data). */
  tapToHear?: boolean;
}) {
  const { t } = useTranslation();
  const saver = useDataSaver() || tapToHear;
  const [wanted, setWanted] = useState(false);
  const kind = mediaKind(a.mimeType);
  // Voice notes get their link ready well before they scroll into view (a screen and a half ahead), so they are there when reached.
  const [ref, inView] = useInView<HTMLDivElement>(kind === 'voice' ? '1200px' : '300px');
  // A voice note kept on this phone plays from that copy at once; one that is not is played straight from its link (no waiting for the
  // whole file) while a copy is kept in the background for next time. A note this phone just sent plays from its own copy.
  const { url, failed, retry } = useAttachmentUrl(
    mediaBase,
    messageId,
    a.id,
    inView && (!saver || wanted),
    kind === 'voice' ? { mime: a.mimeType, byteSize: a.byteSize } : undefined,
    kind === 'voice' ? { own: isOwn, instant: true } : undefined,
  );
  const waitForTap = saver && !wanted && !url;
  return (
    <div ref={ref}>
      {kind === 'voice' ? (
        <VoiceNotePlayer
          url={url}
          byteSize={a.byteSize}
          durationMs={a.durationMs}
          seedId={a.id}
          avatarName={senderName}
          avatarPhotoUrl={senderPhotoUrl}
          own={isOwn}
          waitForTap={waitForTap}
          failed={failed}
          onRequestDownload={() => setWanted(true)}
          onRetry={retry}
        />
      ) : url ? (
        // preload="none": nothing downloads until the person presses play.
        <video controls playsInline preload="none" src={url} className="max-h-80 w-full min-w-[12rem] rounded-md bg-black" aria-label={t('groupChat.video') ?? ''} />
      ) : waitForTap ? (
        <button
          type="button"
          onClick={() => setWanted(true)}
          className="flex h-40 w-56 flex-col items-center justify-center gap-1 rounded-md bg-slate-800 text-sm font-semibold text-white"
          aria-label={t('network.download_video', { size: formatBytes(a.byteSize) }) ?? ''}
        >
          <span className="text-3xl">▶</span>⬇ {formatBytes(a.byteSize)}
        </button>
      ) : (
        <div className="flex h-40 w-56 items-center justify-center rounded-md bg-slate-800 text-2xl text-white/70">{failed ? '⚠️' : '🎥'}</div>
      )}
    </div>
  );
}

function DocumentAttachment({ mediaBase, messageId, a }: { mediaBase: string; messageId: string; a: ChatAttachment }) {
  const { member } = useMemberAuth();
  const ownerId = member?.personId;
  const [view, setView] = useState<{ url?: string; data?: Blob } | null>(null);
  async function open() {
    const pdf = isPdf(a.mimeType);
    // Kept on this phone from an earlier view: opens at once, even offline.
    const saved = pdf && ownerId ? await getFile(docKey(ownerId, a.id)) : null;
    if (saved) return setView({ data: saved.blob });
    try {
      const url = await getAttachmentUrl(mediaBase, messageId, a.id);
      // PDFs open inside the app (see PdfViewer); anything else the usual way.
      if (pdf) setView({ url });
      else window.open(url, '_blank', 'noopener');
    } catch {
      /* the bubble stays as it is */
    }
  }
  return (
    <>
      <button type="button" onClick={open} className="block w-full text-left">
        <DocumentCard name={a.originalFilename} byteSize={a.byteSize} pageCount={a.pageCount} thumb={a.thumb} />
      </button>
      {view && (
        <PdfViewer
          url={view.url}
          data={view.data}
          name={a.originalFilename}
          keep={ownerId ? { key: docKey(ownerId, a.id), ownerId, meta: { mediaBase, messageId, attachmentId: a.id, byteSize: a.byteSize } } : undefined}
          onClose={() => setView(null)}
        />
      )}
    </>
  );
}

/** WhatsApp ticks: ✓ sent, ✓✓ grey received, ✓✓ blue seen. */
export function Ticks({ status }: { status: 'sent' | 'delivered' | 'read' }) {
  const { t } = useTranslation();
  return (
    <span
      role="img"
      aria-label={t(`groupChat.tick_${status}`) ?? ''}
      title={t(`groupChat.tick_${status}`) ?? ''}
      className={`ml-0.5 font-bold tracking-[-0.25em] ${status === 'read' ? 'text-sky-500' : 'text-slate-400'}`}
    >
      {status === 'sent' ? '✓' : '✓✓'}
    </span>
  );
}

interface BubbleProps {
  m: ChatMessage;
  mediaBase: string;
  showSender: boolean;
  highlighted: boolean;
  onReply: (m: ChatMessage) => void;
  onMenu: (m: ChatMessage) => void;
  /** Delete a message of mine that has not been sent yet (still sending, or waiting for the network). */
  onCancelPending?: (m: ChatMessage) => void;
  onReact: (m: ChatMessage, emoji: string) => void;
  onJumpTo: (messageId: string) => void;
  onOpenPhoto: (url: string) => void;
  /** Tapping the reactions under a message: who reacted (see ReactionsSheet). */
  onShowReactions?: (m: ChatMessage) => void;
  /** One-to-one chats (like WhatsApp) show no sender photos or names. */
  privateChat?: boolean;
  /** Selecting several messages (to copy or forward): tapping a message ticks it. */
  selecting?: boolean;
  selected?: boolean;
  onToggleSelect?: (m: ChatMessage) => void;
  /** One-to-one chats: translate this message when tapped (made once, then shown to both people). Throws on failure. */
  onTranslate?: (m: ChatMessage) => Promise<void>;
}

/** The top of a part of a teaching in parts: the first part carries the title on a blue header; later parts a gold "continuation" strip. */
function SeriesHeader({ series, name }: { series: NonNullable<ChatMessage['series']>; name: string }) {
  const { t } = useTranslation();
  if (series.part <= 1) {
    return (
      <div className="-mx-2 -mt-1.5 mb-1.5 bg-gradient-to-br from-brand-950 to-brand-600 px-3 py-2 text-white" data-testid="series-header">
        <span className="block text-[10px] font-black uppercase tracking-[0.16em] text-gold-400">{t('teachingSeries.kicker_first')}</span>
        {series.title && <b className="block font-serif text-[16px] leading-tight">{series.title}</b>}
        {series.running && (
          <span className="mt-1 flex items-center gap-1.5 text-[12px] font-bold text-rose-200" data-testid="series-running">
            <span className="h-2 w-2 rounded-full bg-rose-500 ring-4 ring-rose-500/25" aria-hidden="true" />
            {t('teachingSeries.is_teaching', { name })}
          </span>
        )}
      </div>
    );
  }
  return (
    <div className="-mx-2 -mt-1.5 mb-1.5 border-l-4 border-gold-400 bg-amber-50 px-3 py-1" data-testid="series-header">
      <span className="block text-[10.5px] font-black uppercase tracking-[0.12em] text-amber-800">{t('teachingSeries.kicker_next', { n: series.part })}</span>
      {series.title && <span className="block truncate text-[12.5px] font-semibold text-slate-700">{series.title}</span>}
      {series.running && (
        <span className="mt-0.5 flex items-center gap-1.5 text-[11.5px] font-bold text-rose-700">
          <span className="h-2 w-2 rounded-full bg-rose-500 ring-4 ring-rose-500/25" aria-hidden="true" />
          {t('teachingSeries.is_teaching', { name })}
        </span>
      )}
    </div>
  );
}

// The central admin's voice message in two languages: both clips in one
// bubble, the reader's own language first and larger, the other labelled and
// smaller. Playing one stops the other.
function PlayTogether({ children }: { children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onPlay = (e: Event) => {
      el.querySelectorAll('audio').forEach((other) => {
        if (other !== e.target) other.pause();
      });
    };
    // Media events don't bubble, so listen on the way down.
    el.addEventListener('play', onPlay, true);
    return () => el.removeEventListener('play', onPlay, true);
  }, []);
  return <div ref={box}>{children}</div>;
}

const SWIPE_TRIGGER = 60;
const LONG_PRESS_MS = 450;

// One chat bubble. Swipe it right to reply, press and hold (or right-click)
// for reactions and options — the same gestures as WhatsApp.
export function MessageBubble({ m, mediaBase, showSender: showSenderProp, highlighted, onReply, onMenu, onCancelPending, onReact, onJumpTo, onOpenPhoto, onShowReactions, privateChat = false, selecting = false, selected = false, onToggleSelect, onTranslate }: BubbleProps) {
  const showSender = showSenderProp && !privateChat;
  // An assembly leader's message (not your own; the central admin keeps their own look).
  // A part of a teaching in parts: a header (the title for the first part, a gold "continuation" strip for the next ones).
  const seriesPart = m.series && !m.deleted ? m.series : null;
  const leaderMsg = Boolean(m.senderLeader && !m.senderBadge && !m.isOwn && !m.deleted && !privateChat);
  const { t, i18n } = useTranslation();
  const [dx, setDx] = useState(0);
  // WhatsApp-style long-message truncation — same threshold/pattern as
  // UpdatesFeed's own "Read more" (length OR line count, whichever comes
  // first), so a long message never pushes the whole chat screen out of
  // view. Collapsed by default; one toggle per bubble.
  const [expanded, setExpanded] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [translateError, setTranslateError] = useState<string | null>(null);
  const [comfort, setComfort] = useState<string | null>(null);
  // Auto-translation — shows the translated text by default, with a
  // "Translated from X / Show original" toggle (Facebook-style); the
  // original is never hidden, just one tap away. Long-message truncation
  // applies to whichever text is actually showing, not always m.body.
  const [showOriginal, setShowOriginal] = useState(false);
  const [showOriginalTranscript, setShowOriginalTranscript] = useState(false);
  // A voice note's written text (and its translation) shows only its first lines, with "Read more", so a long teaching does not
  // fill the whole chat.
  const [transcriptExpanded, setTranscriptExpanded] = useState(false);
  const transcriptText = m.transcript ? (showOriginalTranscript && m.transcript.original ? m.transcript.original : m.transcript.text) : '';
  const isLongTranscript = !privateChat && (transcriptText.length > LONG_TRANSCRIPT_CHARS || transcriptText.split('\n').length > LONG_TRANSCRIPT_LINES);
  const displayBody = m.translation && !showOriginal ? m.translation.translatedBody : m.body;
  const longChars = privateChat ? LONG_PRIVATE_CHARS : LONG_MESSAGE_CHARS;
  const longLines = privateChat ? LONG_PRIVATE_LINES : LONG_MESSAGE_LINES;
  const isLongBody = Boolean(displayBody) && (displayBody!.length > longChars || displayBody!.split('\n').length > longLines);
  const touch = useRef<{ x: number; y: number; swiping: boolean; timer: number | null; longPressed: boolean } | null>(null);
  // After a long press opens the menu, the finger lifting would "tap" whatever is under it (a teaching card, a link): ignore that tap.
  const ignoreTapsUntil = useRef(0);

  const canInteract = !m.deleted && !m.pending;

  const picking = selecting && canInteract;

  function onTouchStart(e: React.TouchEvent) {
    if (!canInteract || selecting) return;
    const p = e.touches[0];
    const state = { x: p.clientX, y: p.clientY, swiping: false, timer: null as number | null, longPressed: false };
    state.timer = window.setTimeout(() => {
      state.longPressed = true;
      ignoreTapsUntil.current = Date.now() + 1200;
      if (navigator.vibrate) navigator.vibrate(15);
      onMenu(m);
    }, LONG_PRESS_MS);
    touch.current = state;
  }

  function onTouchMove(e: React.TouchEvent) {
    const s = touch.current;
    if (!s) return;
    const p = e.touches[0];
    const mx = p.clientX - s.x;
    const my = p.clientY - s.y;
    if (Math.abs(mx) > 8 || Math.abs(my) > 8) {
      if (s.timer) window.clearTimeout(s.timer);
      s.timer = null;
    }
    if (!s.swiping && mx > 12 && Math.abs(mx) > Math.abs(my) * 1.5) s.swiping = true;
    if (s.swiping) setDx(Math.max(0, Math.min(mx, 90)));
  }

  function onTouchEnd() {
    const s = touch.current;
    if (s?.timer) window.clearTimeout(s.timer);
    if (s?.swiping && dx >= SWIPE_TRIGGER) {
      if (navigator.vibrate) navigator.vibrate(10);
      onReply(m);
    }
    touch.current = null;
    setDx(0);
  }

  // A teaching is shown as a card; its file is played on the teaching's own page.
  const shown = m.teaching ? [] : m.attachments;
  const photos = shown.filter((a) => mediaKind(a.mimeType) === 'photo');
  const myLanguage = i18n.language?.startsWith('fr') ? 'fr' : 'en';
  const playables = shown.filter((a) => ['video', 'voice'].includes(mediaKind(a.mimeType) ?? ''));
  const documents = shown.filter((a) => mediaKind(a.mimeType) === 'document');
  const reactions = m.reactions ?? [];

  return (
    <div
      id={`msg-${m.id}`}
      className={`group relative flex items-end gap-1.5 ${m.isOwn ? 'justify-end' : 'justify-start'} ${selecting ? '-mx-2 pl-10 pr-2' : ''} ${selected ? 'bg-emerald-400/30' : ''}`}
      role={picking ? 'checkbox' : undefined}
      aria-checked={picking ? selected : undefined}
      aria-label={picking ? (t('chatActions.select_message', { name: m.senderName }) ?? '') : undefined}
      // While selecting, a tap anywhere on the message ticks / unticks it (and nothing inside it opens).
      onClickCapture={(e) => {
        if (picking) {
          e.preventDefault();
          e.stopPropagation();
          onToggleSelect?.(m);
        } else if (Date.now() < ignoreTapsUntil.current) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      {picking && (
        <span
          aria-hidden
          className={`absolute left-3 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full border-2 text-sm font-bold ${
            selected ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-slate-400 bg-white/80 text-transparent'
          }`}
        >
          ✓
        </span>
      )}
      {!m.isOwn && !privateChat && (
        <span className="w-8 shrink-0">
          {showSender &&
            (m.senderPersonId ? (
              <Link to={`/member/people/${m.senderPersonId}`} aria-label={m.senderName}>
                <Avatar name={m.senderName} photoUrl={m.senderPhotoUrl} size={32} />
              </Link>
            ) : (
              <Avatar name={m.senderName} photoUrl={m.senderPhotoUrl} size={32} />
            ))}
        </span>
      )}

      <span
        aria-hidden
        className="pointer-events-none absolute left-1 top-1/2 -translate-y-1/2 text-lg text-slate-500 transition-opacity"
        style={{ opacity: Math.min(1, dx / SWIPE_TRIGGER) }}
      >
        ↩️
      </span>

      <div
        className="max-w-[80%] transition-transform duration-75"
        style={{ transform: dx ? `translateX(${dx}px)` : undefined }}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
        onContextMenu={(e) => {
          if (!canInteract || selecting) return;
          e.preventDefault();
          onMenu(m);
        }}
      >
        <div
          className={`relative rounded-lg px-2 pb-1 pt-1.5 text-[15px] shadow-sm ${privateChat ? '' : 'font-medium'} ${
            seriesPart
              ? 'overflow-hidden rounded-xl border border-amber-200 bg-white'
              : m.senderBadge && !m.deleted
              ? `${m.isOwn ? 'rounded-br-sm' : 'rounded-bl-sm'} border border-sky-200 bg-sky-50 font-medium`
              : m.isOwn
                ? 'rounded-br-sm bg-[#d9fdd3]'
                : leaderMsg
                  ? 'rounded-bl-sm border-[1.5px] border-amber-300 bg-[#fffdf5]'
                  : 'rounded-bl-sm bg-white'
          } ${highlighted ? 'ring-2 ring-amber-400' : ''} ${m.pending ? 'opacity-70' : ''}`}
          data-central={m.senderBadge && !m.deleted ? 'true' : undefined}
          data-leader={leaderMsg ? 'true' : undefined}
          data-series={seriesPart ? seriesPart.id : undefined}
        >
          {seriesPart && <SeriesHeader series={seriesPart} name={m.senderName} />}
          {m.senderBadge && !m.deleted && (
            <p className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-sky-800">
              📣 {t('pins.central_label')}
              {m.pinned && <span className="ml-2" title={t('pins.pinned') ?? ''}>📌</span>}
            </p>
          )}
          {m.pinned && !m.deleted && !m.senderBadge && (
            <p className="mb-0.5 text-[11px] font-semibold text-slate-500">📌 {t('pins.pinned')}</p>
          )}
          {showSender && !m.isOwn && (
            <p className={`mb-0.5 text-xs font-semibold ${nameColor(m.senderName)}`}>
              {m.senderPersonId ? (
                <Link to={`/member/people/${m.senderPersonId}`} className="hover:underline">
                  {m.senderName}
                </Link>
              ) : (
                m.senderName
              )}
              <CoordinatorBadge badge={m.senderBadge} />
              {leaderMsg && <LeaderBadge className="ml-1" />}
            </p>
          )}

          {m.deleted ? (
            <p className="italic text-slate-500">
              🚫 {m.deletedBySender ? (m.isOwn ? t('chatActions.you_deleted') : t('chatActions.deleted')) : t('groupChat.removed')}
            </p>
          ) : (
            <>
              {m.forwarded && <p className="mb-0.5 text-xs italic text-slate-500">↪ {t('chatActions.forwarded')}</p>}
              {m.teaching && <TeachingCard teaching={m.teaching} />}
              {m.replyTo && <ReplyQuote reply={m.replyTo} own={m.isOwn} onClick={() => onJumpTo(m.replyTo!.id)} />}
              {photos.length > 0 && (
                <div className={`mb-1 grid gap-1 ${photos.length > 1 ? 'grid-cols-2' : ''}`}>
                  {photos.map((a) => (
                    <PhotoAttachment key={a.id} mediaBase={mediaBase} messageId={m.id} a={a} onOpen={onOpenPhoto} />
                  ))}
                </div>
              )}
              {m.liveTeaching && <p className="mb-1 text-xs font-bold uppercase tracking-wide text-red-600">🔴 {t('bilingual.live_badge')}</p>}
              {playables.some((a) => a.language) ? (
                <PlayTogether>
                  {[...playables]
                    .sort((a, b) => Number(b.language === myLanguage) - Number(a.language === myLanguage))
                    .map((a) => (
                      // Keyed by language, not by id: the server gives a converted recording a new id, and a player that is playing must stay.
                      <div key={a.language ?? a.id} className="mb-1">
                        {a.language && (
                          <p className={a.language === myLanguage ? 'text-sm font-semibold text-slate-800' : 'text-xs text-slate-500'}>
                            🎧 {seriesPart ? (a.language === myLanguage ? t('teachingSeries.own') : t(`teachingSeries.other_${a.language}`)) : t(`bilingual.listen_${a.language}`)}
                          </p>
                        )}
                        <PlayableAttachment mediaBase={mediaBase} messageId={m.id} a={a} senderName={m.senderName} senderPhotoUrl={m.senderPhotoUrl} isOwn={m.isOwn} tapToHear={Boolean(a.language) && a.language !== myLanguage} />
                      </div>
                    ))}
                </PlayTogether>
              ) : (
                playables.map((a, i) => (
                  // Keyed by its place in the message (a converted recording gets a new id; its player stays and goes on playing).
                  <div key={`play-${i}`} className="mb-1">
                    <PlayableAttachment mediaBase={mediaBase} messageId={m.id} a={a} senderName={m.senderName} senderPhotoUrl={m.senderPhotoUrl} isOwn={m.isOwn} />
                    {privateChat && !m.transcript && mediaKind(a.mimeType) === 'voice' && <ShowText mediaBase={mediaBase} messageId={m.id} a={a} />}
                  </div>
                ))
              )}
              {m.transcript && (
                <div className="mb-1 rounded-md bg-slate-900/5 px-2 py-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{t('translation.transcript_label')}</p>
                  {transcriptText.length > COMFORT_MIN_CHARS && <ComfortButton onClick={() => setComfort(transcriptText)} />}
                  <div className={isLongTranscript && !transcriptExpanded ? 'relative max-h-[5.25rem] overflow-hidden' : undefined} data-testid={`transcript-${m.id}`}>
                    <RichText className="break-words text-sm text-slate-800" text={transcriptText} headings />
                    {isLongTranscript && !transcriptExpanded && <div className="pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-gradient-to-t from-white/90 to-transparent" aria-hidden />}
                  </div>
                  <div className="mt-1 flex flex-col items-start gap-1">
                    {isLongTranscript && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setTranscriptExpanded((v) => !v);
                        }}
                        className="text-sm font-semibold text-emerald-700"
                        data-testid={`transcript-more-${m.id}`}
                      >
                        {transcriptExpanded ? t('groupChat.read_less') : t('groupChat.read_more')}
                      </button>
                    )}
                    {m.transcript.translated && (
                      <TranslationNote
                        sourceLanguage={m.transcript.sourceLanguage}
                        showingOriginal={showOriginalTranscript}
                        onToggle={() => setShowOriginalTranscript((v) => !v)}
                        showOriginalLabel={t('translation.show_original_transcript') ?? undefined}
                        showTranslationLabel={t('translation.show_translated_transcript') ?? undefined}
                      />
                    )}
                  </div>
                </div>
              )}
              {documents.map((a) => (
                <div key={a.id} className="mb-1">
                  <DocumentAttachment mediaBase={mediaBase} messageId={m.id} a={a} />
                </div>
              ))}
              {displayBody && !m.teaching && (
                <>
                  {displayBody.length > COMFORT_MIN_CHARS && (
                    <div className="mb-1">
                      <ComfortButton onClick={() => setComfort(displayBody)} />
                    </div>
                  )}
                  <RichText className={`whitespace-pre-wrap break-words text-slate-900 ${isLongBody && !expanded ? 'line-clamp-4' : ''}`} text={displayBody} headings comfort={STRUCTURED.test(displayBody)} />
                  {/* In an assembly or group, a link to one of our own posts is a bold card that opens the post over the chat. */}
                  {!privateChat && sharedPostLink(firstUrl(displayBody)) ? (
                    <SharedPostChatCard url={firstUrl(displayBody)!} fallback={<LinkPreviewCard text={displayBody} />} />
                  ) : (
                    <LinkPreviewCard text={displayBody} />
                  )}
                  {/* Read comfortably sits at the start of the text; under it, one under the other: Read more / Read less, then Show original. */}
                  <div className="mt-1 flex flex-col items-start gap-1">
                    {isLongBody && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setExpanded((v) => !v);
                        }}
                        className="text-sm font-semibold text-emerald-700"
                      >
                        {expanded ? t('groupChat.read_less') : t('groupChat.read_more')}
                      </button>
                    )}
                    {m.translation && (
                      <TranslationNote sourceLanguage={m.translation.sourceLanguage} showingOriginal={showOriginal} onToggle={() => {
                        const next = !showOriginal;
                        markOriginalShown(m.id, next);
                        setShowOriginal(next);
                      }} />
                    )}
                    {onTranslate && !m.isOwn && m.body && !m.translation && !m.translationChecked && !m.pending && (
                      <div className="mt-0.5">
                        <button
                          type="button"
                          disabled={translating}
                          data-testid={`translate-${m.id}`}
                          onClick={async (e) => {
                            e.stopPropagation();
                            setTranslating(true);
                            setTranslateError(null);
                            try {
                              await onTranslate(m);
                            } catch (err) {
                              setTranslateError(err instanceof Error && err.message ? err.message : t('translation.failed'));
                            } finally {
                              setTranslating(false);
                            }
                          }}
                          className="text-xs font-semibold text-emerald-700 disabled:opacity-60"
                        >
                          🌐 {translating ? t('translation.translating') : t('translation.translate')}
                        </button>
                        {translateError && <p className="text-xs text-red-700" role="alert">{translateError}</p>}
                      </div>
                    )}
                  </div>
                </>
              )}
            </>
          )}

          <p className="mt-0.5 flex items-center justify-end gap-1 text-[11px] text-slate-500">
            {m.edited && !m.deleted && <span className="italic">{t('chatActions.edited')}</span>}
            {m.pending ? `🕓 ${m.queued ? t('network.waiting') : t('groupChat.sending')}` : timeOf(m.createdAt)}
            {m.pending && m.isOwn && onCancelPending && (
              <button type="button" className="ml-1 font-semibold text-red-700 underline" onClick={() => onCancelPending(m)} data-testid="cancel-pending">
                {t('groupChat.cancel_sending')}
              </button>
            )}
            {m.isOwn && !m.pending && !m.deleted && m.status && <Ticks status={m.status} />}
          </p>

          {canInteract && (
            <button
              type="button"
              aria-label={t('groupChat.options') ?? ''}
              onClick={() => onMenu(m)}
              className="absolute right-1 top-1 hidden rounded bg-white/80 px-1 text-xs text-slate-500 focus:block group-hover:block"
            >
              ⌄
            </button>
          )}
        </div>

        {reactions.length > 0 && (
          <div className={`-mt-1 flex flex-wrap gap-1 ${m.isOwn ? 'justify-end' : 'justify-start'} px-1`}>
            {reactions.map((r) => (
              <button
                key={r.emoji}
                type="button"
                onClick={() => (onShowReactions ? onShowReactions(m) : onReact(m, r.emoji))}
                aria-pressed={r.mine}
                aria-label={t('groupChat.reaction_label', { emoji: r.emoji, count: r.count }) ?? ''}
                className={`rounded-full border px-1.5 text-xs shadow-sm ${r.mine ? 'border-emerald-400 bg-emerald-50' : 'border-slate-200 bg-white'}`}
              >
                {r.emoji}
                <span className="ml-0.5 text-slate-600">{r.count}</span>
              </button>
            ))}
          </div>
        )}
        {comfort && <ComfortReader title={m.senderName} text={comfort} onClose={() => setComfort(null)} />}
      </div>
    </div>
  );
}
