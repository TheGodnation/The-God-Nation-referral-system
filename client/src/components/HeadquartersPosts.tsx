import { LinkPreviewCard } from './LinkPreviewCard';
import { ReactionsSheet, type ReactorList } from './ReactionsSheet';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../lib/api';
import { formatBytes } from '../lib/attachmentLimits';
import { HeadquartersFeedCard } from './HeadquartersFeedCard';
import { SocialEmbed } from './updates/SocialEmbed';
import { VoiceInputButton } from './VoiceInputButton';
import { Avatar } from './Avatar';
import { RichText } from '../lib/richText';

interface HeadquartersPostMediaInfo {
  id: string;
  mediaType: 'IMAGE' | 'VIDEO' | 'AUDIO' | 'PDF';
  originalFilename: string;
  byteSize: number;
}

interface HeadquartersPostAuthor {
  personId: string;
  name: string;
  photoUrl: string | null;
  title: string | null;
}

interface HeadquartersPostRow {
  id: string;
  titleEn: string;
  titleFr: string | null;
  bodyEn: string;
  bodyFr: string | null;
  publishedAt: string;
  editedAt?: string | null;
  networkWide: boolean;
  commentCount: number;
  reactionCount: number;
  viewerHasReacted: boolean;
  media: HeadquartersPostMediaInfo[];
  // Section 15: null means the plain institutional "Central Authority" voice.
  author: HeadquartersPostAuthor | null;
  voice?: 'CENTRAL_AUTHORITY' | 'COMMUNICATION_DEPARTMENT';
  embed?: import('./updates/SocialEmbed').SocialEmbedInfo | null;
}

interface CommentRow {
  id: string;
  authorName: string;
  isOwn: boolean;
  body: string;
  createdAt: string;
}

