import { appLanguage } from '../lib/appLanguage';
import { badgeOf, centralAdminAmong } from '../lib/centralAdmin';
import { reactorList } from '../lib/reactionList';
import { Router, type Request, type Response, type NextFunction } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireCsrf } from '../lib/csrf';
import { requireAuth, requireRole } from '../lib/auth';
import { recordAudit } from '../lib/audit';
import { asyncHandler } from '../lib/asyncHandler';
import { isStorageConfigured, createUploadUrl, createDownloadUrl, headObject } from '../lib/storage';
import { ATTACHMENT_MIME_LIMITS } from '../lib/attachmentPolicy';
import { profilePhotoPath } from '../lib/profilePhoto';
import {
  attachmentUploadAuthorizeLimiter,
  updatePostLimiter,
  updateCommentLimiter,
  updateReactionLimiter,
  communityMutationLimiter,
} from '../lib/rateLimit';
import {
  resolveUpdatesViewer,
  parseYoutubeVideoId,
  generateUpdatePhotoStorageKey,
  isStorageKeyForUpdatePhoto,
  MAX_PHOTOS_PER_UPDATE,
  MAX_UPDATE_BODY,
  MAX_COMMENT_BODY,
  UPDATES_PAGE_SIZE,
  REACTION_TYPES,
  type UpdatesViewer,
} from '../lib/updates';
import { getBlockedIds, getFriendIds } from '../lib/social';
import { resolveAuthorPersonId, AuthorToggleError, getAuthorDisplay } from '../lib/authorToggle';
import { notifyPostPublished, notifyPostLiked, notifyPostReplied } from '../lib/notifications';
import { isCentralAdminPerson } from '../lib/centralAdmin';
import { resolveHeadquartersPostAudiencePersonIds } from '../lib/headquartersPosts';
import { translateAndStoreUpdatePost } from '../lib/translation';

// ---------------------------------------------------------------------------
// /api/updates — the community-wide Updates feed (see UpdatePost schema).
// ---------------------------------------------------------------------------


/**
 * Which posts this viewer may see: everyone's "Everyone" posts, plus "Friends" posts only from the
 * viewer's own friends (and the viewer's own). Moderators (leaders, central admin) see all.
 * Returns null when nothing needs filtering.
 */
async function audienceWhere(viewer: UpdatesViewer): Promise<Prisma.UpdatePostWhereInput | null> {
  if (viewer.canModerate) return null;
  if (!viewer.personId) return { audience: 'EVERYONE' };
  const friends = await getFriendIds(viewer.personId);
  return { OR: [{ audience: 'EVERYONE' }, { authorPersonId: viewer.personId }, { authorPersonId: { in: friends } }] };
}

import { authorizeVoiceUpload, checkedVoice, redirectToVoice, voiceRefSchema, voiceView } from '../lib/voiceAttachment';
const router = Router();

declare global {
  namespace Express {
    interface Request {
      updatesViewer?: UpdatesViewer;
    }
  }
}

const PHOTO_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/** Any signed-in member, leader or admin. */
const requireViewer = asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
  const viewer = await resolveUpdatesViewer(req);
  if (!viewer) return res.status(401).json({ error: 'Please sign in.' });
  req.updatesViewer = viewer;
  next();
});

/** Viewer who has a Person identity (needed to post, comment or react). */
function requirePerson(req: Request, res: Response, next: NextFunction) {
  if (!req.updatesViewer?.personId) {
    return res.status(403).json({ error: 'Only members can do this.', code: 'MEMBERS_ONLY' });
  }
  next();
}

function deletedByFields(viewer: UpdatesViewer) {
  // Record the admin account when an admin acted; otherwise the person.
  return viewer.isAdmin && viewer.userId
    ? { deletedByUserId: viewer.userId, deletedByPersonId: null }
    : { deletedByPersonId: viewer.personId, deletedByUserId: null };
}

// ----------------------------- Live slot -----------------------------------

router.get('/live', requireViewer, asyncHandler(async (_req, res) => {
  const s = await prisma.settings.findUnique({
    where: { id: 'singleton' },
    select: { liveYoutubeVideoId: true, liveTitle: true, liveStartedAt: true, liveAuthorPersonId: true },
  });
  if (!s?.liveYoutubeVideoId) return res.json({ live: null });
  const author = await getAuthorDisplay(s.liveAuthorPersonId);
  res.json({ live: { youtubeVideoId: s.liveYoutubeVideoId, title: s.liveTitle, startedAt: s.liveStartedAt, author } });
}));

const liveSchema = z.object({
  youtubeUrl: z.string().trim().min(1).max(500),
  title: z.string().trim().max(200).optional(),
  postAsSelf: z.boolean().optional(),
});

