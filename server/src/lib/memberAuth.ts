import { touchLastSeen } from './presence';
import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { prisma } from './prisma';
import { aboutSignIn } from './viewerCache';
import { hashToken } from './auth';
import { isProd, MEMBER_SESSION_MAX_AGE_MS } from './env';
import type { Language } from '@prisma/client';

// Phase 3C: a session mechanism completely separate from the existing
// Admin/Leader `Session`/`sid` cookie — different cookie name, different
// table, different middleware, different request property (`req.member`,
// never `req.user`). There is no code path by which a MemberSession can
// ever populate `req.user` or vice versa, so a member session can never
// satisfy `requireAuth`/`requireRole` on the existing Admin/Leader routes
// (see the explicit regression tests in memberSessionIsolation.test.ts).
export const MEMBER_SESSION_COOKIE_NAME = 'msid';

declare global {
  namespace Express {
    interface Request {
      member?: {
        memberAccountId: string;
        personId: string;
        name: string;
        email: string;
        preferredLanguage: Language;
        sex: 'MALE' | 'FEMALE' | null;
        locationCountry: string | null;
        locationCity: string | null;
        locationArea: string | null;
        locationRegion: string | null;
        locationDivision: string | null;
        locationSubdivision: string | null;
        locationQuarter: string | null;
        profileCompletedAt: Date | null;
        termsVersion: string | null;
        photoStorageKey: string | null;
        photoUpdatedAt: Date | null;
        coverStorageKey: string | null;
        coverUpdatedAt: Date | null;
        bio: string | null;
        // When this member's account was created (the page notes are for people who joined in the last 30 days).
        joinedAt: Date;
      };
      memberSessionToken?: string;
    }
  }
}

export function generateMemberSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export async function createMemberSession(memberAccountId: string, res: Response) {
  const token = generateMemberSessionToken();
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + MEMBER_SESSION_MAX_AGE_MS);

  await prisma.memberSession.create({ data: { memberAccountId, tokenHash, expiresAt } });

  res.cookie(MEMBER_SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    maxAge: MEMBER_SESSION_MAX_AGE_MS,
    path: '/',
  });

  return token;
}

export async function destroyMemberSession(token: string) {
  const tokenHash = hashToken(token);
  await prisma.memberSession.deleteMany({ where: { tokenHash } });
}

/**
 * Loads the current member session (if any) and attaches req.member. Never
 * touches req.user. Safe to run globally, mirroring loadSession.
 */
export async function loadMemberSession(req: Request, res: Response, next: NextFunction) {
  try {
    const token = req.cookies?.[MEMBER_SESSION_COOKIE_NAME];
    if (!token || typeof token !== 'string') return next();

    const tokenHash = hashToken(token);
    const found = await aboutSignIn(`web:${tokenHash}`, async () => {
      const session = await prisma.memberSession.findUnique({ where: { tokenHash } });
      if (!session) return null;
      const account = await prisma.memberAccount.findUnique({ where: { id: session.memberAccountId }, include: { person: true } });
      return account ? { session, account, noted: 0 } : null;
    });
    if (!found || found.session.expiresAt < new Date()) return next();
    const { session, account } = found;

    req.member = {
      memberAccountId: account.id,
      personId: account.personId,
      name: account.person.name,
      email: account.email,
      preferredLanguage: account.person.preferredLanguage,
      sex: account.person.sex ?? null,
      locationCountry: account.person.locationCountry,
      locationCity: account.person.locationCity,
      locationArea: account.person.locationArea,
      locationRegion: account.person.locationRegion,
      locationDivision: account.person.locationDivision,
      locationSubdivision: account.person.locationSubdivision,
      locationQuarter: account.person.locationQuarter,
      profileCompletedAt: account.person.profileCompletedAt,
      termsVersion: account.person.termsVersion,
      photoStorageKey: account.person.photoStorageKey,
      photoUpdatedAt: account.person.photoUpdatedAt,
      coverStorageKey: account.person.coverStorageKey,
      coverUpdatedAt: account.person.coverUpdatedAt,
      bio: account.person.bio,
      joinedAt: account.createdAt,
    };
    req.memberSessionToken = token;
    // Once for each reading of the sign-in, not at every request.
    const first = found.noted === 0;
    found.noted += 1;
    if (first) touchLastSeen(account.personId, account.person.lastSeenAt);

    // Rolling sign-in: at most once a day, push the expiry 90 days ahead and
    // refresh the cookie, so someone who uses the app stays signed in.
    const now = Date.now();
    const renewDue = session.expiresAt.getTime() - now < MEMBER_SESSION_MAX_AGE_MS - 24 * 60 * 60 * 1000;
    const newExpiry = new Date(now + MEMBER_SESSION_MAX_AGE_MS);
    if (first || renewDue) prisma.memberSession
      .update({ where: { id: session.id }, data: { lastActivityAt: new Date(), ...(renewDue ? { expiresAt: newExpiry } : {}) } })
      .catch(() => {});
    if (renewDue) {
      res.cookie(MEMBER_SESSION_COOKIE_NAME, token, {
        httpOnly: true,
        secure: isProd,
        sameSite: 'lax',
        maxAge: MEMBER_SESSION_MAX_AGE_MS,
        path: '/',
      });
    }

    next();
  } catch (err) {
    next(err);
  }
}

export function requireMember(req: Request, res: Response, next: NextFunction) {
  if (!req.member) {
    console.warn('[member-auth] rejected: no member session', {
      path: req.path,
      hasMsidCookie: Boolean(req.cookies?.[MEMBER_SESSION_COOKIE_NAME]),
    });
    return res.status(401).json({ error: 'Member authentication required.' });
  }
  next();
}
