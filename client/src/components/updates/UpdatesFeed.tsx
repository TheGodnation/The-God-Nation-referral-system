import { LinkPreviewCard, firstUrl, withoutPreview } from '../LinkPreviewCard';
import { CoordinatorBadge } from '../CoordinatorBadge';
import { LengthNote } from '../LengthNote';
import { MAX_COMMENT_CHARS, MAX_POST_CHARS, isTooLong } from '../../lib/textLimits';
import { ReactionsSheet, type ReactorList } from '../ReactionsSheet';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api, ApiError, NetworkError, getSavedFirst } from '../../lib/api';
import { isNativeShell } from '../../lib/nativeShell';
import { dropComment, keepComment, newCommentId, onCommentOutbox, waitingFor, type WaitingComment } from '../../lib/commentOutbox';
import { dropPost, keepPost, keepPostDraft, onPostOutbox, postBeingSent, postDraft, retryPost, sendWaitingPosts, waitingPosts, type WaitingPost } from '../../lib/postOutbox';
import { draftKeyFor, loadDraft, saveDraft } from '../../lib/drafts';
import { CommentsSheet } from './CommentsSheet';
import { Avatar } from '../Avatar';
import { useMemberAuth } from '../../lib/MemberAuthContext';
import { TranslationNote } from '../TranslationNote';
import { YoutubeEmbed } from './YoutubeEmbed';
import { baseMime, shrinkPhoto } from '../../lib/chatMedia';
import { useDataSaver } from '../../lib/dataSaver';
import { RichText } from '../../lib/richText';
import { FormattedTextarea } from '../FormattedTextarea';
import { PostMenu } from '../PostMenu';
import { VoiceAttach, VoiceClip, uploadVoice, type Recorded } from '../VoiceAttach';
import { ShareByLinkSheet, SHARE_BASE_MEMBER } from '../ShareByLinkSheet';
import { MemberShareButton } from '../MemberShareSheet';

// The community-wide Updates feed, Facebook-style. Used on the member
// Updates page (with the "write a post" box), on a person's profile
// (authorPersonId), and on the leader and admin dashboards for moderation.
// What each viewer may do (post, delete) comes from the server.

export const REACTIONS = [
  { type: 'LIKE', emoji: '👍' },
  { type: 'LOVE', emoji: '❤️' },
  { type: 'PRAY', emoji: '🙏' },
  { type: 'PRAISE', emoji: '🙌' },
  { type: 'JOY', emoji: '😊' },
  { type: 'SAD', emoji: '😢' },
] as const;
type ReactionType = (typeof REACTIONS)[number]['type'];
const EMOJI_OF = (r: string) => REACTIONS.find((x) => x.type === r)?.emoji ?? r;
/** The soft colour behind each reaction bubble. */
const BUBBLE_BG: Record<string, string> = { LIKE: 'bg-blue-100', LOVE: 'bg-rose-100', PRAY: 'bg-amber-100', PRAISE: 'bg-yellow-100', JOY: 'bg-orange-100', SAD: 'bg-sky-100' };
const ICON_LIKE = 'M7 11v9H4v-9zM7 11l4-8c1.5 0 2.5 1 2.2 2.6L12.5 9H19a2 2 0 0 1 2 2.3l-1.2 7A2 2 0 0 1 17.8 20H7';
const ICON_COMMENT = 'M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.5A8 8 0 1 1 21 12z';
/** A clean line icon (as in modern apps) instead of an emoji. */
function LineIcon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" className="h-[19px] w-[19px]" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
const REFRESH_REACTIONS_MS = 30000;

interface Author {
  personId: string;
  name: string;
  photoUrl: string | null;
  badge?: string | null;
}

export interface UpdateItem {
  id: string;
  author: Author;
  body: string;
  /** Present only once a background translation has landed and it differs
   * from the viewer's own language — see updates.ts's own response mapping. */
  translation?: { sourceLanguage: 'en' | 'fr'; translatedBody: string } | null;
  /** Who can see it: everyone, or only the author's friends. */
  audience?: 'EVERYONE' | 'FRIENDS';
  youtubeVideoId: string | null;
  createdAt: string;
  /** Set when the author changed the text after posting. */
  editedAt?: string | null;
  photos: { id: string; url: string }[];
  /** A voice recording with the post. */
  voice?: { url: string; byteSize: number; durationMs: number } | null;
  reactionCounts: Partial<Record<ReactionType, number>>;
  myReaction: ReactionType | null;
  commentCount: number;
  canDelete: boolean;
  /** Only the author may change the text. */
  canEdit?: boolean;
  /** The newest comment, shown under the post. */
  latestComment?: { id: string; body: string; hasVoice?: boolean; createdAt: string; author: Author } | null;
}

interface FeedResponse {
  viewer: { canPost: boolean; canModerate: boolean; personId: string | null };
  items: UpdateItem[];
  nextBefore: string | null;
}

interface CommentItem {
  id: string;
  /** Set on replies: the comment this one answers. */
  parentCommentId?: string | null;
  author: Author;
  body: string;
  voice?: { url: string; byteSize: number; durationMs: number } | null;
  createdAt: string;
  reactionCounts?: Partial<Record<ReactionType, number>>;
  myReaction?: ReactionType | null;
  canDelete: boolean;
}

const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const MAX_PHOTOS = 4;

