import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { prisma } from './prisma';
import { hashToken } from './auth';

// Sign-in for the phone app (the native shell). It is kept completely apart from the website's cookie sign-in:
//  - the phone app holds an access token (15 minutes) and a refresh token (replaced every time it is used), both random, only their hashes are stored;
//  - /api/mobile routes read only the Authorization header, never a cookie; every other route reads only the cookie, never this header;
//  - showing an old refresh token again (a copied token) ends that whole sign-in;
//  - the phone app's web view gets a normal website sign-in through a one-time code (see routes/mobileAuth.ts), never a copied cookie.

export const ACCESS_TTL_MS = 15 * 60 * 1000;
export const REFRESH_TTL_MS = 90 * 24 * 60 * 60 * 1000;
export const WEB_CODE_TTL_MS = 60 * 1000;
/** A repeat of the same token replacement within this time is a retry after a lost answer, not a copied token. */
export const REFRESH_RETRY_GRACE_MS = 60 * 1000;
export const MAX_SESSIONS_PER_ACCOUNT = 10;
export const MAX_DEVICES_PER_PERSON = 10;

declare global {
  namespace Express {
    interface Request {
      mobile?: { sessionId: string; memberAccountId: string; personId: string; name: string; email: string; preferredLanguage: string | null };
    }
  }
}

export const newSecret = (): string => crypto.randomBytes(32).toString('base64url');

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number; // seconds the access token lasts
}

/** Starts a phone sign-in for this account and returns its tokens. The oldest sign-ins beyond the limit are removed. */
export async function startMobileSession(memberAccountId: string, info: { deviceName?: string | null; platform?: string | null }): Promise<IssuedTokens> {
  const access = newSecret();
  const refresh = newSecret();
  const now = Date.now();
  await prisma.mobileSession.create({
    data: {
      memberAccountId,
      deviceName: info.deviceName?.slice(0, 80) ?? null,
      platform: info.platform?.slice(0, 20) ?? null,
      accessHash: hashToken(access),
      accessExpiresAt: new Date(now + ACCESS_TTL_MS),
      refreshHash: hashToken(refresh),
      expiresAt: new Date(now + REFRESH_TTL_MS),
    },
  });
  const all = await prisma.mobileSession.findMany({ where: { memberAccountId }, orderBy: { createdAt: 'desc' }, select: { id: true }, skip: MAX_SESSIONS_PER_ACCOUNT });
  if (all.length) await prisma.mobileSession.deleteMany({ where: { id: { in: all.map((s) => s.id) } } });
  return { accessToken: access, refreshToken: refresh, expiresIn: Math.floor(ACCESS_TTL_MS / 1000) };
}

export type RefreshOutcome = { ok: true; tokens: IssuedTokens } | { ok: false; reason: 'invalid' | 'revoked' };

