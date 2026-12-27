import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireMember } from '../lib/memberAuth';
import { requireCsrf } from '../lib/csrf';
import { asyncHandler } from '../lib/asyncHandler';
import { socialMutationLimiter } from '../lib/rateLimit';
import { wantsFrench } from '../lib/communityName';
import { canSeeEvents } from '../lib/events';
import { createDownloadUrl, isStorageConfigured } from '../lib/storage';
import { GatheringError, gatheringInfo, markPresence, removeSharing, saveSharing } from '../lib/gatherings';
import { forgetSharedReads } from '../lib/roomShare';
import { addComment, addWord, adjustMeditation, amen, closeWithoutWord, finishMeditation, ping, react, removeComment, setStep, setTopicsOpen, startMeditation } from '../lib/gatheringRoom';
import { recordingKey, removeRecording } from '../lib/liveRecording';
import { turnRoomLiveOff, turnRoomLiveOn } from '../lib/roomLive';
import { liftSuspension, moveSharing, muteItem, playControl, setPaused, skip, suspendPerson, voiceKey } from '../lib/gatheringQueue';
import { addTopic, amenRound, joinRound, leaderCandidates, prayerAudioKey, removeTopic, sendMix, sendSmallMix, sendVoice, setLeaders, startRound } from '../lib/prayerRounds';

// /api/gatherings/:eventId — the card of a group Bible meditation or prayer in the assembly's chat (see lib/gatherings.ts).
// Only members of the assembly (and the central admin) can see it, mark their presence or share.
const router = Router();
router.use(requireMember);

/** The gathering's event, when the member may see it (else 404). */
async function allowed(req: Request, res: Response): Promise<string | null> {
  const personId = req.member!.personId;
  const event = await prisma.assemblyEvent.findUnique({ where: { id: req.params.eventId }, select: { id: true, communityId: true, gatheringKind: true } });
  if (!event || !event.gatheringKind || !(await canSeeEvents(personId, event.communityId))) {
    res.status(404).json({ error: 'Gathering not found.' });
    return null;
  }
  return personId;
}

function fail(res: Response, err: unknown) {
  if (err instanceof GatheringError) return res.status(err.status).json({ error: err.message, code: err.code });
  throw err;
}

/** The card after a change: what the phones shared until now is forgotten first, so the change is in this answer and in everybody's next one. */
const card = async (req: Request, personId: string) => {
  forgetSharedReads(req.params.eventId);
  return gatheringInfo(req.params.eventId, personId, wantsFrench(req) ? 'fr' : 'en', undefined, { shared: true });
};

router.get('/:eventId', asyncHandler(async (req, res) => {
  const personId = await allowed(req, res);
  if (!personId) return;
  try {
    // A phone looking again: what is the same for everybody in the room is read once a second for all of them.
    res.json(await gatheringInfo(req.params.eventId, personId, wantsFrench(req) ? 'fr' : 'en', undefined, { shared: true }));
  } catch (err) {
    fail(res, err);
  }
}));

const presenceSchema = z.object({ phase: z.enum(['START', 'END']) });

router.post('/:eventId/presence', socialMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const personId = await allowed(req, res);
  if (!personId) return;
  const parsed = presenceSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid request.' });
  try {
    const { tokens } = await markPresence(personId, req.params.eventId, parsed.data.phase);
    res.json({ tokens, card: await card(req, personId) });
  } catch (err) {
    fail(res, err);
  }
}));

const clipSchema = z.object({
  storageKey: z.string().min(1).max(300),
  mimeType: z.string().min(1).max(100),
  byteSize: z.number().int().positive(),
  durationMs: z.number().int().nonnegative(),
});
const sharingSchema = z.object({
  en: clipSchema.nullable().optional(),
  fr: clipSchema.nullable().optional(),
  note: z.string().max(4000).nullable().optional(),
});

router.post('/:eventId/sharings', socialMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const personId = await allowed(req, res);
  if (!personId) return;
  const parsed = sharingSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid sharing.' });
  try {
    await saveSharing(personId, req.params.eventId, parsed.data);
    res.status(201).json(await card(req, personId));
  } catch (err) {
    fail(res, err);
  }
}));

