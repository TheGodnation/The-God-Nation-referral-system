import express, { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { requireMember } from '../lib/memberAuth';
import { requireCsrf } from '../lib/csrf';
import { asyncHandler } from '../lib/asyncHandler';
import { liveActionLimiter, liveStateLimiter } from '../lib/rateLimit';
import { soundLine } from '../lib/liveSoundLog';
import { providerChoices } from '../lib/liveKit';
import { addCaption, captionsAfter } from '../lib/liveCaptions';
import { addPiece, finishRecording } from '../lib/liveRecording';
import {
  LiveError,
  callNext,
  callPerson,
  canStartIn,
  currentEventOf,
  endEvent,
  eventState,
  extendTurn,
  heartbeat,
  joinPass,
  lowerHand,
  raiseHand,
  removeHand,
  setDoor,
  letSpeak, mutePerson, setOpenMics,
  setTurnSeconds,
  startEvent,
  startTurn,
  stopTurn,
} from '../lib/liveEvents';

// /api/live-events — the live events (see lib/liveEvents.ts). Every call is by a signed-in member; the host's controls are checked again
// in the library (only the host of that event), and joining needs membership of the event's group.
const router = Router();
router.use(requireMember);

const who = (req: Request) => req.member!.personId;
const idOf = (req: Request) => String(req.params.id);

const startSchema = z.object({ communityId: z.string().min(1).max(64), title: z.string().trim().max(120).optional(), provider: z.enum(['livekit', 'agora', 'daily']).optional() });
const doorSchema = z.object({ open: z.boolean() });
const secondsSchema = z.object({ seconds: z.number().int() });
const personSchema = z.object({ personId: z.string().min(1).max(64) });
const handSchema = z.object({ handId: z.string().min(1).max(64) });

router.get('/current', liveStateLimiter, asyncHandler(async (req, res) => {
  const communityId = String(req.query.communityId ?? '');
  if (!communityId) return res.status(400).json({ error: 'A group is needed.' });
  res.json({ event: await currentEventOf(communityId, who(req)), canStart: await canStartIn(communityId, who(req)) });
}));

// Which sound services are set up (for the host's choice when starting an event) and which one is used unless another is picked.
router.get('/providers', liveStateLimiter, asyncHandler(async (_req, res) => {
  res.json({ providers: providerChoices() });
}));

router.post('/', liveActionLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = startSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'A group is needed.' });
  const ev = await startEvent({ hostPersonId: who(req), communityId: parsed.data.communityId, title: parsed.data.title ?? 'Live event', provider: parsed.data.provider });
  res.status(201).json({ id: ev.id });
}));

router.get('/:id/state', liveStateLimiter, asyncHandler(async (req, res) => {
  res.json(await eventState(idOf(req), who(req)));
}));

router.post('/:id/join', liveActionLimiter, requireCsrf, asyncHandler(async (req, res) => {
  res.json(await joinPass(idOf(req), who(req)));
}));

router.post('/:id/here', liveStateLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const live = await heartbeat(idOf(req), who(req));
  const line = live ? soundLine((req.body as { sound?: unknown } | undefined)?.sound, { eventId: idOf(req), personId: who(req), host: live.hostPersonId === who(req), userAgent: String(req.headers['user-agent'] ?? '') }) : null;
  if (line) console.log(line);
  res.json({ ok: true });
}));

// Live captions: a short clip of the voice of whoever speaks goes up; the captions after the last one a page has come back.
const captionLimiter = liveActionLimiter;
router.post('/:id/captions', captionLimiter, requireCsrf, express.raw({ type: () => true, limit: '2mb' }), asyncHandler(async (req, res) => {
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const result = await addCaption(idOf(req), who(req), body, String(req.headers['content-type'] ?? ''));
  res.status(result.added ? 201 : 200).json(result);
}));

router.get('/:id/captions', liveStateLimiter, asyncHandler(async (req, res) => {
  const after = Number.parseInt(String(req.query.after ?? '0'), 10);
  res.json({ captions: await captionsAfter(idOf(req), who(req), Number.isFinite(after) && after > 0 ? after : 0) });
}));

// The recording of a live held in a prayer room: the teacher's page sends it in small pieces, then says when everything is sent.
router.post('/:id/recording', liveActionLimiter, requireCsrf, express.raw({ type: () => true, limit: '3mb' }), asyncHandler(async (req, res) => {
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  await addPiece(idOf(req), who(req), { take: String(req.query.take ?? ''), seq: Number(req.query.seq), body, mime: String(req.headers['content-type'] ?? '') });
  res.status(201).json({ ok: true });
}));
router.post('/:id/recording/done', liveActionLimiter, requireCsrf, asyncHandler(async (req, res) => {
  await finishRecording(idOf(req), who(req));
  res.json({ ok: true });
}));

router.post('/:id/hand', liveActionLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const hand = await raiseHand(idOf(req), who(req));
  res.status(201).json({ handId: hand.id, status: hand.status });
}));

router.delete('/:id/hand', liveActionLimiter, requireCsrf, asyncHandler(async (req, res) => {
  await lowerHand(idOf(req), who(req));
  res.json({ ok: true });
}));

router.post('/:id/start-turn', liveActionLimiter, requireCsrf, asyncHandler(async (req, res) => {
  await startTurn(idOf(req), who(req));
  res.json({ ok: true });
}));

router.post('/:id/open-mics', liveActionLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const { open } = doorSchema.parse(req.body);
  await setOpenMics(idOf(req), who(req), open);
  res.json({ ok: true });
}));

// The host lets one person speak, or mutes them.
router.post('/:id/let-speak', liveActionLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = personSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Who should speak?' });
  await letSpeak(idOf(req), who(req), parsed.data.personId);
  res.json({ ok: true });
}));

router.post('/:id/mute', liveActionLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = personSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Who should be muted?' });
  await mutePerson(idOf(req), who(req), parsed.data.personId);
  res.json({ ok: true });
}));

router.post('/:id/door', liveActionLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = doorSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Open or closed?' });
  await setDoor(idOf(req), who(req), parsed.data.open);
  res.json({ ok: true });
}));

router.post('/:id/next', liveActionLimiter, requireCsrf, asyncHandler(async (req, res) => {
  await callNext(idOf(req), who(req));
  res.json({ ok: true });
}));

router.post('/:id/call', liveActionLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = personSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Who should speak?' });
  await callPerson(idOf(req), who(req), parsed.data.personId);
  res.json({ ok: true });
}));

router.post('/:id/stop', liveActionLimiter, requireCsrf, asyncHandler(async (req, res) => {
  await stopTurn(idOf(req), who(req));
  res.json({ ok: true });
}));

router.post('/:id/extend', liveActionLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = secondsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'How many seconds?' });
  await extendTurn(idOf(req), who(req), parsed.data.seconds);
  res.json({ ok: true });
}));

router.post('/:id/turn-seconds', liveActionLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = secondsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'How many seconds?' });
  await setTurnSeconds(idOf(req), who(req), parsed.data.seconds);
  res.json({ ok: true });
}));

router.post('/:id/remove', liveActionLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = handSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Who should be removed?' });
  await removeHand(idOf(req), who(req), parsed.data.handId);
  res.json({ ok: true });
}));

router.post('/:id/end', liveActionLimiter, requireCsrf, asyncHandler(async (req, res) => {
  await endEvent(idOf(req), who(req));
  res.json({ ok: true });
}));

// A rule of the live events that was not met is an answer, not a crash.
router.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (err instanceof LiveError) return res.status(err.status).json({ error: err.message, code: err.code });
  next(err);
});

export const liveEventRoutes = router;