// Headquarters Network Posts & Shared Engagement — a shared authenticated
// recipient view, used identically by both the Member and Leader
// dashboards (same API, same display rules as Announcements.tsx). A
// structurally separate section, deliberately never merged into
// Announcements or the Community conversation feed — see
// server/src/lib/headquartersPosts.ts. Silent-hide when there is nothing
// to show, matching the established Announcements convention for an
// inapplicable section.
// variant="feed" (member Updates page) shows each post as a full post card
// with the start of the message and its photo; the default "list" keeps the
// compact list used on the dashboards.
export function HeadquartersPosts({ variant = 'list', openId }: { variant?: 'list' | 'feed'; /** A post to show first, already open (a shared link opened by a member). */ openId?: string | null } = {}) {
  const { t, i18n } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<HeadquartersPostRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<HeadquartersPostRow | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [comments, setComments] = useState<CommentRow[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentsError, setCommentsError] = useState<string | null>(null);
  const [commentsHasMore, setCommentsHasMore] = useState(false);
  const [commentDraft, setCommentDraft] = useState('');
  const [commentSubmitting, setCommentSubmitting] = useState(false);
  const [reacting, setReacting] = useState(false);
  const [showWho, setShowWho] = useState(false);

  // Media Phase 2 — a fresh, short-lived signed URL is fetched for each of
  // the post's (up to MAX_HEADQUARTERS_POST_MEDIA) media items once per
  // post-open (never persisted, never reused across posts), exactly like
  // CommunityConversation.tsx's own openAttachment pattern. A failed fetch
  // for one item never blocks the others or the already-loaded post
  // text/comments/reactions above.
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({});
  const [mediaLoading, setMediaLoading] = useState(false);
  const [mediaErrorIds, setMediaErrorIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    api
      .get<{ items: HeadquartersPostRow[] }>('/api/me/headquarters-posts')
      .then(async (res) => {
        let list = res.items;
        // A shared post opened by a member: it comes first, open, even when it is older than the first page of posts.
        if (openId) {
          const found = list.find((p) => p.id === openId) ?? (await api.get<HeadquartersPostRow>(`/api/me/headquarters-posts/${openId}`).catch(() => null));
          if (found) list = [found, ...list.filter((p) => p.id !== openId)];
        }
        setItems(list);
        setLoading(false);
        if (openId && list[0]?.id === openId) {
          openPost(openId);
          window.setTimeout(() => document.getElementById(`hq-post-${openId}`)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }), 50);
        }
      })
      .catch(() => {
        setError(t('headquartersPosts.load_failed'));
        setLoading(false);
      });
  }, []);

  function loadComments(id: string, before?: string) {
    setCommentsLoading(true);
    setCommentsError(null);
    const query = before ? `?before=${encodeURIComponent(before)}` : '';
    api
      .get<{ items: CommentRow[]; hasMore: boolean }>(`/api/me/headquarters-posts/${id}/comments${query}`)
      .then((res) => {
        setComments((prev) => (before ? [...res.items, ...prev] : res.items));
        setCommentsHasMore(res.hasMore);
        setCommentsLoading(false);
      })
      .catch(() => {
        setCommentsError(t('headquartersPosts.comments_load_failed'));
        setCommentsLoading(false);
      });
  }

  function openPost(id: string) {
    setSelectedId(id);
    setDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    setComments([]);
    setCommentDraft('');
    setMediaUrls({});
    setMediaErrorIds({});
    api
      .get<HeadquartersPostRow>(`/api/me/headquarters-posts/${id}`)
      .then((res) => {
        setDetail(res);
        setDetailLoading(false);
        // The feed card loads its own comment thread (with likes and replies).
        if (variant !== 'feed') loadComments(id);
        if (res.media.length > 0) {
          setMediaLoading(true);
          Promise.allSettled(
            res.media.map((m) =>
              api
                .get<{ url: string }>(`/api/me/headquarters-posts/${id}/media/${m.id}/download-url`)
                .then((mediaRes) => ({ id: m.id, url: mediaRes.url }))
                .catch(() => {
                  throw m.id;
                }),
            ),
          ).then((results) => {
            const urls: Record<string, string> = {};
            const errors: Record<string, boolean> = {};
            for (const r of results) {
              if (r.status === 'fulfilled') urls[r.value.id] = r.value.url;
              else errors[r.reason as string] = true;
            }
            setMediaUrls(urls);
            setMediaErrorIds(errors);
            setMediaLoading(false);
          });
        }
      })
      .catch(() => {
        setDetailError(t('headquartersPosts.load_failed'));
        setDetailLoading(false);
      });
  }

  function closePost() {
    setSelectedId(null);
    setDetail(null);
    setDetailError(null);
    setComments([]);
    setMediaUrls({});
    setMediaErrorIds({});
  }

  async function submitComment() {
    if (!selectedId || !commentDraft.trim()) return;
    setCommentSubmitting(true);
    setCommentsError(null);
    try {
      const created = await api.post<CommentRow>(`/api/me/headquarters-posts/${selectedId}/comments`, { body: commentDraft.trim() });
      setComments((prev) => [...prev, created]);
      setCommentDraft('');
      setDetail((prev) => (prev ? { ...prev, commentCount: prev.commentCount + 1 } : prev));
      setItems((prev) => prev.map((i) => (i.id === selectedId ? { ...i, commentCount: i.commentCount + 1 } : i)));
    } catch (err) {
      setCommentsError(err instanceof ApiError ? err.message : t('headquartersPosts.comment_failed'));
    } finally {
      setCommentSubmitting(false);
    }
  }

  async function toggleReaction() {
    if (!selectedId || !detail) return;
    setReacting(true);
    try {
      const method = detail.viewerHasReacted ? 'delete' : 'post';
      const res = await api[method]<{ viewerHasReacted: boolean; reactionCount: number }>(
        `/api/me/headquarters-posts/${selectedId}/reaction`,
      );
      setDetail((prev) => (prev ? { ...prev, viewerHasReacted: res.viewerHasReacted, reactionCount: res.reactionCount } : prev));
      setItems((prev) =>
        prev.map((i) =>
          i.id === selectedId ? { ...i, viewerHasReacted: res.viewerHasReacted, reactionCount: res.reactionCount } : i,
        ),
      );
    } catch {
      // Best-effort: a failed reaction toggle never affects the already
      // -rendered detail content.
    } finally {
      setReacting(false);
    }
  }

  if (loading) return null;
  if (!error && items.length === 0) return null;

  const isFr = i18n.language.startsWith('fr');

  if (variant === 'feed') {
    // A placeholder the size of a post while it loads, so what sits below
    // (Everyone / Friends) stays put instead of jumping down when it arrives.
    if (loading) return <div aria-hidden className="h-64 animate-pulse bg-white shadow-sm sm:rounded-xl" />;
    if (error) return <p className="px-4 text-sm text-red-700 sm:px-0">{error}</p>;
    return (
      <section className="space-y-2 sm:space-y-4" aria-label={t('headquartersPosts.title') ?? ''}>
        {items.map((i) => (
          <div key={i.id} id={`hq-post-${i.id}`} className="scroll-mt-16">
          <HeadquartersFeedCard
            item={i}
            expanded={selectedId === i.id}
            detail={selectedId === i.id ? detail : null}
            detailLoading={selectedId === i.id && detailLoading}
            detailError={selectedId === i.id ? detailError : null}
            comments={selectedId === i.id ? comments : []}
            commentsLoading={commentsLoading}
            commentsError={commentsError}
            commentsHasMore={commentsHasMore}
            commentDraft={selectedId === i.id ? commentDraft : ''}
            commentSubmitting={commentSubmitting}
            mediaUrls={mediaUrls}
            mediaLoading={mediaLoading}
            mediaErrorIds={mediaErrorIds}
            onOpen={() => openPost(i.id)}
            onCollapse={closePost}
            onLoadEarlierComments={() => comments[0] && loadComments(i.id, comments[0].id)}
            onCommentDraftChange={setCommentDraft}
            onSubmitComment={submitComment}
            onEdited={(changes) => {
              setItems((prev) => prev.map((x) => (x.id === i.id ? { ...x, ...changes } : x)));
              setDetail((prev) => (prev && prev.id === i.id ? { ...prev, ...changes } : prev));
            }}
            onCommentCountChange={(n) => setItems((prev) => prev.map((x) => (x.id === i.id && x.commentCount !== n ? { ...x, commentCount: n } : x)))}
            onReactionChange={(r) =>
              setItems((prev) =>
                prev.map((x) => (x.id === i.id ? { ...x, viewerHasReacted: r.viewerHasReacted, reactionCount: r.reactionCount, reactionCounts: r.reactionCounts, myReaction: r.myReaction } : x)),
              )
            }
          />
          </div>
        ))}
      </section>
    );
  }

  if (selectedId) {
    return (
      <div className="card mt-6">
        <button className="mb-4 text-sm text-brand-700 hover:underline" onClick={closePost}>
          {t('headquartersPosts.back_to_list')}
        </button>
        {detailLoading && <p className="text-sm text-slate-400">{t('headquartersPosts.loading')}</p>}
        {detailError && <p className="text-sm text-red-700">{detailError}</p>}
        {detail && (
          <>
            <p className="mb-1 text-xs font-medium text-brand-700">
              {t(detail.networkWide ? 'headquartersPosts.source_network_wide' : 'headquartersPosts.source_targeted')}
            </p>
            {detail.author && (
              <div className="mb-3 flex items-center gap-2">
                <Avatar name={detail.author.name} photoUrl={detail.author.photoUrl} size={36} personId={detail.author.personId} />
                <div>
                  <p className="text-sm font-medium text-brand-900">{detail.author.name}</p>
                  {detail.author.title && <p className="text-xs text-slate-500">{detail.author.title}</p>}
                </div>
              </div>
            )}
            <h2 className="mb-1 font-semibold text-brand-900">{isFr ? detail.titleFr || detail.titleEn : detail.titleEn}</h2>
            <p className="mb-3 text-xs text-slate-400">
              {new Date(detail.publishedAt).toLocaleDateString()}
              {detail.editedAt ? ` · ${t('headquartersPosts.edited')}` : ''}
            </p>
            <RichText className="whitespace-pre-wrap text-sm text-slate-700" text={isFr ? detail.bodyFr || detail.bodyEn : detail.bodyEn} headings comfort />
            {detail.embed && (
              <div className="mb-3 mt-2">
                <SocialEmbed embed={detail.embed} />
              </div>
            )}

            {detail.media.length > 0 && (
              <div className="mt-4 space-y-3">
                {mediaLoading && <p className="text-sm text-slate-400">{t('headquartersPosts.media_loading')}</p>}
                {detail.media.map((m) => {
                  const url = mediaUrls[m.id];
                  const failed = mediaErrorIds[m.id];
                  return (
                    <div key={m.id}>
                      {failed && <p className="text-sm text-red-700">{t('headquartersPosts.media_load_failed')}</p>}
                      {url && m.mediaType === 'IMAGE' && (
                        <img src={url} alt={t('headquartersPosts.media_image_alt') ?? ''} className="max-h-96 w-full rounded-lg object-contain" />
                      )}
                      {url && m.mediaType === 'VIDEO' && (
                        // eslint-disable-next-line jsx-a11y/media-has-caption
                        <video src={url} controls className="w-full rounded-lg" />
                      )}
                      {url && m.mediaType === 'AUDIO' && <audio src={url} controls className="w-full" />}
                      {url && m.mediaType === 'PDF' && (
                        <a href={url} target="_blank" rel="noreferrer" className="btn-secondary inline-block px-4 py-2 text-sm">
                          {t('headquartersPosts.media_pdf_open', { filename: m.originalFilename })}
                        </a>
                      )}
                      {!mediaLoading && !url && !failed && (
                        <p className="text-xs text-slate-400">
                          {m.originalFilename} · {formatBytes(m.byteSize)}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="mt-4 flex items-center gap-3 border-t border-slate-100 pt-3">
              <button
                type="button"
                className={detail.viewerHasReacted ? 'btn-primary px-3 py-1.5 text-sm' : 'btn-secondary px-3 py-1.5 text-sm'}
                disabled={reacting}
                onClick={toggleReaction}
              >
                {t(detail.viewerHasReacted ? 'headquartersPosts.reacted_button' : 'headquartersPosts.react_button')}
              </button>
              {detail.reactionCount > 0 ? (
                <button type="button" className="text-xs text-slate-500 underline" onClick={() => setShowWho(true)}>
                  {t('headquartersPosts.reaction_count', { count: detail.reactionCount })}
                </button>
              ) : (
                <span className="text-xs text-slate-400">{t('headquartersPosts.reaction_count', { count: detail.reactionCount })}</span>
              )}
              {showWho && (
                <ReactionsSheet
                  load={() => api.get<ReactorList>(`/api/me/headquarters-posts/${detail.id}/reactions`)}
                  emojiOf={() => '👍'}
                  onRemoveMine={detail.viewerHasReacted ? () => void toggleReaction() : undefined}
                  onClose={() => setShowWho(false)}
                />
              )}
            </div>

            <div className="mt-4 border-t border-slate-100 pt-3">
              <h3 className="mb-2 text-sm font-semibold text-brand-900">{t('headquartersPosts.comments_title')}</h3>
              {commentsHasMore && (
                <button
                  type="button"
                  className="mb-2 text-xs text-brand-700 hover:underline"
                  disabled={commentsLoading}
                  onClick={() => selectedId && comments[0] && loadComments(selectedId, comments[0].id)}
                >
                  {t('headquartersPosts.load_earlier_comments')}
                </button>
              )}
              {commentsError && <p className="mb-2 text-sm text-red-700">{commentsError}</p>}
              {comments.length === 0 && !commentsLoading && (
                <p className="mb-2 text-xs text-slate-400">{t('headquartersPosts.no_comments')}</p>
              )}
              <ul className="mb-3 space-y-2">
                {comments.map((c) => (
                  <li key={c.id} className="border-b border-slate-50 pb-2 text-sm">
                    <p className="text-xs font-medium text-brand-700">{c.authorName}</p>
                    <RichText className="whitespace-pre-wrap text-slate-700" text={c.body} />
                    <LinkPreviewCard text={c.body} />
                  </li>
                ))}
              </ul>
              <div className="flex flex-col gap-2 sm:flex-row">
                <textarea
                  className="input"
                  rows={2}
                  placeholder={t('headquartersPosts.comment_placeholder') ?? ''}
                  value={commentDraft}
                  onChange={(e) => setCommentDraft(e.target.value)}
                />
                <VoiceInputButton onResult={(transcript) => setCommentDraft((prev) => (prev.trim() ? `${prev.trim()} ${transcript}` : transcript))} />
                <button
                  type="button"
                  className="btn-primary sm:w-40"
                  disabled={commentSubmitting || !commentDraft.trim()}
                  onClick={submitComment}
                >
                  {t('headquartersPosts.post_comment')}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="card mt-6">
      <h2 className="mb-3 font-semibold text-brand-900">{t('headquartersPosts.title')}</h2>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {!error && (
        <ul className="space-y-2">
          {items.map((i) => {
            const title = (isFr ? i.titleFr || i.titleEn : i.titleEn) || i.bodyEn.split('\n')[0]?.slice(0, 80) || t('headquartersPosts.shared_post');
            return (
              <li key={i.id} className="flex items-center justify-between gap-2 border-b border-slate-50 pb-2 text-sm">
                <div>
                  <p className="text-xs font-medium text-brand-700">
                    {t(i.networkWide ? 'headquartersPosts.source_network_wide' : 'headquartersPosts.source_targeted')}
                  </p>
                  <p className="font-semibold text-brand-900">{title}</p>
                  <span className="text-xs text-slate-400">{new Date(i.publishedAt).toLocaleDateString()}</span>
                </div>
                <button className="text-brand-700 hover:underline" onClick={() => openPost(i.id)}>
                  {t('headquartersPosts.read_more')}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