router.delete('/:eventId/sharings/:sharingId', socialMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const personId = await allowed(req, res);
  if (!personId) return;
  try {
    await removeSharing(personId, req.params.eventId, req.params.sharingId);
    res.json(await card(req, personId));
  } catch (err) {
    fail(res, err);
  }
}));

router.get('/:eventId/sharings/:sharingId/url', asyncHandler(async (req, res) => {
  const personId = await allowed(req, res);
  if (!personId) return;
  const lang = req.query.lang === 'fr' ? 'fr' : 'en';
  try {
    const storageKey = await voiceKey(personId, req.params.eventId, 'SHARING', req.params.sharingId, lang);
    if (!isStorageConfigured()) return res.status(503).json({ error: 'Recordings are not available right now.' });
    const { url, expiresAt } = await createDownloadUrl({ storageKey });
    res.json({ url, expiresAt });
  } catch (err) {
    fail(res, err);
  }
}));

// ---- The prayer card: leaders of the day, prayer topics, praying together ----


/** Runs a change and answers with the card as it now is. */
function action(run: (req: Request, personId: string) => Promise<unknown>, status = 200) {
  return asyncHandler(async (req, res) => {
    const personId = await allowed(req, res);
    if (!personId) return;
    try {
      await run(req, personId);
      res.status(status).json(await card(req, personId));
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ error: err.issues[0]?.message ?? 'Invalid request.' });
      fail(res, err);
    }
  });
}

const leadersSchema = z.object({ leads: z.array(z.object({ personId: z.string().min(1), role: z.enum(['LEAD', 'HELPER']) })).max(12) });
router.put('/:eventId/leaders', socialMutationLimiter, requireCsrf, action((req, personId) => setLeaders(personId, req.params.eventId, leadersSchema.parse(req.body).leads)));

router.get('/:eventId/leader-candidates', asyncHandler(async (req, res) => {
  const personId = await allowed(req, res);
  if (!personId) return;
  try {
    res.json({ items: await leaderCandidates(personId, req.params.eventId, String(req.query.q ?? '')) });
  } catch (err) {
    fail(res, err);
  }
}));

const topicSchema = z.object({ text: z.string().max(1000).nullable().optional(), audio: clipSchema.nullable().optional(), private: z.boolean().optional() });
router.post('/:eventId/topics', socialMutationLimiter, requireCsrf, action((req, personId) => addTopic(personId, req.params.eventId, topicSchema.parse(req.body)), 201));
router.delete('/:eventId/topics/:topicId', socialMutationLimiter, requireCsrf, action((req, personId) => removeTopic(personId, req.params.eventId, req.params.topicId)));

const roundSchema = z.object({ topicId: z.string().min(1).nullable().optional(), title: z.string().max(200).nullable().optional(), minutes: z.number().int(), instruction: clipSchema.nullable().optional() });
router.post('/:eventId/rounds', socialMutationLimiter, requireCsrf, action((req, personId) => startRound(personId, req.params.eventId, roundSchema.parse(req.body)), 201));
router.post('/:eventId/rounds/:roundId/join', socialMutationLimiter, requireCsrf, action((req, personId) => joinRound(personId, req.params.eventId, req.params.roundId)));
router.post('/:eventId/rounds/:roundId/voice', socialMutationLimiter, requireCsrf, action((req, personId) => sendVoice(personId, req.params.eventId, req.params.roundId, clipSchema.parse(req.body))));
router.post('/:eventId/rounds/:roundId/amen', socialMutationLimiter, requireCsrf, action((req, personId) => amenRound(personId, req.params.eventId, req.params.roundId)));
const mixSchema = clipSchema.extend({ voices: z.number().int().nonnegative() });
router.post('/:eventId/rounds/:roundId/mix', socialMutationLimiter, requireCsrf, action((req, personId) => sendMix(personId, req.params.eventId, req.params.roundId, mixSchema.parse(req.body))));

router.post('/:eventId/rounds/:roundId/mix-small', socialMutationLimiter, requireCsrf, action((req, personId) => sendSmallMix(personId, req.params.eventId, req.params.roundId, clipSchema.parse(req.body))));