// PUT /api/updates/live — central admin only: show a YouTube live (video
// or audio-only) at the top of everyone's Updates page.
router.put('/live', requireAuth, requireRole('ADMIN'), communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = liveSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Please paste the YouTube link of the live.' });
  const videoId = parseYoutubeVideoId(parsed.data.youtubeUrl);
  if (!videoId) return res.status(400).json({ error: 'That does not look like a YouTube link.', code: 'INVALID_YOUTUBE' });

  let liveAuthorPersonId: string | null;
  try {
    liveAuthorPersonId = resolveAuthorPersonId(req.user!.personId, parsed.data.postAsSelf);
  } catch (err) {
    if (err instanceof AuthorToggleError) return res.status(400).json({ error: err.message });
    throw err;
  }

  const data = { liveYoutubeVideoId: videoId, liveTitle: parsed.data.title || null, liveStartedAt: new Date(), liveAuthorPersonId };
  await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', ...data }, update: data });
  await recordAudit({
    actorId: req.user!.id,
    actorEmail: req.user!.email,
    action: 'UPDATES_LIVE_STARTED',
    targetType: 'Settings',
    targetId: 'singleton',
    metadata: { youtubeVideoId: videoId },
  });
  const author = await getAuthorDisplay(liveAuthorPersonId);
  res.json({ live: { youtubeVideoId: videoId, title: data.liveTitle, startedAt: data.liveStartedAt, author } });
}));

router.delete('/live', requireAuth, requireRole('ADMIN'), communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const data = { liveYoutubeVideoId: null, liveTitle: null, liveStartedAt: null, liveAuthorPersonId: null };
  await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', ...data }, update: data });
  await recordAudit({
    actorId: req.user!.id,
    actorEmail: req.user!.email,
    action: 'UPDATES_LIVE_ENDED',
    targetType: 'Settings',
    targetId: 'singleton',
  });
  res.json({ live: null });
}));

// ----------------------------- Photos --------------------------------------

const authorizePhotoSchema = z.object({ mimeType: z.string().min(1), byteSize: z.number().int().positive() });

router.post('/photos/authorize', attachmentUploadAuthorizeLimiter, requireCsrf, requireViewer, requirePerson, asyncHandler(async (req, res) => {
  const parsed = authorizePhotoSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid photo.' });
  const { mimeType, byteSize } = parsed.data;
  if (!PHOTO_MIME_TYPES.includes(mimeType)) {
    return res.status(400).json({ error: 'Please choose a JPG, PNG or WebP picture.', code: 'UNSUPPORTED_TYPE' });
  }
  const maxBytes = ATTACHMENT_MIME_LIMITS[mimeType];
  if (byteSize > maxBytes) return res.status(400).json({ error: 'This picture is too large.', code: 'TOO_LARGE' });
  if (!isStorageConfigured()) {
    return res.status(503).json({ error: 'Photo uploads are not available right now.', code: 'STORAGE_UNAVAILABLE' });
  }
  const storageKey = generateUpdatePhotoStorageKey(req.updatesViewer!.personId!);
  const { url, expiresAt } = await createUploadUrl({ storageKey, mimeType });
  res.json({ storageKey, uploadUrl: url, expiresAt, maxBytes });
}));

// A voice recording with a post or a comment: the upload link (see lib/voiceAttachment).
router.post('/voice/authorize', attachmentUploadAuthorizeLimiter, requireCsrf, requireViewer, requirePerson, asyncHandler(async (req, res) => {
  await authorizeVoiceUpload(req, res, req.updatesViewer!.personId!);
}));

// GET /api/updates/comments/:commentId/voice: the recording of a comment on a post the viewer can see.
router.get('/comments/:commentId/voice', requireViewer, asyncHandler(async (req, res) => {
  const c = await prisma.updateComment.findUnique({ where: { id: req.params.commentId }, select: { postId: true, deletedAt: true, voiceStorageKey: true } });
  if (!c || c.deletedAt || !(await visiblePost(c.postId, req.updatesViewer!))) return res.status(404).json({ error: 'Not found.' });
  await redirectToVoice(res, c.voiceStorageKey);
}));

// GET /api/updates/photos/:photoId — short-lived signed link to a photo of
// a post that is still visible. Signed-in viewers only.
router.get('/photos/:photoId', requireViewer, asyncHandler(async (req, res) => {
  const photo = await prisma.updatePostPhoto.findUnique({
    where: { id: req.params.photoId },
    select: { storageKey: true, postId: true, post: { select: { deletedAt: true } } },
  });
  if (!photo || photo.post.deletedAt || !isStorageConfigured()) return res.status(404).json({ error: 'Not found.' });
  if (!(await visiblePost(photo.postId, req.updatesViewer!))) return res.status(404).json({ error: 'Not found.' });
  const { url } = await createDownloadUrl({ storageKey: photo.storageKey });
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.redirect(302, url);
}));

// GET /api/updates/photo-wall?authorPersonId=… — the photos someone has
// posted, newest first, for the "Photos" tab on their profile wall. Hidden
// when either person blocked the other (moderators still see them).
const photoWallSchema = z.object({ authorPersonId: z.string().uuid() });

