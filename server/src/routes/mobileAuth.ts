import crypto from 'crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { hashToken } from '../lib/auth';
import { asyncHandler } from '../lib/asyncHandler';
import { requireCsrf } from '../lib/csrf';
import { requireMember, createMemberSession } from '../lib/memberAuth';
import { recordAudit } from '../lib/audit';
import {
  startMobileSession,
  refreshMobileSession,
  endMobileSession,
  requireMobile,
  safeLandingPath,
  newSecret,
  WEB_CODE_TTL_MS,
  MAX_DEVICES_PER_PERSON,
} from '../lib/mobileAuth';

// The phone app's own sign-in (Phase 2 of the native app). Nothing here is used by the website or the current Android app.
// The website's cookie is never accepted here, and these tokens are never accepted by any other route.
const router = Router();

const limiter = (limit: number) => rateLimit({ windowMs: 60 * 1000, limit, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests. Please slow down.' } });

const startSchema = z.object({ deviceName: z.string().trim().max(80).optional(), platform: z.enum(['android', 'ios']).optional() });

// The member has signed in the usual way inside the app's web view (any method: password, code, Google). The app asks for its own tokens.
router.post('/auth/from-session', limiter(20), requireMember, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = startSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid request.' });
  const tokens = await startMobileSession(req.member!.memberAccountId, parsed.data);
  await recordAudit({ action: 'MOBILE_SESSION_STARTED', targetType: 'MemberAccount', targetId: req.member!.memberAccountId, metadata: { platform: parsed.data.platform ?? null } });
  res.setHeader('Cache-Control', 'no-store');
  res.json(tokens);
}));

// Signing in through the phone's own browser. Google refuses "Continue with Google" inside an app's web view, so the app opens a
// page of the website in the browser, with the SHA-256 of a secret only it knows. Once signed in there, the person taps to go back:
// the page asks for a short code bound to that SHA-256 and hands it to the app by its own kind of address. The code is worth nothing
// without the secret, so another app that caught the address could not use it, and a code made for somebody else's secret cannot be
// pushed into this phone's app.
const HANDOVER_TTL_MS = 2 * 60 * 1000;
router.post('/auth/handover', limiter(10), requireMember, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = z.object({ challenge: z.string().regex(/^[a-f0-9]{64}$/) }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid request.' });
  const code = newSecret();
  await prisma.mobileWebCode.create({ data: { memberAccountId: req.member!.memberAccountId, codeHash: hashToken(code), challenge: parsed.data.challenge, expiresAt: new Date(Date.now() + HANDOVER_TTL_MS) } });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ code, expiresIn: Math.floor(HANDOVER_TTL_MS / 1000) });
}));

router.post('/auth/handover/claim', limiter(20), asyncHandler(async (req, res) => {
  const parsed = z.object({ code: z.string().regex(/^[A-Za-z0-9_-]{20,200}$/), verifier: z.string().regex(/^[A-Za-z0-9_-]{32,200}$/), deviceName: startSchema.shape.deviceName, platform: startSchema.shape.platform }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid request.' });
  const { code, verifier, deviceName, platform } = parsed.data;
  const hash = hashToken(code);
  const challenge = crypto.createHash('sha256').update(verifier).digest('hex');
  // Only one request can use a code, and only with its own secret.
  const claim = await prisma.mobileWebCode.updateMany({ where: { codeHash: hash, challenge, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
  res.setHeader('Cache-Control', 'no-store');
  const refused = () => res.status(401).json({ error: 'Please sign in again.' });
  if (claim.count !== 1) return refused();
  const row = await prisma.mobileWebCode.findUnique({ where: { codeHash: hash }, include: { memberAccount: { include: { person: { select: { erasedAt: true, deletionRequestedAt: true } } } } } });
  if (!row || row.memberAccount.person.erasedAt || row.memberAccount.person.deletionRequestedAt) return refused();
  const tokens = await startMobileSession(row.memberAccountId, { deviceName, platform });
  await recordAudit({ action: 'MOBILE_SESSION_STARTED', targetType: 'MemberAccount', targetId: row.memberAccountId, metadata: { platform: platform ?? null, via: 'browser' } });
  res.json(tokens);
}));

// Which versions of the phone app are too old. Set on the server: APP_MIN_VERSION (older ones must update before going on) and
// APP_LATEST_VERSION (older ones see a friendly note), as Google Play's version codes. Not set: nobody is asked anything.
router.get('/app-version', limiter(60), (_req, res) => {
  const code = (v: string | undefined) => (/^\d{1,9}$/.test(String(v ?? '').trim()) ? Number(v) : 0);
  res.json({ min: code(process.env.APP_MIN_VERSION), latest: code(process.env.APP_LATEST_VERSION) });
});

router.post('/auth/refresh', limiter(60), asyncHandler(async (req, res) => {
  const parsed = z.object({ refreshToken: z.string().min(20).max(200) }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid request.' });
  const result = await refreshMobileSession(parsed.data.refreshToken);
  res.setHeader('Cache-Control', 'no-store');
  if (!result.ok) return res.status(401).json({ error: result.reason === 'revoked' ? 'Signed out.' : 'Not signed in.', reason: result.reason });
  res.json(result.tokens);
}));

// Signs out this phone: by the access token, or by the refresh token when the access token has already expired.
router.post('/auth/logout', limiter(30), asyncHandler(async (req, res) => {
  const header = /^Bearer\s+([A-Za-z0-9_-]{20,200})$/.exec(req.header('authorization') ?? '');
  const refresh = z.object({ refreshToken: z.string().min(20).max(200) }).safeParse(req.body ?? {});
  const session = header
    ? await prisma.mobileSession.findUnique({ where: { accessHash: hashToken(header[1]) } })
    : refresh.success
      ? await prisma.mobileSession.findUnique({ where: { refreshHash: hashToken(refresh.data.refreshToken) } })
      : null;
  if (session) await endMobileSession(session.id);
  res.json({ ok: true }); // the same answer whether or not it was known
}));

router.get('/me', requireMobile, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const m = req.mobile!;
  res.json({ personId: m.personId, name: m.name, email: m.email, preferredLanguage: m.preferredLanguage });
});

// A one-time code (60 seconds) with which the app opens its web view already signed in.
router.post('/auth/web-code', limiter(20), requireMobile, asyncHandler(async (req, res) => {
  const code = newSecret();
  await prisma.mobileWebCode.create({ data: { memberAccountId: req.mobile!.memberAccountId, codeHash: hashToken(code), expiresAt: new Date(Date.now() + WEB_CODE_TTL_MS) } });
  await prisma.mobileWebCode.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 60 * 60 * 1000) } } });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ code, expiresIn: Math.floor(WEB_CODE_TTL_MS / 1000) });
}));