// A listening link for one recording of the prayer card: ?what=topic|instruction|voice|mix&id=
router.get('/:eventId/audio', asyncHandler(async (req, res) => {
  const personId = await allowed(req, res);
  if (!personId) return;
  const what = String(req.query.what);
  if (!['topic', 'instruction', 'voice', 'mix', 'mixsmall'].includes(what)) return res.status(400).json({ error: 'Invalid request.' });
  try {
    const storageKey = await prayerAudioKey(personId, req.params.eventId, what as 'topic' | 'instruction' | 'voice' | 'mix' | 'mixsmall', String(req.query.id ?? ''));
    if (!isStorageConfigured()) return res.status(503).json({ error: 'Recordings are not available right now.' });
    const { url, expiresAt } = await createDownloadUrl({ storageKey });
    res.json({ url, expiresAt });
  } catch (err) {
    fail(res, err);
  }
}));

// ---- The room: steering, words, presence by itself, reactions, comments ----

const stepSchema = z.object({ step: z.enum(['WELCOME', 'MEDITATE', 'WORD', 'SHARING', 'TOPICS', 'PRAYER']) });
router.put('/:eventId/step', socialMutationLimiter, requireCsrf, action((req, personId) => setStep(personId, req.params.eventId, stepSchema.parse(req.body).step)));

// The live inside the room, on and off as often as the National Coordinator wants (in our app, or a YouTube live).
const liveOnSchema = z.discriminatedUnion('by', [
  z.object({ by: z.literal('app'), provider: z.enum(['livekit', 'agora', 'daily']).optional() }),
  z.object({ by: z.literal('youtube'), link: z.string().max(500).optional() }),
]);
router.post('/:eventId/live', socialMutationLimiter, requireCsrf, action((req, personId) => turnRoomLiveOn(personId, req.params.eventId, liveOnSchema.parse(req.body)), 201));
router.delete('/:eventId/live', socialMutationLimiter, requireCsrf, action((req, personId) => turnRoomLiveOff(personId, req.params.eventId)));

// The live teachings kept for whoever comes later.
router.get('/:eventId/recordings/:recordingId/url', asyncHandler(async (req, res) => {
  const personId = await allowed(req, res);
  if (!personId) return;
  try {
    const storageKey = await recordingKey(req.params.eventId, req.params.recordingId);
    if (!isStorageConfigured()) return res.status(503).json({ error: 'Recordings are not available right now.' });
    const { url, expiresAt } = await createDownloadUrl({ storageKey });
    res.json({ url, expiresAt });
  } catch (err) {
    fail(res, err);
  }
}));
router.delete('/:eventId/recordings/:recordingId', socialMutationLimiter, requireCsrf, action((req, personId) => removeRecording(personId, req.params.eventId, req.params.recordingId)));

// The meditation countdown, and the opening of the prayer requests: all the leader's.
router.post('/:eventId/meditation', socialMutationLimiter, requireCsrf, action((req, personId) => startMeditation(personId, req.params.eventId, z.object({ minutes: z.number().int() }).parse(req.body).minutes)));
router.post('/:eventId/meditation/adjust', socialMutationLimiter, requireCsrf, action((req, personId) => adjustMeditation(personId, req.params.eventId, z.object({ delta: z.number().int() }).parse(req.body).delta)));
router.post('/:eventId/meditation/finish', socialMutationLimiter, requireCsrf, action((req, personId) => finishMeditation(personId, req.params.eventId)));
router.put('/:eventId/topics/open', socialMutationLimiter, requireCsrf, action((req, personId) => setTopicsOpen(personId, req.params.eventId, z.object({ open: z.boolean() }).parse(req.body).open)));

const wordSchema = z.object({
  kind: z.enum(['WORD', 'CLOSING', 'LIGHT', 'CORRECTION', 'WELCOME', 'GUIDE', 'DIRECTION', 'TEACHING', 'PRAYER_CALL']),
  en: clipSchema.nullable().optional(),
  fr: clipSchema.nullable().optional(),
  note: z.string().max(4000).nullable().optional(),
  targetSharingId: z.string().min(1).nullable().optional(),
  play: z.enum(['now', 'next', 'after']).optional(),
});
router.post('/:eventId/words', socialMutationLimiter, requireCsrf, action((req, personId) => addWord(personId, req.params.eventId, wordSchema.parse(req.body)), 201));
router.post('/:eventId/close', socialMutationLimiter, requireCsrf, action((req, personId) => closeWithoutWord(personId, req.params.eventId)));