router.get('/photo-wall', requireViewer, asyncHandler(async (req, res) => {
  const viewer = req.updatesViewer!;
  const q = photoWallSchema.safeParse(req.query);
  if (!q.success) return res.status(400).json({ error: 'Invalid request.' });
  const authorPersonId = q.data.authorPersonId;
  if (viewer.personId && !viewer.canModerate) {
    const blocked = await getBlockedIds(viewer.personId);
    if (blocked.includes(authorPersonId)) return res.json({ items: [] });
  }
  const audience = await audienceWhere(viewer);
  const photos = await prisma.updatePostPhoto.findMany({
    where: { post: { authorPersonId, deletedAt: null, ...(audience ? { AND: [audience] } : {}) } },
    orderBy: [{ post: { createdAt: 'desc' } }, { position: 'asc' }],
    take: 60,
    select: { id: true, postId: true },
  });
  res.json({ items: photos.map((ph) => ({ id: ph.id, postId: ph.postId, url: `/api/updates/photos/${ph.id}` })) });
}));

// ----------------------------- Comments (by id) ----------------------------

router.delete('/comments/:commentId', updateCommentLimiter, requireCsrf, requireViewer, asyncHandler(async (req, res) => {
  const viewer = req.updatesViewer!;
  const comment = await prisma.updateComment.findUnique({ where: { id: req.params.commentId } });
  if (!comment || comment.deletedAt) return res.status(404).json({ error: 'Comment not found.' });
  const isAuthor = viewer.personId !== null && comment.authorPersonId === viewer.personId;
  // The writer, or the central admin (not the leaders, for now).
  if (!isAuthor && !viewer.canRemovePosts) return res.status(403).json({ error: 'You cannot delete this comment.' });

  await prisma.updateComment.update({
    where: { id: comment.id },
    data: { deletedAt: new Date(), ...deletedByFields(viewer) },
  });
  await recordAudit({
    actorId: viewer.userId,
    action: isAuthor ? 'UPDATE_COMMENT_DELETED_BY_AUTHOR' : 'UPDATE_COMMENT_REMOVED_BY_MODERATOR',
    targetType: 'UpdateComment',
    targetId: comment.id,
    metadata: { postId: comment.postId, byPersonId: viewer.personId },
  });
  res.json({ ok: true });
}));

// PUT/DELETE /api/updates/comments/:commentId/reaction — react to a comment
// with one of the six reactions (one per person; choosing again changes it).
async function visibleComment(id: string) {
  const comment = await prisma.updateComment.findUnique({
    where: { id },
    select: { id: true, deletedAt: true, post: { select: { deletedAt: true } } },
  });
  return comment && !comment.deletedAt && !comment.post.deletedAt ? comment : null;
}

async function commentReactionSummary(commentId: string, personId: string) {
  const rows = await prisma.updateCommentReaction.findMany({ where: { commentId }, select: { type: true, personId: true } });
  const reactionCounts: Record<string, number> = {};
  for (const r of rows) reactionCounts[r.type] = (reactionCounts[r.type] ?? 0) + 1;
  return { reactionCounts, myReaction: rows.find((r) => r.personId === personId)?.type ?? null };
}

// GET /api/updates/comments/:commentId/reactions — who reacted, and with what.
router.get('/comments/:commentId/reactions', requireViewer, asyncHandler(async (req, res) => {
  if (!(await visibleComment(req.params.commentId))) return res.status(404).json({ error: 'Comment not found.' });
  const rows = await prisma.updateCommentReaction.findMany({ where: { commentId: req.params.commentId }, select: { personId: true, type: true, createdAt: true } });
  const list = await reactorList(rows.map((r) => ({ personId: r.personId, reaction: r.type, createdAt: r.createdAt })), { personId: req.updatesViewer!.personId });
  res.json(list);
}));

router.put('/comments/:commentId/reaction', updateReactionLimiter, requireCsrf, requireViewer, requirePerson, asyncHandler(async (req, res) => {
  const parsed = reactionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid reaction.' });
  if (!(await visibleComment(req.params.commentId))) return res.status(404).json({ error: 'Comment not found.' });
  const personId = req.updatesViewer!.personId!;
  const before = await prisma.updateCommentReaction.findUnique({ where: { commentId_personId: { commentId: req.params.commentId, personId } }, select: { id: true } }).catch(() => null);
  await prisma.updateCommentReaction.upsert({
    where: { commentId_personId: { commentId: req.params.commentId, personId } },
    create: { commentId: req.params.commentId, personId, type: parsed.data.type },
    update: { type: parsed.data.type },
  });
  if (!before) {
    void (async () => {
      const [comment, actor] = await Promise.all([
        prisma.updateComment.findUnique({ where: { id: req.params.commentId }, select: { authorPersonId: true } }),
        prisma.person.findUnique({ where: { id: personId }, select: { id: true, name: true } }),
      ]);
      if (comment && actor) await notifyPostLiked({ recipientPersonId: comment.authorPersonId, actor, kind: 'COMMENT', targetType: 'UpdateComment', targetId: req.params.commentId, url: '/member/updates' });
    })().catch(() => {});
  }
  res.json(await commentReactionSummary(req.params.commentId, personId));
}));