// The web view opens this once with the code: it receives the usual website sign-in cookie and is sent on to a member page.
router.get('/enter', limiter(30), asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(code)) return res.redirect(302, '/member/login');
  const hash = hashToken(code);
  // Only one request can use a code: the claim names an unused, unexpired code.
  const claim = await prisma.mobileWebCode.updateMany({ where: { codeHash: hash, challenge: null, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
  if (claim.count !== 1) return res.redirect(302, '/member/login');
  const row = await prisma.mobileWebCode.findUnique({ where: { codeHash: hash }, include: { memberAccount: { include: { person: { select: { erasedAt: true, deletionRequestedAt: true } } } } } });
  if (!row || row.memberAccount.person.erasedAt || row.memberAccount.person.deletionRequestedAt) return res.redirect(302, '/member/login');
  await createMemberSession(row.memberAccountId, res);
  res.redirect(302, safeLandingPath(req.query.to));
}));

// The phone app's notification address (from Firebase on Android, Apple on iPhone).
const deviceSchema = z.object({ platform: z.enum(['android', 'ios']), pushToken: z.string().min(20).max(4096), appVersion: z.string().trim().max(40).optional() });

router.post('/devices', limiter(60), requireMobile, asyncHandler(async (req, res) => {
  const parsed = deviceSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid request.' });
  const { platform, pushToken, appVersion } = parsed.data;
  const m = req.mobile!;
  // One address belongs to one person: if the phone was handed to someone else, it moves to the person signed in now.
  await prisma.mobileDevice.upsert({
    where: { pushToken },
    create: { personId: m.personId, mobileSessionId: m.sessionId, platform, pushToken, appVersion: appVersion ?? null },
    update: { personId: m.personId, mobileSessionId: m.sessionId, platform, appVersion: appVersion ?? null },
  });
  const extra = await prisma.mobileDevice.findMany({ where: { personId: m.personId }, orderBy: { updatedAt: 'desc' }, select: { id: true }, skip: MAX_DEVICES_PER_PERSON });
  if (extra.length) await prisma.mobileDevice.deleteMany({ where: { id: { in: extra.map((d) => d.id) } } });
  // One plain line so it can be seen that a phone has registered (no address, no person).
  console.log('[native-push] device registered', { platform, appVersion: appVersion ?? null });
  res.json({ ok: true });
}));

router.delete('/devices', limiter(60), requireMobile, asyncHandler(async (req, res) => {
  const parsed = z.object({ pushToken: z.string().min(20).max(4096) }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid request.' });
  await prisma.mobileDevice.deleteMany({ where: { pushToken: parsed.data.pushToken, personId: req.mobile!.personId } });
  res.json({ ok: true });
}));

export default router;