router.get('/:eventId/words/:wordId/url', asyncHandler(async (req, res) => {
  const personId = await allowed(req, res);
  if (!personId) return;
  try {
    const storageKey = await voiceKey(personId, req.params.eventId, 'WORD', req.params.wordId, req.query.lang === 'fr' ? 'fr' : 'en');
    if (!isStorageConfigured()) return res.status(503).json({ error: 'Recordings are not available right now.' });
    const { url, expiresAt } = await createDownloadUrl({ storageKey });
    res.json({ url, expiresAt });
  } catch (err) {
    fail(res, err);
  }
}));

// The live queue and the moderator's tools (the day's leaders; pausing a person is the central admin's alone).
const playSchema = z.object({ type: z.enum(['SHARING', 'WORD']), id: z.string().min(1), mode: z.enum(['now', 'next']) });
router.post('/:eventId/queue/play', socialMutationLimiter, requireCsrf, action((req, personId) => playControl(personId, req.params.eventId, playSchema.parse(req.body))));
router.post('/:eventId/queue/skip', socialMutationLimiter, requireCsrf, action((req, personId) => skip(personId, req.params.eventId)));
const pauseSchema = z.object({ paused: z.boolean() });
router.put('/:eventId/queue/paused', socialMutationLimiter, requireCsrf, action((req, personId) => setPaused(personId, req.params.eventId, pauseSchema.parse(req.body).paused)));
const moveSchema = z.object({ dir: z.enum(['up', 'down']) });
router.post('/:eventId/sharings/:sharingId/move', socialMutationLimiter, requireCsrf, action((req, personId) => moveSharing(personId, req.params.eventId, req.params.sharingId, moveSchema.parse(req.body).dir)));
const muteSchema = z.object({ type: z.enum(['SHARING', 'WORD']), id: z.string().min(1), muted: z.boolean(), tell: z.boolean().optional() });
router.post('/:eventId/mute', socialMutationLimiter, requireCsrf, action((req, personId) => muteItem(personId, req.params.eventId, muteSchema.parse(req.body))));
const suspendSchema = z.object({ personId: z.string().min(1), scope: z.enum(['ROOM', 'DAY', 'UNTIL_LIFTED']), tell: z.boolean().optional() });
router.post('/:eventId/suspend', socialMutationLimiter, requireCsrf, action((req, personId) => suspendPerson(personId, req.params.eventId, suspendSchema.parse(req.body))));
router.post('/:eventId/suspend/lift', socialMutationLimiter, requireCsrf, action((req, personId) => liftSuspension(personId, req.params.eventId, z.object({ personId: z.string().min(1) }).parse(req.body).personId)));

// "Still here" (every minute while the room is open on the screen): a light answer, no card.
router.post('/:eventId/here', requireCsrf, asyncHandler(async (req, res) => {
  const personId = await allowed(req, res);
  if (!personId) return;
  try {
    res.json(await ping(personId, req.params.eventId));
  } catch (err) {
    fail(res, err);
  }
}));
router.post('/:eventId/amen', socialMutationLimiter, requireCsrf, action((req, personId) => amen(personId, req.params.eventId)));

const reactSchema = z.object({ kind: z.string().min(1).max(20), target: z.object({ type: z.enum(['SHARING', 'WORD', 'ROUND']), id: z.string().min(1) }).nullable().optional() });
router.post('/:eventId/reactions', requireCsrf, action((req, personId) => { const b = reactSchema.parse(req.body); return react(personId, req.params.eventId, b.kind, b.target ?? null); }, 201));
const commentSchema = z.object({ body: z.string().max(1000) });
router.post('/:eventId/comments', requireCsrf, action((req, personId) => addComment(personId, req.params.eventId, commentSchema.parse(req.body).body), 201));
router.delete('/:eventId/comments/:commentId', socialMutationLimiter, requireCsrf, action((req, personId) => removeComment(personId, req.params.eventId, req.params.commentId)));

export default router;