router.delete('/comments/:commentId/reaction', updateReactionLimiter, requireCsrf, requireViewer, requirePerson, asyncHandler(async (req, res) => {
  const personId = req.updatesViewer!.personId!;
  if (!(await visibleComment(req.params.commentId))) return res.status(404).json({ error: 'Comment not found.' });
  await prisma.updateCommentReaction.deleteMany({ where: { commentId: req.params.commentId, personId } });
  res.json(await commentReactionSummary(req.params.commentId, personId));
}));

// ----------------------------- Feed ----------------------------------------

const listQuerySchema = z.object({
  before: z.string().datetime().optional(),
  authorPersonId: z.string().uuid().optional(),
  // friends=true: only posts from the viewer's friends (and the viewer).
  friends: z.enum(['true', 'false']).optional(),
  // A smaller page — e.g. limit=1 for the light "any new posts?" check.
  limit: z.coerce.number().int().min(1).max(UPDATES_PAGE_SIZE).optional(),
});

const countsQuerySchema = z.object({ ids: z.string().max(40 * 40) });

/** Each post's reaction counts by type, and the viewer's own reaction. */
async function postReactionCounts(ids: string[], personId: string | null) {
  const [groups, mine] = await Promise.all([
    prisma.updateReaction.groupBy({ by: ['postId', 'type'], where: { postId: { in: ids } }, _count: { _all: true } }),
    personId ? prisma.updateReaction.findMany({ where: { postId: { in: ids }, personId }, select: { postId: true, type: true } }) : [],
  ]);
  const items: Record<string, { reactionCounts: Record<string, number>; myReaction: string | null }> = {};
  for (const id of ids) items[id] = { reactionCounts: {}, myReaction: null };
  for (const g of groups) items[g.postId].reactionCounts[g.type] = g._count._all;
  for (const m of mine) items[m.postId].myReaction = m.type;
  return items;
}

// GET /api/updates/reaction-counts?ids=a,b,c — the latest counts for posts
// already on screen, so other people's reactions add up without reloading.
router.get('/reaction-counts', requireViewer, asyncHandler(async (req, res) => {
  const parsed = countsQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid request.' });
  const wanted = [...new Set(parsed.data.ids.split(',').filter((id) => /^[0-9a-f-]{36}$/i.test(id)))].slice(0, 40);
  const audience = await audienceWhere(req.updatesViewer!);
  const ids = audience && wanted.length ? (await prisma.updatePost.findMany({ where: { id: { in: wanted }, ...audience }, select: { id: true } })).map((p) => p.id) : wanted;
  res.json({ items: ids.length ? await postReactionCounts(ids, req.updatesViewer!.personId) : {} });
}));