function formatWhen(iso: string, language: string) {
  return new Date(iso).toLocaleString(language.startsWith('fr') ? 'fr-FR' : 'en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** "Just now", "5 min", "3 h", "Yesterday at 14:05", or the date. */
function relativeWhen(iso: string, t: ReturnType<typeof useTranslation>['t'], language: string) {
  const then = new Date(iso);
  const mins = Math.floor((Date.now() - then.getTime()) / 60000);
  if (mins < 1) return t('updates.time_now');
  if (mins < 60) return t('updates.time_minutes', { count: mins });
  const hours = Math.floor(mins / 60);
  if (hours < 24) return t('updates.time_hours', { count: hours });
  const locale = language.startsWith('fr') ? 'fr-FR' : 'en-GB';
  const time = then.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (then.toDateString() === yesterday.toDateString()) return t('updates.time_yesterday', { time });
  return formatWhen(iso, language);
}

// ---------------------------------------------------------------- Composer

interface PickedPhoto {
  key: string;
  blob: Blob;
  name: string;
  preview: string | null;
}

function previewUrl(b: Blob): string | null {
  return typeof URL.createObjectURL === 'function' ? URL.createObjectURL(b) : null;
}

function revokeUrl(u: string | null) {
  if (u && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(u);
}

function Composer({ onPosted, wall, onClose }: { onPosted: () => void; wall: boolean; /** Set when the composer is the "Create a post" panel: it shows ✕ and Post at the top. */ onClose?: () => void }) {
  const sheet = Boolean(onClose);
  const { member } = useMemberAuth();
  const { t } = useTranslation();
  const fileInput = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const ownerId = member?.personId;
  const draftKey = ownerId ? draftKeyFor(ownerId, 'post') : undefined;
  // A half-written post is still there when the app was closed: its words here, its photos and recording from the phone's store below.
  const [body, setBody] = useState(() => loadDraft(draftKey));
  // The link whose preview card the writer took off: the post is sent without the card.
  const [noCardFor, setNoCardFor] = useState<string | null>(null);
  const [audience, setAudience] = useState<'EVERYONE' | 'FRIENDS'>('EVERYONE');
  const [files, setFiles] = useState<PickedPhoto[]>([]);
  // A voice recording to post with the words and photos.
  const [voiceRec, setVoiceRec] = useState<Recorded | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const draftRead = useRef(false);
  useEffect(() => {
    if (!ownerId) return undefined;
    let alive = true;
    void postDraft(ownerId).then((d) => {
      if (!alive) return;
      draftRead.current = true;
      if (!d) return;
      setFiles((prev) => (prev.length ? prev : d.photos.map((p, i) => ({ key: `kept-${i}`, blob: p.blob, name: p.name, preview: previewUrl(p.blob) }))));
      setVoiceRec((prev) => prev ?? d.voice ?? null);
    });
    return () => {
      alive = false;
    };
  }, [ownerId]);
  useEffect(() => {
    if (ownerId && draftRead.current) void keepPostDraft(ownerId, files.map((f) => ({ name: f.name, type: baseMime(f.blob.type), blob: f.blob })), voiceRec ?? undefined);
  }, [ownerId, files, voiceRec]);

  function posted() {
    setVoiceRec(null);
    setNoCardFor(null);
    setBody('');
    saveDraft(draftKey, '');
    if (ownerId) void keepPostDraft(ownerId, []);
    files.forEach((f) => revokeUrl(f.preview));
    setFiles([]);
    if (textRef.current) textRef.current.style.height = '';
    onClose?.();
  }

  async function addFiles(list: FileList | null) {
    if (!list || list.length === 0) return;
    setError(null);
    const picked = Array.from(list);
    if (fileInput.current) fileInput.current.value = '';
    if (files.length + picked.length > MAX_PHOTOS) {
      setError(t('updates.too_many_photos', { max: MAX_PHOTOS }));
      return;
    }
    setPreparing(true);
    const ready: PickedPhoto[] = [];
    for (const f of picked) {
      // Big phone photos are made smaller first so they post quickly.
      const blob = f.type.startsWith('image/') ? await shrinkPhoto(f) : f;
      const type = baseMime(blob.type);
      if (!PHOTO_TYPES.includes(type)) {
        setError(t('updates.photo_wrong_type'));
        setPreparing(false);
        return;
      }
      if (blob.size > MAX_PHOTO_BYTES) {
        setError(t('updates.photo_too_large'));
        setPreparing(false);
        return;
      }
      ready.push({ key: `${f.name}-${f.size}-${Math.random()}`, blob, name: f.name, preview: previewUrl(blob) });
    }
    setFiles((prev) => [...prev, ...ready]);
    setPreparing(false);
  }

  function removeFile(key: string) {
    setFiles((prev) => {
      const gone = prev.find((p) => p.key === key);
      if (gone) revokeUrl(gone.preview);
      return prev.filter((p) => p.key !== key);
    });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!body.trim() && files.length === 0 && !voiceRec) {
      setError(t('updates.empty_post'));
      return;
    }
    if (isTooLong(body, MAX_POST_CHARS)) return;
    setPosting(true);
    const words = body.trim();
    const text = noCardFor && firstUrl(words) === noCardFor ? withoutPreview(words) : words;
    // Kept on the phone first, then sent (now, or by itself when the network is back): it shows at the top of the page meanwhile.
    if (ownerId) {
      const photos = files.map((f) => ({ name: f.name, type: baseMime(f.blob.type), blob: f.blob }));
      if (await keepPost({ id: newCommentId(), ownerId, body: text, audience, photos, ...(voiceRec ? { voice: voiceRec } : {}) })) {
        void sendWaitingPosts(ownerId);
        setPosting(false);
        posted();
        return;
      }
    }
    // This phone cannot keep it: sent from here, as before.
    try {
      const photos = [];
      for (const file of files) {
        const mimeType = baseMime(file.blob.type);
        const auth = await api.post<{ storageKey: string; uploadUrl: string }>('/api/updates/photos/authorize', {
          mimeType,
          byteSize: file.blob.size,
        });
        const put = await fetch(auth.uploadUrl, { method: 'PUT', headers: { 'Content-Type': mimeType }, body: file.blob });
        if (!put.ok) throw new Error('upload failed');
        photos.push({ storageKey: auth.storageKey, mimeType, byteSize: file.blob.size });
      }
      const voice = voiceRec ? await uploadVoice('/api/updates/voice/authorize', voiceRec) : undefined;
      // Members share words, photos and their voice (no YouTube links).
      await api.post('/api/updates', { body: text, photos, audience, ...(voice ? { voice } : {}) });
      onPosted();
      posted();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'STORAGE_UNAVAILABLE') setError(t('updates.photos_unavailable'));
      else if (err instanceof ApiError) setError(err.message);
      else setError(t('updates.post_failed'));
    } finally {
      setPosting(false);
    }
  }

  return (
    <form onSubmit={submit} className={sheet ? 'space-y-3' : `space-y-2 bg-white p-3 shadow-sm ${wall ? 'sm:rounded-xl' : 'rounded-xl border border-slate-100'}`}>
      {sheet && (
        <>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="rounded-full p-1.5 text-2xl leading-none text-slate-500 hover:bg-slate-100" aria-label={t('updates.close_composer') ?? ''}>
              ✕
            </button>
            <h2 className="flex-1 text-center text-[16px] font-extrabold text-slate-900">{t('updates.create_post')}</h2>
            <button type="submit" className="rounded-full bg-brand-600 px-5 py-2 text-[14px] font-extrabold text-white disabled:opacity-50" disabled={posting || preparing || isTooLong(body, MAX_POST_CHARS)}>
              {posting ? t('updates.posting') : t('updates.post')}
            </button>
          </div>
          {member && (
            <div className="flex items-center gap-2.5">
              <Avatar name={member.name} photoUrl={member.photoUrl ?? null} size={44} />
              <span className="text-[15px] font-bold text-slate-900">{member.name}</span>
            </div>
          )}
        </>
      )}
      <FormattedTextarea
        textareaRef={textRef}
        className={sheet ? 'min-h-[7.5rem] w-full resize-none border-0 bg-transparent px-1 py-1 text-[18px] leading-snug outline-none' : 'w-full resize-none rounded-2xl border-0 bg-slate-100 px-4 py-2.5 text-[16px] outline-none focus:ring-2 focus:ring-brand-200'}
        rows={sheet ? 4 : 2}
        headings
        compact
        aria-label={t('updates.compose_label') ?? ''}
        placeholder={t('updates.compose_placeholder') ?? ''}
        value={body}
        onValueChange={(next) => {
          setBody(next);
          saveDraft(draftKey, next);
          const el = textRef.current;
          if (el) {
            el.style.height = 'auto';
            el.style.height = `${Math.min(el.scrollHeight, 320)}px`;
          }
        }}
      />
      <LengthNote value={body} max={MAX_POST_CHARS} />
      {firstUrl(body) !== noCardFor && <LinkPreviewCard text={body} debounceMs={600} onDismiss={(u) => setNoCardFor(u)} />}
      {files.length > 0 && (
        <ul className="grid grid-cols-4 gap-2">
          {files.map((f) => (
            <li key={f.key} className={`relative aspect-square overflow-hidden bg-slate-200 ${sheet ? 'rounded-xl' : 'rounded-lg'}`}>
              {f.preview ? (
                <img src={f.preview} alt={f.name} className="h-full w-full object-cover" />
              ) : (
                <span className="flex h-full items-center justify-center p-1 text-center text-[10px] text-slate-600">{f.name}</span>
              )}
              <button
                type="button"
                className="absolute right-1 top-1 rounded-full bg-black/60 px-1.5 text-xs text-white"
                aria-label={t('updates.remove_photo', { name: f.name }) ?? ''}
                onClick={() => removeFile(f.key)}
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      <div role="radiogroup" aria-label={t('updates.audience_label') ?? ''} className="flex items-center gap-2" data-testid="post-audience">
        <span className="text-xs font-medium text-slate-500">{t('updates.audience_label')}</span>
        {(['EVERYONE', 'FRIENDS'] as const).map((value) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={audience === value}
            onClick={() => setAudience(value)}
            className={`rounded-full px-3 py-1 text-sm font-semibold ${audience === value ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-600'}`}
          >
            {value === 'EVERYONE' ? t('updates.view_everyone') : t('updates.view_friends')}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
          <VoiceAttach value={voiceRec} onChange={setVoiceRec} disabled={posting} />
          <button
            type="button"
            className="rounded-lg px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100"
            onClick={() => fileInput.current?.click()}
            disabled={posting || preparing}
          >
            <span className="text-green-600">🖼️</span> {preparing ? t('updates.loading') : t('updates.add_photos')}
          </button>
          <input
            ref={fileInput}
            type="file"
            multiple
            accept="image/*"
            className="hidden"
            aria-label={t('updates.add_photos') ?? ''}
            onChange={(e) => void addFiles(e.target.files)}
          />
        </div>
        {!sheet && (
          <button type="submit" className="btn-primary px-5 py-1.5" disabled={posting || preparing || isTooLong(body, MAX_POST_CHARS)}>
            {posting ? t('updates.posting') : t('updates.post')}
          </button>
        )}
      </div>
    </form>
  );
}

/** My posts the server does not have yet, above the others: going now, waiting for the network, or refused. */
function WaitingPosts({ onSent, wall }: { onSent: () => void; wall: boolean }) {
  const { member } = useMemberAuth();
  const ownerId = member?.personId;
  const [posts, setPosts] = useState<WaitingPost[]>([]);
  const [going, setGoing] = useState<string | null>(null);
  const sentRef = useRef(onSent);
  sentRef.current = onSent;
  // The ones the member deleted here: their leaving is not a post that was shared.
  const dropped = useRef(new Set<string>());
  useEffect(() => {
    if (!ownerId) return undefined;
    let alive = true;
    let had: string[] = [];
    const look = () =>
      void waitingPosts(ownerId).then((now) => {
        if (!alive) return;
        const ids = now.map((p) => p.id);
        if (had.some((id) => !ids.includes(id) && !dropped.current.has(id))) sentRef.current();
        had = ids;
        setPosts(now);
        setGoing(postBeingSent());
      });
    look();
    const stop = onPostOutbox(look);
    return () => {
      alive = false;
      stop();
    };
  }, [ownerId]);
  return (
    <>
      {posts.map((p) => (
        <WaitingPostCard
          key={p.id}
          post={p}
          going={going === p.id}
          wall={wall}
          onDelete={() => {
            dropped.current.add(p.id);
            void dropPost(p.id);
          }}
          onRetry={() => void retryPost(p.id).then(() => sendWaitingPosts(p.ownerId))}
        />
      ))}
    </>
  );
}

function WaitingPostCard({ post, going, wall, onDelete, onRetry }: { post: WaitingPost; going: boolean; wall: boolean; onDelete: () => void; onRetry: () => void }) {
  const { t } = useTranslation();
  const { member } = useMemberAuth();
  const [previews, setPreviews] = useState<(string | null)[]>([]);
  useEffect(() => {
    const urls = post.photos.map((p) => previewUrl(p.blob));
    setPreviews(urls);
    return () => urls.forEach(revokeUrl);
    // The photos of a kept post never change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [post.id]);
  return (
    <article className={`space-y-2 bg-white p-3.5 shadow-sm ${wall ? 'sm:rounded-xl' : 'rounded-xl border border-slate-100'}`} data-testid="post-waiting">
      <div className="flex items-center gap-2.5">
        <Avatar name={member?.name ?? ''} photoUrl={member?.photoUrl ?? null} size={40} personId={null} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-bold text-slate-900">{member?.name}</p>
          <p role="status" className={`text-xs font-semibold ${post.refused ? 'text-red-700' : 'text-brand-700'}`}>
            {post.refused ? `${t('updates.post_refused')} ${post.refused}` : going ? t('updates.posting') : `🕓 ${t('updates.post_waiting')}`}
          </p>
        </div>
      </div>
      {post.body && <RichText className="line-clamp-6 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-slate-900" text={post.body} headings comfort />}
      {previews.length > 0 && (
        <div className="grid grid-cols-4 gap-2">
          {previews.map((u, i) => (u ? <img key={u} src={u} alt="" className="aspect-square w-full rounded-lg object-cover" /> : <span key={i} className="aspect-square rounded-lg bg-slate-200" />))}
        </div>
      )}
      {post.voice && <p className="text-sm font-semibold text-slate-600">🎤 {t('updates.post_voice')}</p>}
      {!going && (
        <div className="flex gap-4 text-sm font-semibold">
          {post.refused && (
            <button type="button" className="text-brand-700 hover:underline" onClick={onRetry}>
              {t('updates.post_retry')}
            </button>
          )}
          <button type="button" className="text-red-700 hover:underline" onClick={onDelete}>
            {t('updates.delete')}
          </button>
        </div>
      )}
    </article>
  );
}

/** Home: one slim bar ("What's on your heart?") that opens the "Create a post" panel from the bottom of the screen. */
function ComposerLauncher({ onPosted }: { onPosted: () => void }) {
  const { t } = useTranslation();
  const { member } = useMemberAuth();
  const [open, setOpen] = useState(false);
  const first = (member?.name ?? '').trim().split(/\s+/)[0] ?? '';
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open]);
  return (
    <>
      <div className="flex items-center gap-2.5 bg-white px-3.5 py-3 sm:rounded-xl" data-testid="composer-launcher">
        {member && <Avatar name={member.name} photoUrl={member.photoUrl ?? null} size={40} />}
        <button type="button" onClick={() => setOpen(true)} className="min-w-0 flex-1 truncate rounded-full bg-slate-100 px-4 py-2.5 text-left text-[14.5px] text-slate-500 hover:bg-slate-200">
          {first ? t('updates.launcher_named', { name: first }) : t('updates.launcher')}
        </button>
        <button type="button" onClick={() => setOpen(true)} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600" aria-label={t('updates.add_photos') ?? ''}>
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="5" width="18" height="14" rx="3" />
            <circle cx="9" cy="11" r="2" />
            <path d="M21 16l-5-5-8 8" />
          </svg>
        </button>
      </div>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45" role="dialog" aria-modal="true" aria-label={t('updates.create_post') ?? ''} onClick={(e) => e.target === e.currentTarget && setOpen(false)}>
          <div className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-t-[22px] bg-white px-4 pb-6 pt-2.5 shadow-2xl sm:mb-6 sm:rounded-[22px]">
            <div aria-hidden className="mx-auto mb-2.5 h-1.5 w-11 rounded-full bg-slate-300" />
            <Composer onPosted={onPosted} wall onClose={() => setOpen(false)} />
          </div>
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------- Comments

/** Where a comment thread talks to the server: member posts, or Headquarters posts. */
export interface CommentEndpoints {
  list: (postId: string) => string;
  create: (postId: string) => string;
  reaction: (commentId: string) => string;
  reactors: (commentId: string) => string;
  remove: (commentId: string) => string;
  /** Where to ask for an upload link for a voice comment (none: text only). */
  voice?: string;
}

const UPDATE_COMMENT_ENDPOINTS: CommentEndpoints = {
  list: (postId) => `/api/updates/${postId}/comments`,
  create: (postId) => `/api/updates/${postId}/comments`,
  reaction: (commentId) => `/api/updates/comments/${commentId}/reaction`,
  reactors: (commentId) => `/api/updates/comments/${commentId}/reactions`,
  remove: (commentId) => `/api/updates/comments/${commentId}`,
  voice: '/api/updates/voice/authorize',
};

export const HEADQUARTERS_COMMENT_ENDPOINTS: CommentEndpoints = {
  list: (postId) => `/api/me/headquarters-posts/${postId}/comments?thread=1`,
  create: (postId) => `/api/me/headquarters-posts/${postId}/comments`,
  reaction: (commentId) => `/api/me/headquarters-posts/comments/${commentId}/reaction`,
  reactors: (commentId) => `/api/me/headquarters-posts/comments/${commentId}/reactions`,
  remove: (commentId) => `/api/me/headquarters-posts/comments/${commentId}`,
};

function CommentReactionPicker({ current, onPick }: { current: ReactionType | null; onPick: (type: ReactionType) => void }) {
  const { t } = useTranslation();
  return (
    <div role="menu" className="absolute bottom-full left-0 z-10 mb-1 flex gap-1 rounded-full border border-slate-200 bg-white px-2 py-1 shadow-lg">
      {REACTIONS.map((r) => (
        <button
          key={r.type}
          type="button"
          role="menuitem"
          className={`rounded-full px-1 text-xl transition-transform hover:scale-125 ${current === r.type ? 'bg-brand-100' : ''}`}
          aria-label={t(`updates.reaction_${r.type.toLowerCase()}`) ?? ''}
          onClick={() => onPick(r.type)}
        >
          {r.emoji}
        </button>
      ))}
    </div>
  );
}

function CommentBubble({
  c,
  canReact,
  small,
  onReply,
  onDelete,
  onReacted,
  endpoints,
}: {
  endpoints: CommentEndpoints;
  c: CommentItem;
  canReact: boolean;
  small?: boolean;
  onReply: () => void;
  onDelete: () => void;
  onReacted: (counts: CommentItem['reactionCounts'], mine: ReactionType | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [showWho, setShowWho] = useState(false);
  const counts = c.reactionCounts ?? {};
  const total = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);
  const emojis = REACTIONS.filter((r) => (counts[r.type] ?? 0) > 0).map((r) => r.emoji).join('');
  const mine = REACTIONS.find((r) => r.type === c.myReaction);

  async function react(type: ReactionType) {
    setPickerOpen(false);
    try {
      const res =
        c.myReaction === type
          ? await api.delete<{ reactionCounts: CommentItem['reactionCounts']; myReaction: ReactionType | null }>(endpoints.reaction(c.id))
          : await api.put<{ reactionCounts: CommentItem['reactionCounts']; myReaction: ReactionType | null }>(endpoints.reaction(c.id), { type });
      onReacted(res.reactionCounts, res.myReaction);
    } catch {
      /* the comment stays as it was */
    }
  }

  return (
    <div className="flex gap-2" aria-label={t('updates.comment_by', { name: c.author.name }) ?? ''} role="group">
      <Avatar name={c.author.name} photoUrl={c.author.photoUrl} size={small ? 24 : 32} personId={c.author.personId} />
      <div className="min-w-0 flex-1">
        <div className="relative inline-block max-w-full rounded-2xl bg-slate-100 px-3 py-2">
          <span className="block text-sm font-semibold text-slate-900">
            {c.author.name}
            <CoordinatorBadge badge={c.author.badge} />
          </span>
          {c.body && <RichText className="whitespace-pre-wrap break-words text-sm text-slate-800" text={c.body} />}
          {c.voice && (
            <div className="mt-1 w-56 max-w-full">
              <VoiceClip url={c.voice.url} durationMs={c.voice.durationMs} />
            </div>
          )}
          <LinkPreviewCard text={c.body} />
          {total > 0 && (
            <button
              type="button"
              className="absolute -bottom-3 right-1 rounded-full border border-slate-200 bg-white px-1.5 text-xs shadow-sm"
              aria-label={t('reactions.who_reacted', { count: total }) ?? ''}
              onClick={() => setShowWho(true)}
            >
              {`${emojis} ${total}`}
            </button>
          )}
          {showWho && (
            <ReactionsSheet
              load={() => api.get<ReactorList>(endpoints.reactors(c.id))}
              emojiOf={EMOJI_OF}
              onRemoveMine={c.myReaction ? () => void react(c.myReaction!) : undefined}
              onClose={() => setShowWho(false)}
            />
          )}
        </div>
        <div className="relative mt-1 flex items-center gap-3 pl-2 text-xs font-semibold text-slate-500">
          <span className="font-normal">{relativeWhen(c.createdAt, t, i18n.language)}</span>
          {canReact && (
            <button
              type="button"
              className={mine ? 'text-brand-700' : 'hover:underline'}
              aria-expanded={pickerOpen}
              onClick={() => setPickerOpen((v) => !v)}
            >
              {mine ? `${mine.emoji} ${t(`updates.reaction_${mine.type.toLowerCase()}`)}` : t('updates.like')}
            </button>
          )}
          {canReact && (
            <button type="button" className="hover:underline" onClick={onReply}>
              {t('updates.reply')}
            </button>
          )}
          {c.canDelete && (
            <button type="button" className="text-red-700 hover:underline" onClick={onDelete}>
              {t('updates.delete')}
            </button>
          )}
          {pickerOpen && <CommentReactionPicker current={c.myReaction ?? null} onPick={(type) => void react(type)} />}
        </div>
      </div>
    </div>
  );
}

function CommentForm({
  postId,
  parent,
  onCancel,
  onSent,
  autoFocus,
  endpoints,
}: {
  endpoints: CommentEndpoints;
  postId: string;
  parent: { id: string; name: string } | null;
  onCancel?: () => void;
  onSent: () => void;
  autoFocus?: boolean;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState('');
  const [voiceRec, setVoiceRec] = useState<Recorded | null>(null);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { member } = useMemberAuth();
  // One id for what is in the box, kept through every retry: the server saves it once.
  const commentId = useRef(newCommentId());

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if ((!draft.trim() && !voiceRec) || isTooLong(draft, MAX_COMMENT_CHARS)) return;
    setSending(true);
    setError(null);
    try {
      const voice = voiceRec && endpoints.voice ? await uploadVoice(endpoints.voice, voiceRec) : undefined;
      await api.post(endpoints.create(postId), { id: commentId.current, body: draft.trim(), ...(voice ? { voice } : {}), ...(parent ? { parentCommentId: parent.id } : {}) });
      setDraft('');
      setVoiceRec(null);
      commentId.current = newCommentId();
      onSent();
    } catch (err) {
      // No network: a written comment waits on the phone and goes by itself later (see lib/commentOutbox.ts).
      if (err instanceof NetworkError && !voiceRec && member?.personId) {
        if (keepComment({ id: commentId.current, ownerId: member.personId, url: endpoints.create(postId), body: draft.trim(), ...(parent ? { parentCommentId: parent.id } : {}) })) {
          setDraft('');
          commentId.current = newCommentId();
          onCancel?.();
          return;
        }
      }
      setError(err instanceof ApiError ? err.message : t('updates.comment_failed'));
    } finally {
      setSending(false);
    }
  }

  return (
    <form onSubmit={send} className="space-y-1">
      {parent && (
        <p className="flex items-center gap-2 text-xs text-slate-500">
          {t('updates.replying_to', { name: parent.name })}
          <button type="button" className="font-semibold hover:underline" onClick={onCancel}>
            {t('updates.cancel')}
          </button>
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <input
          className="min-w-0 flex-1 rounded-full border-0 bg-slate-100 px-4 py-2 text-[15px] outline-none focus:ring-2 focus:ring-brand-200"
          aria-label={(parent ? t('updates.reply_label', { name: parent.name }) : t('updates.comment_label')) ?? ''}
          placeholder={(parent ? t('updates.reply_placeholder') : t('updates.comment_placeholder')) ?? ''}
          value={draft}
          autoFocus={autoFocus}
          onChange={(e) => setDraft(e.target.value)}
        />
        {endpoints.voice && (
          // Idle: a small mic beside the box; recording or recorded: its own full line above.
          <div className={voiceBusy || voiceRec ? 'order-first w-full' : 'flex items-center'}>
            <VoiceAttach value={voiceRec} onChange={setVoiceRec} compact disabled={sending} onBusy={setVoiceBusy} />
          </div>
        )}
        <button type="submit" className="btn-primary rounded-full px-4" disabled={sending || (!draft.trim() && !voiceRec) || isTooLong(draft, MAX_COMMENT_CHARS)}>
          {t('updates.send')}
        </button>
      </div>
      <LengthNote value={draft} max={MAX_COMMENT_CHARS} className="pl-4" />
      {error && <p className="text-sm text-red-700">{error}</p>}
    </form>
  );
}

// Comments under a post, Facebook-style: each comment has Like (six
// reactions, with counts) and Reply. Replies sit just under the comment
// they answer.
export function CommentThread({
  postId,
  canComment,
  onCountChange,
  endpoints = UPDATE_COMMENT_ENDPOINTS,
  docked = false,
}: {
  postId: string;
  canComment: boolean;
  /** In the sheet of the phone app: the comments scroll and the writing line stays at the bottom. */
  docked?: boolean;
  onCountChange: (n: number) => void;
  endpoints?: CommentEndpoints;
}) {
  const { t } = useTranslation();
  const [items, setItems] = useState<CommentItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<{ id: string; name: string } | null>(null);

  const { member } = useMemberAuth();
  const [waiting, setWaiting] = useState<WaitingComment[]>([]);

  function load() {
    getSavedFirst<{ items: CommentItem[] }>(endpoints.list(postId), (res) => {
      setItems(res.items);
      setError(null);
      onCountChange(res.items.length);
    }).catch(() => setError(t('updates.comments_failed')));
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [postId]);
  // My comments still waiting for the network; when one has gone, the list is read again.
  useEffect(() => {
    let had = waitingFor(member?.personId, endpoints.create(postId));
    setWaiting(had);
    return onCommentOutbox(() => {
      const now = waitingFor(member?.personId, endpoints.create(postId));
      if (now.length < had.length) load();
      had = now;
      setWaiting(now);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [postId, member?.personId]);

  async function remove(id: string) {
    if (!window.confirm(t('updates.confirm_delete_comment') ?? '')) return;
    try {
      await api.delete(endpoints.remove(id));
      load();
    } catch {
      setError(t('updates.delete_failed'));
    }
  }

  function setReaction(id: string, reactionCounts: CommentItem['reactionCounts'], myReaction: ReactionType | null) {
    setItems((prev) => prev?.map((c) => (c.id === id ? { ...c, reactionCounts, myReaction } : c)) ?? prev);
  }

  const all = items ?? [];
  const ids = new Set(all.map((c) => c.id));
  // A reply whose top comment was removed is shown as a normal comment.
  const tops = all.filter((c) => !c.parentCommentId || !ids.has(c.parentCommentId));
  const repliesOf = (id: string) => all.filter((c) => c.parentCommentId === id);

  const waitingList = waiting.map((w) => (
    <div key={w.id} className="flex gap-2" data-testid="comment-waiting">
      <Avatar name={member?.name ?? ''} photoUrl={member?.photoUrl ?? null} size={32} personId={null} />
      <div className="min-w-0">
        <div className="inline-block max-w-full whitespace-pre-wrap break-words rounded-2xl bg-brand-50 px-3 py-2 text-sm text-slate-800">{w.body}</div>
        <p className={`mt-1 pl-2 text-xs font-semibold ${w.refused ? 'text-red-700' : 'text-brand-700'}`}>
          {w.refused ? `${t('updates.comment_failed')} ${w.refused}` : `🕓 ${t('updates.comment_waiting')}`}
          <button type="button" className="ml-3 text-red-700 hover:underline" onClick={() => dropComment(w.id)}>
            {t('updates.delete')}
          </button>
        </p>
      </div>
    </div>
  ));
  const writing = canComment && <CommentForm endpoints={endpoints} postId={postId} parent={null} onSent={load} />;

  return (
    <div className={docked ? 'flex min-h-0 flex-1 flex-col' : ''}>
      <div className={docked ? 'min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-4 pt-1' : 'space-y-3 border-t border-slate-100 pt-3'}>
      {docked && items?.length === 0 && waiting.length === 0 && <p className="py-6 text-center text-sm text-slate-500">{t('updates.no_comments')}</p>}
      {items === null && !error && <p className="text-sm text-slate-400">{t('updates.loading')}</p>}
      {tops.map((c) => (
        <div key={c.id} className="space-y-3">
          <CommentBubble
            endpoints={endpoints}
            c={c}
            canReact={canComment}
            onReply={() => setReplyTo({ id: c.id, name: c.author.name })}
            onDelete={() => void remove(c.id)}
            onReacted={(counts, mine) => setReaction(c.id, counts, mine)}
          />
          {(repliesOf(c.id).length > 0 || replyTo?.id === c.id) && (
            <div className="ml-10 space-y-3">
              {repliesOf(c.id).map((r) => (
                <CommentBubble
                  endpoints={endpoints}
                  key={r.id}
                  c={r}
                  small
                  canReact={canComment}
                  onReply={() => setReplyTo({ id: c.id, name: r.author.name })}
                  onDelete={() => void remove(r.id)}
                  onReacted={(counts, mine) => setReaction(r.id, counts, mine)}
                />
              ))}
              {replyTo?.id === c.id && canComment && (
                <CommentForm
                  endpoints={endpoints}
                  postId={postId}
                  parent={replyTo}
                  autoFocus
                  onCancel={() => setReplyTo(null)}
                  onSent={() => {
                    setReplyTo(null);
                    load();
                  }}
                />
              )}
            </div>
          )}
        </div>
      ))}
      {waitingList}
      {!docked && writing}
      {error && <p className="text-sm text-red-700">{error}</p>}
      </div>
      {docked && writing && <div className="border-t border-slate-200 px-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-2.5">{writing}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- Photos

function PhotoTile({ url, onOpen, className, whole = false }: { url: string; onOpen: () => void; className: string; /** Show the whole picture at its own shape (a single photo), never cropped. */ whole?: boolean }) {
  const { t } = useTranslation();
  const [state, setState] = useState<'loading' | 'ok' | 'failed'>('loading');
  const saver = useDataSaver();
  const [wanted, setWanted] = useState(false);
  // "Save data": the photo only downloads after a tap.
  if (saver && !wanted) {
    return (
      <button
        type="button"
        onClick={() => setWanted(true)}
        className={`relative flex flex-col items-center justify-center gap-1 bg-slate-200 text-sm font-semibold text-slate-600 ${className}`}
        aria-label={t('network.tap_to_load_photo') ?? ''}
      >
        <span className="text-2xl">📷</span>⬇ {t('network.tap_to_load')}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`relative block overflow-hidden ${whole ? 'bg-slate-900' : 'bg-slate-200'} ${state === 'loading' && whole ? 'min-h-[12rem]' : ''} ${state === 'failed' && whole ? 'min-h-[8rem]' : ''} ${className}`}
      aria-label={t('updates.open_photo') ?? ''}
    >
      {/* One photo: shown whole (never cropped), at most 25rem high, on a soft blurred copy of itself. */}
      {whole && state === 'ok' && <img src={url} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full scale-110 object-cover opacity-60 blur-2xl" />}
      {state !== 'failed' && (
        <img
          src={url}
          alt=""
          loading="lazy"
          onLoad={() => setState('ok')}
          onError={() => setState('failed')}
          className={`transition-opacity ${whole ? 'relative mx-auto block h-auto max-h-[25rem] w-auto max-w-full object-contain' : 'h-full w-full object-cover'} ${state === 'ok' ? 'opacity-100' : 'opacity-0'}`}
        />
      )}
      {state === 'loading' && <span className="absolute inset-0 animate-pulse bg-slate-200" aria-hidden />}
      {state === 'failed' && (
        <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 p-2 text-center text-xs text-slate-500">
          <span className="text-2xl">📷</span>
          {t('updates.photo_unavailable')}
        </span>
      )}
    </button>
  );
}

/** Facebook-style photo layout: 1 big, 2 side by side, 3 as one tall + two
 * small, 4 as a square grid. */
function PhotoLayout({ photos, onOpen }: { photos: { id: string; url: string }[]; onOpen: (index: number) => void }) {
  if (photos.length === 1) {
    // Like Facebook: one photo is shown whole, at its own shape — faces are never cropped out.
    return <PhotoTile url={photos[0].url} onOpen={() => onOpen(0)} className="w-full" whole />;
  }
  if (photos.length === 3) {
    return (
      <div className="grid aspect-square grid-cols-2 grid-rows-2 gap-0.5">
        <PhotoTile url={photos[0].url} onOpen={() => onOpen(0)} className="row-span-2 h-full" />
        <PhotoTile url={photos[1].url} onOpen={() => onOpen(1)} className="h-full" />
        <PhotoTile url={photos[2].url} onOpen={() => onOpen(2)} className="h-full" />
      </div>
    );
  }
  return (
    <div className="grid grid-cols-2 gap-0.5">
      {photos.map((p, i) => (
        <PhotoTile key={p.id} url={p.url} onOpen={() => onOpen(i)} className="aspect-square" />
      ))}
    </div>
  );
}

/** Full-screen photo viewer: swipe or use the arrows to move between a
 * post's photos. */
function PhotoViewer({ photos, start, onClose }: { photos: { id: string; url: string }[]; start: number; onClose: () => void }) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(start);
  const touchX = useRef<number | null>(null);
  const go = (d: number) => setIndex((i) => Math.min(photos.length - 1, Math.max(0, i + d)));

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') go(1);
      if (e.key === 'ArrowLeft') go(-1);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      role="dialog"
      aria-label={t('updates.photo_viewer') ?? ''}
      className="fixed inset-0 z-50 flex flex-col bg-black"
      onTouchStart={(e) => (touchX.current = e.touches[0].clientX)}
      onTouchEnd={(e) => {
        if (touchX.current === null) return;
        const dx = e.changedTouches[0].clientX - touchX.current;
        if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1);
        touchX.current = null;
      }}
    >
      <div className="flex items-center justify-between p-3 text-white">
        <span className="text-sm">{photos.length > 1 ? `${index + 1} / ${photos.length}` : ''}</span>
        <button type="button" onClick={onClose} aria-label={t('updates.close') ?? ''} className="text-2xl">
          ✕
        </button>
      </div>
      <div className="relative flex flex-1 items-center justify-center overflow-hidden">
        <img src={photos[index].url} alt="" className="max-h-full max-w-full object-contain" />
        {index > 0 && (
          <button type="button" onClick={() => go(-1)} aria-label={t('updates.prev_photo') ?? ''} className="absolute left-2 rounded-full bg-white/20 px-3 py-2 text-2xl text-white">
            ‹
          </button>
        )}
        {index < photos.length - 1 && (
          <button type="button" onClick={() => go(1)} aria-label={t('updates.next_photo') ?? ''} className="absolute right-2 rounded-full bg-white/20 px-3 py-2 text-2xl text-white">
            ›
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Post card

const LONG_POST_CHARS = 300;

/** Why a post can be reported (the words the reviewer reads, in English). */
const REPORT_KINDS = {
  IMMORAL: 'Immoral or indecent',
  HATEFUL: 'Hateful, abusive or cruel',
  FALSE_TEACHING: 'False or ungodly teaching',
  SCAM: 'Scam, lies or deception',
  OTHER: 'Other — does not follow Christian standards',
} as const;
type ReportKind = keyof typeof REPORT_KINDS;

function PostCard({
  item,
  canReact,
  myPersonId,
  onDeleted,
  linkAuthors,
  wall,
}: {
  item: UpdateItem;
  canReact: boolean;
  myPersonId: string | null;
  onDeleted: (id: string) => void;
  linkAuthors: boolean;
  wall: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [myReaction, setMyReaction] = useState<ReactionType | null>(item.myReaction);
  const [counts, setCounts] = useState(item.reactionCounts);
  // The feed refreshes everyone's reactions now and then (see UpdatesFeed).
  useEffect(() => {
    setCounts(item.reactionCounts);
    setMyReaction(item.myReaction);
  }, [item.reactionCounts, item.myReaction]);
  const inApp = isNativeShell();
  const [showWho, setShowWho] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [showComments, setShowComments] = useState(false);
  const [commentCount, setCommentCount] = useState(item.commentCount);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [viewerAt, setViewerAt] = useState<number | null>(null);
  // Auto-translation — shows the translated text by default, with a
  // "Translated from X / Show original" toggle; see TranslationNote.
  const [showOriginal, setShowOriginal] = useState(false);
  // Reporting a post that does not follow Christian standards.
  const [reporting, setReporting] = useState(false);
  const [reportKind, setReportKind] = useState<ReportKind>('IMMORAL');
  const [reportNote, setReportNote] = useState('');
  const [reportSending, setReportSending] = useState(false);
  const [reportDone, setReportDone] = useState(false);
  const canReport = myPersonId !== null && item.author.personId !== myPersonId;
  // Editing your own post (from the ⋯ menu). The text shown follows the last save.
  const [body, setBody] = useState(item.body);
  const [editedAt, setEditedAt] = useState(item.editedAt ?? null);
  useEffect(() => {
    setBody(item.body);
    setEditedAt(item.editedAt ?? null);
  }, [item.body, item.editedAt]);
  const [editing, setEditing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  // The old translation no longer matches once the text changed here; a fresh one comes with the next load.
  const translation = body === item.body ? item.translation : null;

  const totalReactions = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);
  const topReactions = [...REACTIONS].filter((r) => (counts[r.type] ?? 0) > 0).sort((a, b) => (counts[b.type] ?? 0) - (counts[a.type] ?? 0)).slice(0, 3);
  // Shared by link (with the member's own link): only the central admin's posts for everyone, as before.
  const shareable = !item.canEdit && item.author.badge === 'NATIONAL_COORDINATOR' && item.audience !== 'FRIENDS';
  const displayBody = translation && !showOriginal ? translation.translatedBody : body;
  const isLong = displayBody.length > LONG_POST_CHARS || displayBody.split('\n').length > 7;

  async function react(type: ReactionType) {
    setPickerOpen(false);
    setError(null);
    const previous = myReaction;
    const next = previous === type ? null : type;
    // Update the screen straight away; undo if the server says no.
    const adjusted = { ...counts };
    if (previous) adjusted[previous] = Math.max(0, (adjusted[previous] ?? 1) - 1);
    if (next) adjusted[next] = (adjusted[next] ?? 0) + 1;
    for (const k of Object.keys(adjusted) as ReactionType[]) if (!adjusted[k]) delete adjusted[k];
    setCounts(adjusted);
    setMyReaction(next);
    try {
      type Fresh = { reactionCounts?: UpdateItem['reactionCounts']; myReaction?: ReactionType | null };
      const res = next ? await api.put<Fresh>(`/api/updates/${item.id}/reaction`, { type: next }) : await api.delete<Fresh>(`/api/updates/${item.id}/reaction`);
      // Everyone's reactions, including those that came in meanwhile.
      if (res?.reactionCounts) {
        setCounts(res.reactionCounts);
        setMyReaction(res.myReaction ?? null);
      }
    } catch {
      setCounts(counts);
      setMyReaction(previous);
      setError(t('updates.react_failed'));
    }
  }

  async function sendReport(e: React.FormEvent) {
    e.preventDefault();
    if (reportSending) return;
    setReportSending(true);
    setError(null);
    try {
      // The reviewer (a leader or the central admin) reads this in English.
      const reason = `${REPORT_KINDS[reportKind]}${reportNote.trim() ? `: ${reportNote.trim()}` : ''}`;
      await api.post('/api/member/reports', { personId: item.author.personId, targetType: 'UPDATE_POST', targetId: item.id, reason });
      setReportDone(true);
      setReporting(false);
      setReportNote('');
    } catch {
      setError(t('updates.report_failed'));
    } finally {
      setReportSending(false);
    }
  }

  function startEdit() {
    setDraft(body);
    setError(null);
    setEditing(true);
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await api.patch<{ body: string; editedAt: string | null }>(`/api/updates/${item.id}`, { body: draft });
      setBody(res.body);
      setEditedAt(res.editedAt);
      setEditing(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('updates.edit_failed'));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!window.confirm(t('updates.confirm_delete_post') ?? '')) return;
    try {
      await api.delete(`/api/updates/${item.id}`);
      onDeleted(item.id);
    } catch {
      setError(t('updates.delete_failed'));
    }
  }

  const mine = REACTIONS.find((r) => r.type === myReaction);
  // On the Home feed a post's pictures come first, so they are always in view.
  const photosFirst = wall && item.photos.length > 0;
  // About three lines of words: anything longer gets "See more" under a post with pictures.
  const longForPhoto = displayBody.length > 160 || displayBody.split('\n').length > 3;

  return (
    <article
      className={wall ? 'bg-white shadow-sm sm:rounded-xl' : 'card overflow-hidden p-0 sm:p-0'}
      aria-label={t('updates.post_by', { name: item.author.name }) ?? ''}
    >
      {showWho && (
        <ReactionsSheet
          load={() => api.get<ReactorList>(`/api/updates/${item.id}/reactions`)}
          emojiOf={EMOJI_OF}
          onRemoveMine={myReaction ? () => void react(myReaction) : undefined}
          onClose={() => setShowWho(false)}
        />
      )}
      <header className="flex items-center gap-2.5 px-3.5 py-2.5">
        <Avatar name={item.author.name} photoUrl={item.author.photoUrl} size={34} personId={linkAuthors ? item.author.personId : null} />
        <div className="min-w-0 flex-1">
          {linkAuthors ? (
            <Link to={`/member/people/${item.author.personId}`} className="block truncate text-[14px] font-bold text-slate-900 hover:underline">
              {item.author.name}
              <CoordinatorBadge badge={item.author.badge} />
            </Link>
          ) : (
            <p className="truncate text-[14px] font-bold text-slate-900">
              {item.author.name}
              <CoordinatorBadge badge={item.author.badge} />
            </p>
          )}
          <p className="text-[11.5px] text-slate-500" title={formatWhen(item.createdAt, i18n.language)}>
            {relativeWhen(item.createdAt, t, i18n.language)} ·{' '}
            {editedAt && <span data-testid="post-edited">{t('updates.edited')} · </span>}
            {item.audience === 'FRIENDS' ? <span title={t('updates.friends_only_title') ?? ''} aria-label={t('updates.friends_only_title') ?? ''}>👥</span> : '🌍'}
          </p>
        </div>
        {!inApp && canReport && !reportDone && (
          <button
            type="button"
            className="rounded-full p-2 text-slate-500 hover:bg-slate-100"
            aria-label={t('updates.report') ?? ''}
            title={t('updates.report') ?? ''}
            onClick={() => setReporting((v) => !v)}
          >
            ⚑
          </button>
        )}
        {!inApp && item.canDelete && (
          <button type="button" className="rounded-full p-2 text-slate-500 hover:bg-slate-100" aria-label={t('updates.delete') ?? ''} title={t('updates.delete') ?? ''} onClick={remove}>
            🗑
          </button>
        )}
        {(inApp || item.canEdit) && !editing && (
          <PostMenu
            items={[
              // In the phone app reporting and deleting are here too (on the website they have their own small buttons).
              ...(inApp && canReport && !reportDone ? [{ label: `⚑ ${t('updates.report')}`, onSelect: () => setReporting(true) }] : []),
              ...(item.canEdit ? [{ label: `✏️ ${t('updates.edit')}`, onSelect: startEdit }] : []),
              // The National Coordinator can share their own posts (open to everyone) by link, to bring people in from WhatsApp.
              ...(item.canEdit && item.author.badge === 'NATIONAL_COORDINATOR' && item.audience !== 'FRIENDS' ? [{ label: `🔗 ${t('shareLink.button')}`, onSelect: () => setSharing(true) }] : []),
              ...(inApp && item.canDelete ? [{ label: `🗑 ${t('updates.delete')}`, onSelect: () => void remove(), danger: true }] : []),
            ]}
            testId="post-menu"
          />
        )}
      </header>
      {sharing && <ShareByLinkSheet kind="update" id={item.id} title={item.body.split('\n').find((l) => l.trim())?.slice(0, 90) ?? ''} teaser={{ en: item.body, fr: item.body }} base={SHARE_BASE_MEMBER} onClose={() => setSharing(false)} />}

      {reportDone && (
        <p className="mx-4 mt-2 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800" role="status">
          {t('updates.report_sent')}
        </p>
      )}
      {reporting && (
        <form onSubmit={sendReport} className="mx-4 mt-2 space-y-2 rounded-lg border border-slate-200 p-3" data-testid="report-form">
          <p className="text-sm font-semibold text-slate-800">{t('updates.report_title')}</p>
          <p className="text-xs text-slate-600">{t('updates.report_help')}</p>
          {(Object.keys(REPORT_KINDS) as ReportKind[]).map((k) => (
            <label key={k} className="flex items-center gap-2 text-sm text-slate-800">
              <input type="radio" name={`report-${item.id}`} checked={reportKind === k} onChange={() => setReportKind(k)} />
              {t(`updates.report_kind_${k}`)}
            </label>
          ))}
          <textarea className="input min-h-[4rem]" placeholder={t('updates.report_note_placeholder') ?? ''} aria-label={t('updates.report_note_placeholder') ?? ''} value={reportNote} onChange={(e) => setReportNote(e.target.value)} maxLength={800} />
          <div className="flex gap-2">
            <button type="submit" className="btn-primary" disabled={reportSending}>
              {reportSending ? t('updates.report_sending') : t('updates.report_send')}
            </button>
            <button type="button" className="btn-secondary" onClick={() => setReporting(false)}>
              {t('updates.report_cancel')}
            </button>
          </div>
        </form>
      )}

      {editing && (
        <form onSubmit={saveEdit} className="space-y-2 px-4 pt-2" data-testid="post-edit-form">
          <textarea
            className="input min-h-[6rem]"
            aria-label={t('updates.edit_label') ?? ''}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={MAX_POST_CHARS}
            autoFocus
          />
          <div className="flex gap-2">
            <button type="submit" className="btn-primary" disabled={saving || draft.trim() === body.trim()}>
              {saving ? t('updates.saving') : t('updates.save_edit')}
            </button>
            <button type="button" className="btn-secondary" onClick={() => setEditing(false)}>
              {t('updates.cancel_edit')}
            </button>
          </div>
        </form>
      )}

      {/* Home: magazine style, the pictures first, right under the name, then the words. */}
      {item.photos.length > 0 && photosFirst && !editing && <PhotoLayout photos={item.photos} onOpen={setViewerAt} />}
      {body && !editing && (
        <div className="px-3.5 pt-2">
          <RichText className={`whitespace-pre-wrap break-words text-[15px] leading-relaxed text-slate-900 ${!expanded && photosFirst ? 'line-clamp-3' : isLong && !expanded ? 'line-clamp-6' : ''}`} text={displayBody} headings comfort />
          <LinkPreviewCard text={displayBody} />
          {(isLong || (photosFirst && longForPhoto)) && (
            <button type="button" className="text-sm font-semibold text-slate-500 hover:underline" onClick={() => setExpanded((v) => !v)}>
              {expanded ? t('updates.see_less') : t('updates.see_more')}
            </button>
          )}
          {translation && (
            <TranslationNote sourceLanguage={translation.sourceLanguage} showingOriginal={showOriginal} onToggle={() => setShowOriginal((v) => !v)} />
          )}
        </div>
      )}

      {item.voice && !editing && (
        <div className="px-3.5 pt-2">
          <VoiceClip url={item.voice.url} durationMs={item.voice.durationMs} />
        </div>
      )}

      {item.photos.length > 0 && !photosFirst && (
        <div className="mt-3">
          <PhotoLayout photos={item.photos} onOpen={setViewerAt} />
        </div>
      )}

      {item.youtubeVideoId && (
        <div className="mt-3 px-4">
          <YoutubeEmbed videoId={item.youtubeVideoId} />
        </div>
      )}

      {(totalReactions > 0 || commentCount > 0) && (
        <div className="flex items-center justify-between px-3.5 pt-2.5 text-[13px] text-slate-500">
          {totalReactions > 0 ? (
            <button type="button" className="flex items-center gap-1.5 hover:underline" aria-label={t('reactions.who_reacted', { count: totalReactions }) ?? ''} onClick={() => setShowWho(true)}>
              {/* Small round bubbles of the reactions given, the most common first. */}
              <span className="flex" aria-hidden="true">
                {topReactions.map((r, i) => (
                  <span key={r.type} className={`flex h-5 w-5 items-center justify-center rounded-full border-2 border-white text-[11px] ${BUBBLE_BG[r.type]} ${i > 0 ? '-ml-1.5' : ''}`}>
                    {r.emoji}
                  </span>
                ))}
              </span>
              <span>{totalReactions}</span>
            </button>
          ) : (
            <span />
          )}
          {commentCount > 0 ? (
            <button type="button" className="hover:underline" onClick={() => setShowComments(true)}>
              {t('updates.comment_count', { count: commentCount })}
            </button>
          ) : (
            <span />
          )}
        </div>
      )}

      <div className="relative mx-2 mt-2 flex border-t border-slate-100 py-0.5">
        {canReact && (
          <button
            type="button"
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-[13.5px] font-semibold hover:bg-slate-50 ${myReaction ? 'text-brand-700' : 'text-slate-600'}`}
            onClick={() => setPickerOpen((v) => !v)}
            aria-expanded={pickerOpen}
          >
            {mine ? (
              <>
                <span aria-hidden="true">{mine.emoji}</span> {t(`updates.reaction_${mine.type.toLowerCase()}`)}
              </>
            ) : (
              <>
                <LineIcon d={ICON_LIKE} /> {t('updates.react')}
              </>
            )}
          </button>
        )}
        <button type="button" className="flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-[13.5px] font-semibold text-slate-600 hover:bg-slate-50" onClick={() => setShowComments((v) => !v)}>
          <LineIcon d={ICON_COMMENT} /> {t('updates.comments')}
        </button>
        {shareable && (
          <MemberShareButton
            kind="update"
            id={item.id}
            title={item.body.split('\n').find((l) => l.trim())?.slice(0, 90) ?? ''}
            teaser={{ en: item.body, fr: item.body }}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-[13.5px] font-semibold text-slate-600 hover:bg-slate-50"
          />
        )}
        {pickerOpen && (
          <div role="menu" className="absolute bottom-full left-0 z-10 mb-1 flex gap-1 rounded-full border border-slate-200 bg-white px-2 py-1 shadow-lg">
            {REACTIONS.map((r) => (
              <button
                key={r.type}
                type="button"
                role="menuitem"
                className={`rounded-full px-1.5 text-2xl transition-transform hover:scale-125 ${myReaction === r.type ? 'bg-brand-100' : ''}`}
                aria-label={t(`updates.reaction_${r.type.toLowerCase()}`) ?? ''}
                onClick={() => react(r.type)}
              >
                {r.emoji}
              </button>
            ))}
          </div>
        )}
      </div>

      {showComments &&
        (inApp ? (
          <CommentsSheet title={commentCount > 0 ? t('updates.comment_count', { count: commentCount }) : t('updates.comments')} onClose={() => setShowComments(false)}>
            <CommentThread postId={item.id} canComment={canReact} onCountChange={setCommentCount} docked />
          </CommentsSheet>
        ) : (
          <div className="px-4 pb-3">
            <CommentThread postId={item.id} canComment={canReact} onCountChange={setCommentCount} />
          </div>
        ))}
      {/* The newest comment under the post, then "View all comments" (opens the full thread here). */}
      {(inApp || !showComments) && item.latestComment && (
        <div className="px-3.5 pb-3 pt-1" data-testid="latest-comment">
          <div className="flex gap-2">
            <Avatar name={item.latestComment.author.name} photoUrl={item.latestComment.author.photoUrl} size={30} personId={item.latestComment.author.personId} />
            <button type="button" onClick={() => setShowComments(true)} className="min-w-0 rounded-2xl bg-slate-100 px-3 py-1.5 text-left">
              <span className="block truncate text-[12.5px] font-bold text-slate-900">{item.latestComment.author.name}</span>
              <span className="line-clamp-2 block break-words text-[13.5px] text-slate-800">{item.latestComment.body || (item.latestComment.hasVoice ? `🎤 ${t('voiceAttach.voice_message')}` : '')}</span>
            </button>
          </div>
          {commentCount > 1 && (
            <button type="button" onClick={() => setShowComments(true)} className="ml-[38px] mt-1 text-[13px] font-bold text-slate-500 hover:underline">
              {t('updates.view_all_comments', { count: commentCount })}
            </button>
          )}
        </div>
      )}
      {error && <p className="px-4 pb-3 text-sm text-red-700">{error}</p>}
      {viewerAt !== null && <PhotoViewer photos={item.photos} start={viewerAt} onClose={() => setViewerAt(null)} />}
    </article>
  );
}

// ---------------------------------------------------------------- Feed

const NEW_POSTS_CHECK_MS = 2 * 60 * 1000;

export function UpdatesFeed({
  authorPersonId,
  showComposer = true,
  composer = 'inline',
  friendsOnly = false,
  linkAuthors = false,
  wall = false,
}: {
  authorPersonId?: string;
  showComposer?: boolean;
  /** "launcher": a slim bar that opens the "Create a post" panel (Home); "inline": the full writing box. */
  composer?: 'inline' | 'launcher';
  /** Only posts from the viewer's friends (and the viewer). */
  friendsOnly?: boolean;
  /** Make author names open their profile (member pages only). */
  linkAuthors?: boolean;
  /** Facebook-style wall look: edge-to-edge white posts on a grey page. */
  wall?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [data, setData] = useState<FeedResponse | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newer, setNewer] = useState<FeedResponse | null>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const dataRef = useRef<FeedResponse | null>(null);
  dataRef.current = data;
  const newerRef = useRef<FeedResponse | null>(null);
  newerRef.current = newer;

  const query = [
    authorPersonId ? `authorPersonId=${encodeURIComponent(authorPersonId)}` : '',
    friendsOnly ? 'friends=true' : '',
  ]
    .filter(Boolean)
    .join('&');

  function load() {
    setError(null);
    setNewer(null);
    // The posts already on the phone show at once; the fresh ones take their place when they come (older pages already scrolled to stay).
    let first = true;
    getSavedFirst<FeedResponse>(`/api/updates${query ? `?${query}` : ''}`, (fresh) => {
      const again = !first;
      first = false;
      setError(null);
      setData((prev) => {
        if (!again || !prev || prev.items.length <= fresh.items.length || fresh.items.length === 0) return fresh;
        const oldest = fresh.items[fresh.items.length - 1].createdAt;
        return { ...prev, viewer: fresh.viewer, items: [...fresh.items, ...prev.items.filter((p) => p.createdAt < oldest)] };
      });
    }).catch(() => setError(t('updates.load_failed')));
  }
  // Also again when the app's language is switched: translations follow it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [authorPersonId, friendsOnly, i18n.language]);

  // Everyone's reactions add up without reloading: every 30 seconds while
  // the page is on screen, the latest counts for the posts already shown.
  useEffect(() => {
    const timer = window.setInterval(async () => {
      const current = dataRef.current;
      if (!current || current.items.length === 0 || document.visibilityState !== 'visible') return;
      const ids = current.items.slice(0, 40).map((i) => i.id);
      try {
        const res = await api.get<{ items: Record<string, { reactionCounts: UpdateItem['reactionCounts']; myReaction: ReactionType | null }> }>(
          `/api/updates/reaction-counts?ids=${ids.join(',')}`,
        );
        setData((prev) =>
          prev
            ? {
                ...prev,
                items: prev.items.map((i) => {
                  const fresh = res.items[i.id];
                  if (!fresh || (JSON.stringify(fresh.reactionCounts) === JSON.stringify(i.reactionCounts) && fresh.myReaction === i.myReaction)) return i;
                  return { ...i, reactionCounts: fresh.reactionCounts, myReaction: fresh.myReaction };
                }),
              }
            : prev,
        );
      } catch {
        // Next time.
      }
    }, REFRESH_REACTIONS_MS);
    return () => window.clearInterval(timer);
  }, []);

  async function loadMore() {
    const current = dataRef.current;
    if (!current?.nextBefore || loadingMore) return;
    setLoadingMore(true);
    try {
      const more = await api.get<FeedResponse>(
        `/api/updates?before=${encodeURIComponent(current.nextBefore)}${query ? `&${query}` : ''}`,
      );
      setData((prev) => (prev ? { ...more, items: [...prev.items, ...more.items.filter((m) => !prev.items.some((p) => p.id === m.id))] } : more));
    } catch {
      setError(t('updates.load_failed'));
    } finally {
      setLoadingMore(false);
    }
  }

  // Keep scrolling: older posts load by themselves near the bottom.
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !data?.nextBefore || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) void loadMore();
    }, { rootMargin: '600px' });
    obs.observe(el);
    return () => obs.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.nextBefore, loadingMore]);

  // Every couple of minutes, quietly ask for just the newest post (very
  // little data); if it's new, offer a "New posts" button that loads them.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible' || !dataRef.current || newerRef.current) return;
      api
        .get<FeedResponse>(`/api/updates?limit=1${query ? `&${query}` : ''}`)
        .then((res) => {
          const known = new Set(dataRef.current?.items.map((i) => i.id) ?? []);
          if (res.items.some((i) => !known.has(i.id))) setNewer(res);
        })
        .catch(() => {});
    }, NEW_POSTS_CHECK_MS);
    return () => window.clearInterval(timer);
  }, [query]);

  function showNewer() {
    if (!newer) return;
    setNewer(null);
    load();
    window.scrollTo?.({ top: 0, behavior: 'smooth' });
  }

  function removeLocally(id: string) {
    setData((prev) => (prev ? { ...prev, items: prev.items.filter((i) => i.id !== id) } : prev));
  }

  return (
    <div className={wall ? 'space-y-2 sm:space-y-4' : 'space-y-4'}>
      {newer && (
        <div className="sticky top-16 z-20 flex justify-center">
          <button type="button" onClick={showNewer} className="rounded-full bg-brand-600 px-4 py-2 text-sm font-semibold text-white shadow-lg">
            ↑ {t('updates.new_posts')}
          </button>
        </div>
      )}
      {showComposer && data?.viewer.canPost && (composer === 'launcher' ? <ComposerLauncher onPosted={load} /> : <Composer onPosted={load} wall={wall} />)}
      {showComposer && <WaitingPosts onSent={load} wall={wall} />}
      {error && <p className="px-4 text-sm text-red-700">{error}</p>}
      {!data && !error && <p className="py-6 text-center text-slate-400">{t('updates.loading')}</p>}
      {data && data.items.length === 0 && <p className="py-6 text-center text-slate-500">{t('updates.empty')}</p>}
      {data?.items.map((item) => (
        <PostCard key={item.id} item={item} canReact={data.viewer.canPost} myPersonId={data.viewer.personId} onDeleted={removeLocally} linkAuthors={linkAuthors} wall={wall} />
      ))}
      <div ref={sentinel} aria-hidden />
      {data?.nextBefore && (
        <button type="button" className="btn-secondary mx-auto block" onClick={() => void loadMore()} disabled={loadingMore}>
          {loadingMore ? t('updates.loading') : t('updates.load_more')}
        </button>
      )}
      {data && !data.nextBefore && data.items.length > 3 && <p className="py-4 text-center text-xs text-slate-400">{t('updates.all_caught_up')}</p>}
    </div>
  );
}