/** Exchanges a refresh token for a new pair. The old refresh token stops working (except for a retry within a minute). */
export async function refreshMobileSession(refreshToken: string): Promise<RefreshOutcome> {
  const hash = hashToken(refreshToken);
  const now = Date.now();
  let session = await prisma.mobileSession.findUnique({ where: { refreshHash: hash } });
  let retry = false;
  if (!session) {
    const old = await prisma.mobileSession.findFirst({ where: { prevRefreshHash: hash } });
    if (!old) return { ok: false, reason: 'invalid' };
    if (old.revokedAt || now - old.rotatedAt.getTime() > REFRESH_RETRY_GRACE_MS) {
      // An old token shown again after the grace time: it was copied. End this sign-in.
      await prisma.mobileSession.update({ where: { id: old.id }, data: { revokedAt: old.revokedAt ?? new Date() } });
      await prisma.mobileDevice.deleteMany({ where: { mobileSessionId: old.id } });
      return { ok: false, reason: 'revoked' };
    }
    session = old;
    retry = true;
  }
  if (session.revokedAt) return { ok: false, reason: 'revoked' };
  if (session.expiresAt.getTime() <= now) return { ok: false, reason: 'invalid' };
  const account = await prisma.memberAccount.findUnique({ where: { id: session.memberAccountId }, include: { person: { select: { erasedAt: true, deletionRequestedAt: true } } } });
  if (!account || account.person.erasedAt || account.person.deletionRequestedAt) return { ok: false, reason: 'revoked' };

  const access = newSecret();
  const nextRefresh = newSecret();
  // Only one answer can replace a given token: the update names the token it expects to replace.
  const expected = retry ? { prevRefreshHash: hash } : { refreshHash: hash };
  const changed = await prisma.mobileSession.updateMany({
    where: { id: session.id, revokedAt: null, ...expected },
    data: {
      accessHash: hashToken(access),
      accessExpiresAt: new Date(now + ACCESS_TTL_MS),
      refreshHash: hashToken(nextRefresh),
      prevRefreshHash: hash,
      rotatedAt: new Date(now),
      lastUsedAt: new Date(now),
      expiresAt: new Date(now + REFRESH_TTL_MS),
    },
  });
  if (changed.count !== 1) return { ok: false, reason: 'invalid' };
  return { ok: true, tokens: { accessToken: access, refreshToken: nextRefresh, expiresIn: Math.floor(ACCESS_TTL_MS / 1000) } };
}

/** Ends one phone sign-in (and forgets its notification address). */
export async function endMobileSession(sessionId: string): Promise<void> {
  await prisma.mobileDevice.deleteMany({ where: { mobileSessionId: sessionId } });
  await prisma.mobileSession.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
}

/** Ends every phone sign-in of an account (password changed, account deleted). */
export async function endAllMobileSessions(memberAccountId: string): Promise<void> {
  await prisma.mobileDevice.deleteMany({ where: { session: { memberAccountId } } });
  await prisma.mobileSession.deleteMany({ where: { memberAccountId } });
}

/** Reads the Authorization header only (never a cookie). */
export async function requireMobile(req: Request, res: Response, next: NextFunction) {
  try {
    const header = req.header('authorization') ?? '';
    const match = /^Bearer\s+([A-Za-z0-9_-]{20,200})$/.exec(header);
    if (!match) return res.status(401).json({ error: 'Not signed in.' });
    const session = await prisma.mobileSession.findUnique({ where: { accessHash: hashToken(match[1]) } });
    const now = Date.now();
    if (!session || session.revokedAt || session.accessExpiresAt.getTime() <= now || session.expiresAt.getTime() <= now) {
      return res.status(401).json({ error: 'Not signed in.' });
    }
    const account = await prisma.memberAccount.findUnique({
      where: { id: session.memberAccountId },
      include: { person: { select: { id: true, name: true, preferredLanguage: true, erasedAt: true, deletionRequestedAt: true } } },
    });
    if (!account || account.person.erasedAt || account.person.deletionRequestedAt) return res.status(401).json({ error: 'Not signed in.' });
    req.mobile = {
      sessionId: session.id,
      memberAccountId: account.id,
      personId: account.person.id,
      name: account.person.name,
      email: account.email,
      preferredLanguage: account.person.preferredLanguage ?? null,
    };
    if (now - session.lastUsedAt.getTime() > 60_000) prisma.mobileSession.update({ where: { id: session.id }, data: { lastUsedAt: new Date(now) } }).catch(() => {});
    next();
  } catch (err) {
    next(err);
  }
}

/** Where the web view may land after the one-time code: only a page of the member app. */
export function safeLandingPath(to: unknown): string {
  const fallback = '/member/chats';
  if (typeof to !== 'string' || to.length > 300) return fallback;
  if (!/^\/member\/[A-Za-z0-9/_\-?=&.%]*$/.test(to) || to.includes('//') || to.includes('..')) return fallback;
  return to;
}