router.get('/', requireViewer, asyncHandler(async (req, res) => {
  const viewer = req.updatesViewer!;
  const viewerLanguage = appLanguage(req, viewer.preferredLanguage);
  const q = listQuerySchema.safeParse(req.query);
  if (!q.success) return res.status(400).json({ error: 'Invalid request.' });

  // Members never see posts from people they blocked or who blocked them;
  // the Friends view narrows to friends (plus the viewer's own posts).
  const hiddenAuthors = viewer.personId ? await getBlockedIds(viewer.personId) : [];
  const friendsOnly = q.data.friends === 'true' && viewer.personId !== null;
  const friendAuthors = friendsOnly ? [...(await getFriendIds(viewer.personId!)), viewer.personId!] : null;

  const authorFilters: Prisma.UpdatePostWhereInput[] = [];
  if (hiddenAuthors.length && !viewer.canModerate) authorFilters.push({ authorPersonId: { notIn: hiddenAuthors } });
  if (friendAuthors) authorFilters.push({ authorPersonId: { in: friendAuthors } });
  if (q.data.authorPersonId) authorFilters.push({ authorPersonId: q.data.authorPersonId });
  const audience = await audienceWhere(viewer);
  if (audience) authorFilters.push(audience);

  const posts = await prisma.updatePost.findMany({
    where: {
      deletedAt: null,
      AND: authorFilters,
      ...(q.data.before ? { createdAt: { lt: new Date(q.data.before) } } : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: (q.data.limit ?? UPDATES_PAGE_SIZE) + 1,
    include: {
      author: { select: { id: true, name: true, photoStorageKey: true, photoUpdatedAt: true } },
      photos: { orderBy: { position: 'asc' }, select: { id: true } },
      _count: { select: { comments: { where: { deletedAt: null } } } },
    },
  });
  const pageSize = q.data.limit ?? UPDATES_PAGE_SIZE;
  const hasMore = posts.length > pageSize;
  const page = posts.slice(0, pageSize);
  const ids = page.map((p) => p.id);

  const [reactionGroups, myReactions] = await Promise.all([
    ids.length
      ? prisma.updateReaction.groupBy({ by: ['postId', 'type'], where: { postId: { in: ids } }, _count: { _all: true } })
      : Promise.resolve([] as { postId: string; type: string; _count: { _all: number } }[]),
    viewer.personId && ids.length
      ? prisma.updateReaction.findMany({ where: { postId: { in: ids }, personId: viewer.personId }, select: { postId: true, type: true } })
      : Promise.resolve([] as { postId: string; type: string }[]),
  ]);

  const countsByPost = new Map<string, Record<string, number>>();
  for (const g of reactionGroups) {
    const counts = countsByPost.get(g.postId) ?? {};
    counts[g.type] = g._count._all;
    countsByPost.set(g.postId, counts);
  }
  const mine = new Map(myReactions.map((r) => [r.postId, r.type]));
  const coordinators = await centralAdminAmong(page.map((p) => p.author.id));
  // The newest top-level comment of each post (one query), from someone the viewer has not blocked.
  const blockedForComments = viewer.personId ? await getBlockedIds(viewer.personId) : [];
  const latestRows = ids.length
    ? await prisma.updateComment.findMany({
        where: { postId: { in: ids }, deletedAt: null, parentCommentId: null, ...(blockedForComments.length ? { authorPersonId: { notIn: blockedForComments } } : {}) },
        orderBy: { createdAt: 'desc' },
        distinct: ['postId'],
        select: { postId: true, id: true, body: true, voiceStorageKey: true, createdAt: true, author: { select: { id: true, name: true, photoStorageKey: true, photoUpdatedAt: true } } },
      })
    : [];
  const latestByPost = new Map(
    latestRows.map((c) => [c.postId, { id: c.id, body: c.body, hasVoice: Boolean(c.voiceStorageKey), createdAt: c.createdAt, author: { personId: c.author.id, name: c.author.name, photoUrl: profilePhotoPath(c.author) } }]),
  );

  res.json({
    viewer: { canPost: viewer.personId !== null, canModerate: viewer.canModerate, personId: viewer.personId },
    items: page.map((p) => ({
      id: p.id,
      author: { personId: p.author.id, name: p.author.name, photoUrl: profilePhotoPath(p.author), badge: badgeOf(coordinators, p.author.id) },
      body: p.body,
      audience: p.audience,
      // Auto-translation — only surfaced once a background translation has
      // actually landed, and only when it differs from the viewer's own
      // language (someone reading in the post's own language never sees
      // this at all, same as today).
      translation:
        p.detectedLanguage && viewerLanguage && p.detectedLanguage !== viewerLanguage && p.translatedBody
          ? { sourceLanguage: p.detectedLanguage, translatedBody: p.translatedBody }
          : null,
      youtubeVideoId: p.youtubeVideoId,
      createdAt: p.createdAt,
      editedAt: p.editedAt,
      photos: p.photos.map((ph) => ({ id: ph.id, url: `/api/updates/photos/${ph.id}` })),
      voice: voiceView(p, `/api/updates/${p.id}/voice`),
      reactionCounts: countsByPost.get(p.id) ?? {},
      myReaction: mine.get(p.id) ?? null,
      commentCount: p._count.comments,
      // Only the central admin removes posts; everyone else reports them.
      canDelete: viewer.canRemovePosts,
      // The newest comment, shown under the post (with "View all comments").
      latestComment: latestByPost.get(p.id) ?? null,
      // Only the person who wrote it can change its text.
      canEdit: viewer.personId !== null && p.author.id === viewer.personId,
    })),
    nextBefore: hasMore ? page[page.length - 1].createdAt.toISOString() : null,
  });
}));

const photoRefSchema = z.object({
  storageKey: z.string().min(1),
  mimeType: z.string().min(1),
  byteSize: z.number().int().positive(),
});

const createPostSchema = z.object({
  // Made on the phone: a post sent again after a lost answer is saved (and announced) once.
  id: z.string().uuid().optional(),
  body: z.string().trim().max(MAX_UPDATE_BODY).default(''),
  youtubeUrl: z.string().trim().max(500).optional(),
  photos: z.array(photoRefSchema).max(MAX_PHOTOS_PER_UPDATE).default([]),
  voice: voiceRefSchema.optional(),
  audience: z.enum(['EVERYONE', 'FRIENDS']).default('EVERYONE'),
});

router.post('/', updatePostLimiter, requireCsrf, requireViewer, requirePerson, asyncHandler(async (req, res) => {
  const viewer = req.updatesViewer!;
  const personId = viewer.personId!;
  const parsed = createPostSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid post.' });
  }
  const d = parsed.data;
  // This very post is already here (the phone never got the answer): nothing more to do.
  const alreadyHere = async (): Promise<boolean> => {
    const known = d.id ? await prisma.updatePost.findUnique({ where: { id: d.id }, select: { authorPersonId: true } }) : null;
    if (!known) return false;
    if (known.authorPersonId === personId) res.status(200).json({ id: d.id });
    else res.status(409).json({ error: 'Please send this post again.' });
    return true;
  };
  if (await alreadyHere()) return;

  let youtubeVideoId: string | null = null;
  if (d.youtubeUrl) {
    youtubeVideoId = parseYoutubeVideoId(d.youtubeUrl);
    if (!youtubeVideoId) return res.status(400).json({ error: 'That does not look like a YouTube link.', code: 'INVALID_YOUTUBE' });
  }
  if (!d.body && d.photos.length === 0 && !youtubeVideoId && !d.voice) {
    return res.status(400).json({ error: 'Write something, or add a photo or video.', code: 'EMPTY_POST' });
  }
  const voice = await checkedVoice(d.voice, personId);
  if ('error' in voice) return res.status(400).json({ error: voice.error });

  // Every photo must be one this person uploaded, and must really be in storage.
  if (d.photos.length > 0) {
    if (!isStorageConfigured()) {
      return res.status(503).json({ error: 'Photo uploads are not available right now.', code: 'STORAGE_UNAVAILABLE' });
    }
    for (const ph of d.photos) {
      if (!isStorageKeyForUpdatePhoto(ph.storageKey, personId)) return res.status(400).json({ error: 'Invalid photo reference.' });
      if (!PHOTO_MIME_TYPES.includes(ph.mimeType) || ph.byteSize > ATTACHMENT_MIME_LIMITS[ph.mimeType]) {
        return res.status(400).json({ error: 'Invalid photo.' });
      }
      const head = await headObject({ storageKey: ph.storageKey });
      if (!head || head.contentLength !== ph.byteSize || (head.contentType && head.contentType !== ph.mimeType)) {
        return res.status(400).json({ error: 'A photo upload could not be verified. Please try again.' });
      }
    }
  }

  let post: { id: string };
  try {
    post = await prisma.updatePost.create({
      data: {
        ...(d.id ? { id: d.id } : {}),
        authorPersonId: personId,
        body: d.body,
        audience: d.audience,
        youtubeVideoId,
        ...voice.data,
        photos: {
          create: d.photos.map((ph, position) => ({
            storageKey: ph.storageKey,
            mimeType: ph.mimeType,
            byteSize: ph.byteSize,
            position,
          })),
        },
      },
      select: { id: true },
    });
  } catch (err) {
    // The same post came twice at the same moment: the other one is saving it.
    if (d.id && (err as { code?: string }).code === 'P2002' && (await alreadyHere())) return;
    throw err;
  }

  // Fire-and-forget: never delays or can fail the post response. See
  // translation.ts's own comment for the "best-effort, degrades silently"
  // rule this follows.
  if (d.body.trim()) {
    void translateAndStoreUpdatePost(post.id, d.body).catch(() => {});
  }

  // Tell everyone about it when the central admin posted. Anyone else's post is just a
  // normal post: nobody is notified (likes and comments on it still tell its author).
  void (async () => {
    if (d.audience === 'FRIENDS') return; // a friends-only post tells no one outside the friends
    if (!(await isCentralAdminPerson(personId))) return;
    const author = await prisma.person.findUnique({ where: { id: personId }, select: { id: true, name: true } });
    if (!author) return;
    const everyone = await resolveHeadquartersPostAudiencePersonIds({ networkWide: true, targets: [] });
    await notifyPostPublished({ id: post.id, body: d.body }, author, everyone);
  })().catch(() => {});

  res.status(201).json({ id: post.id });
}));

const editPostSchema = z.object({ body: z.string().trim().max(MAX_UPDATE_BODY) });

// PATCH /api/updates/:id — the author corrects the text of their own post (like editing a message
// on WhatsApp). Photos and the video stay as they are. Readers see it marked "edited"; nobody is
// notified again, and the translation is redone for the new text.
router.patch('/:id', updatePostLimiter, requireCsrf, requireViewer, requirePerson, asyncHandler(async (req, res) => {
  const viewer = req.updatesViewer!;
  const parsed = editPostSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid post.' });
  const post = await prisma.updatePost.findUnique({ where: { id: req.params.id }, include: { _count: { select: { photos: true } } } });
  if (!post || post.deletedAt) return res.status(404).json({ error: 'Post not found.' });
  if (post.authorPersonId !== viewer.personId) return res.status(403).json({ error: 'Only the person who wrote this post can edit it.' });
  const body = parsed.data.body;
  if (!body && post._count.photos === 0 && !post.youtubeVideoId) {
    return res.status(400).json({ error: 'Write something, or add a photo or video.', code: 'EMPTY_POST' });
  }
  if (body === post.body) return res.json({ id: post.id, body: post.body, editedAt: post.editedAt });

  const updated = await prisma.updatePost.update({
    where: { id: post.id },
    data: { body, editedAt: new Date(), detectedLanguage: null, translatedBody: null, translatedAt: null },
    select: { id: true, body: true, editedAt: true },
  });
  if (body) void translateAndStoreUpdatePost(post.id, body).catch(() => {});
  res.json(updated);
}));

router.delete('/:id', updatePostLimiter, requireCsrf, requireViewer, asyncHandler(async (req, res) => {
  const viewer = req.updatesViewer!;
  const post = await prisma.updatePost.findUnique({ where: { id: req.params.id } });
  if (!post || post.deletedAt) return res.status(404).json({ error: 'Post not found.' });
  // Only the central admin removes a post (the leaders too, later); a member who finds one that does not follow
  // Christian standards reports it (POST /api/member/reports).
  if (!viewer.canRemovePosts) return res.status(403).json({ error: 'You cannot delete this post.' });

  await prisma.updatePost.update({ where: { id: post.id }, data: { deletedAt: new Date(), ...deletedByFields(viewer) } });
  await recordAudit({
    actorId: viewer.userId,
    action: 'UPDATE_POST_REMOVED_BY_MODERATOR',
    targetType: 'UpdatePost',
    targetId: post.id,
    metadata: { authorPersonId: post.authorPersonId, byPersonId: viewer.personId },
  });
  res.json({ ok: true });
}));

// ----------------------------- Reactions -----------------------------------

const reactionSchema = z.object({ type: z.enum(REACTION_TYPES) });

async function visiblePost(id: string, viewer: UpdatesViewer) {
  const post = await prisma.updatePost.findUnique({ where: { id }, select: { id: true, deletedAt: true, audience: true, authorPersonId: true } });
  if (!post || post.deletedAt) return null;
  const audience = await audienceWhere(viewer);
  if (audience && post.audience === 'FRIENDS' && post.authorPersonId !== viewer.personId) {
    const friends = viewer.personId ? await getFriendIds(viewer.personId) : [];
    if (!friends.includes(post.authorPersonId)) return null;
  }
  return post;
}

router.put('/:id/reaction', updateReactionLimiter, requireCsrf, requireViewer, requirePerson, asyncHandler(async (req, res) => {
  const parsed = reactionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid reaction.' });
  if (!(await visiblePost(req.params.id, req.updatesViewer!))) return res.status(404).json({ error: 'Post not found.' });
  const personId = req.updatesViewer!.personId!;
  const before = await prisma.updateReaction.findUnique({ where: { postId_personId: { postId: req.params.id, personId } }, select: { id: true } }).catch(() => null);
  await prisma.updateReaction.upsert({
    where: { postId_personId: { postId: req.params.id, personId } },
    create: { postId: req.params.id, personId, type: parsed.data.type },
    update: { type: parsed.data.type },
  });
  // Tell the author about a new reaction (changing it later does not tell them again).
  if (!before) {
    void (async () => {
      const [post, actor] = await Promise.all([
        prisma.updatePost.findUnique({ where: { id: req.params.id }, select: { authorPersonId: true } }),
        prisma.person.findUnique({ where: { id: personId }, select: { id: true, name: true } }),
      ]);
      if (post && actor) await notifyPostLiked({ recipientPersonId: post.authorPersonId, actor, kind: 'POST', targetType: 'UpdatePost', targetId: req.params.id, url: '/member/updates' });
    })().catch(() => {});
  }
  // Everyone's reactions, so the count includes the others' too.
  res.json((await postReactionCounts([req.params.id], personId))[req.params.id]);
}));

router.delete('/:id/reaction', updateReactionLimiter, requireCsrf, requireViewer, requirePerson, asyncHandler(async (req, res) => {
  await prisma.updateReaction.deleteMany({ where: { postId: req.params.id, personId: req.updatesViewer!.personId! } });
  res.json((await postReactionCounts([req.params.id], req.updatesViewer!.personId))[req.params.id]);
}));

// GET /api/updates/:id/reactions — who reacted, and with what.
router.get('/:id/reactions', requireViewer, asyncHandler(async (req, res) => {
  if (!(await visiblePost(req.params.id, req.updatesViewer!))) return res.status(404).json({ error: 'Post not found.' });
  const rows = await prisma.updateReaction.findMany({ where: { postId: req.params.id }, select: { personId: true, type: true, createdAt: true } });
  const list = await reactorList(rows.map((r) => ({ personId: r.personId, reaction: r.type, createdAt: r.createdAt })), { personId: req.updatesViewer!.personId });
  res.json(list);
}));

// GET /api/updates/:id/voice: the recording of a post the viewer can see.
router.get('/:id/voice', requireViewer, asyncHandler(async (req, res) => {
  if (!(await visiblePost(req.params.id, req.updatesViewer!))) return res.status(404).json({ error: 'Not found.' });
  const p = await prisma.updatePost.findUnique({ where: { id: req.params.id }, select: { voiceStorageKey: true } });
  await redirectToVoice(res, p?.voiceStorageKey ?? null);
}));

// ----------------------------- Comments (by post) --------------------------

router.get('/:id/comments', requireViewer, asyncHandler(async (req, res) => {
  const viewer = req.updatesViewer!;
  if (!(await visiblePost(req.params.id, req.updatesViewer!))) return res.status(404).json({ error: 'Post not found.' });
  const comments = await prisma.updateComment.findMany({
    where: { postId: req.params.id, deletedAt: null },
    orderBy: { createdAt: 'asc' },
    take: 200,
    include: {
      author: { select: { id: true, name: true, photoStorageKey: true, photoUpdatedAt: true } },
      reactions: { select: { type: true, personId: true } },
    },
  });
  const coordinators = await centralAdminAmong(comments.map((c) => c.author.id));
  res.json({
    items: comments.map((c) => {
      const reactionCounts: Record<string, number> = {};
      for (const r of c.reactions) reactionCounts[r.type] = (reactionCounts[r.type] ?? 0) + 1;
      return {
        id: c.id,
        // Replies point at their top comment; the screen shows them under it.
        parentCommentId: c.parentCommentId,
        author: { personId: c.author.id, name: c.author.name, photoUrl: profilePhotoPath(c.author), badge: badgeOf(coordinators, c.author.id) },
        body: c.body,
        voice: voiceView(c, `/api/updates/comments/${c.id}/voice`),
        createdAt: c.createdAt,
        reactionCounts,
        myReaction: viewer.personId ? c.reactions.find((r) => r.personId === viewer.personId)?.type ?? null : null,
        canDelete: viewer.canRemovePosts || (viewer.personId !== null && c.author.id === viewer.personId),
      };
    }),
  });
}));

const commentSchema = z
  .object({
    // Made on the phone: a comment sent again after a lost answer is saved once.
    id: z.string().uuid().optional(),
    body: z.string().trim().max(MAX_COMMENT_BODY).default(''),
    voice: voiceRefSchema.optional(),
    parentCommentId: z.string().uuid().optional(),
  })
  .refine((d) => d.body.length > 0 || d.voice, { message: 'Write a comment first.' });

router.post('/:id/comments', updateCommentLimiter, requireCsrf, requireViewer, requirePerson, asyncHandler(async (req, res) => {
  const parsed = commentSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Write a comment first.' });
  if (!(await visiblePost(req.params.id, req.updatesViewer!))) return res.status(404).json({ error: 'Post not found.' });

  if (parsed.data.id) {
    const known = await prisma.updateComment.findUnique({ where: { id: parsed.data.id }, select: { id: true, postId: true, authorPersonId: true, parentCommentId: true } });
    if (known && known.postId === req.params.id && known.authorPersonId === req.updatesViewer!.personId) return res.status(200).json({ id: known.id, parentCommentId: known.parentCommentId });
    if (known) return res.status(409).json({ error: 'Please send this comment again.' });
  }

  // A reply must answer a comment on this same post. Replying to a reply
  // attaches to the same top comment (one level, like Facebook).
  let parentCommentId: string | null = null;
  let parentAuthorPersonId: string | null = null;
  if (parsed.data.parentCommentId) {
    const parent = await prisma.updateComment.findUnique({
      where: { id: parsed.data.parentCommentId },
      select: { id: true, postId: true, deletedAt: true, parentCommentId: true, authorPersonId: true },
    });
    if (!parent || parent.postId !== req.params.id || parent.deletedAt) {
      return res.status(400).json({ error: 'That comment is no longer there.' });
    }
    parentCommentId = parent.parentCommentId ?? parent.id;
    parentAuthorPersonId = parent.authorPersonId;
  }

  const voice = await checkedVoice(parsed.data.voice, req.updatesViewer!.personId!);
  if ('error' in voice) return res.status(400).json({ error: voice.error });
  const comment = await prisma.updateComment.create({
    data: { ...(parsed.data.id ? { id: parsed.data.id } : {}), postId: req.params.id, authorPersonId: req.updatesViewer!.personId!, body: parsed.data.body, parentCommentId, ...voice.data },
    select: { id: true },
  });
  // Tell the post's author about a comment, and whoever was replied to about the reply
  // (once each: a reply to the author's own comment is just "replied to your comment").
  void (async () => {
    const commenterId = req.updatesViewer!.personId!;
    const [post, actor] = await Promise.all([
      prisma.updatePost.findUnique({ where: { id: req.params.id }, select: { authorPersonId: true } }),
      prisma.person.findUnique({ where: { id: commenterId }, select: { id: true, name: true } }),
    ]);
    if (!post || !actor) return;
    const common = { actor, targetType: 'UpdateComment', targetId: comment.id, url: '/member/updates', text: parsed.data.body || '🎤' } as const;
    if (parentAuthorPersonId) await notifyPostReplied({ ...common, recipientPersonId: parentAuthorPersonId, kind: 'COMMENT_REPLY' });
    if (post.authorPersonId !== parentAuthorPersonId) await notifyPostReplied({ ...common, recipientPersonId: post.authorPersonId, kind: 'POST_COMMENT' });
  })().catch(() => {});
  res.status(201).json({ id: comment.id, parentCommentId });
}));

export default router;
