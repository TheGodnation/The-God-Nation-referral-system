import type { Request, Response, NextFunction } from 'express';
import type { IncomingMessage } from 'http';
import { prisma } from './prisma';
import { hashToken } from './auth';
import { aboutSignIn } from './viewerCache';
import { touchLastSeen } from './presence';

// The phone app's own sign-in (an access token in the Authorization header) accepted on the chat routes the native chat uses, with the
// very same rules as the website: the request becomes an ordinary member request (req.member), so every check in the chat code applies
// unchanged. A header token is not sent by the browser by itself, so such a request is not open to CSRF and needs no CSRF token.
// Only the paths below accept it: nothing else in the application is reachable with a phone token this way.
const ALLOWED = [
  /^\/api\/communities\/[A-Za-z0-9-]+\/conversation(\/|$)/,
  // The first step of sending a photo or voice message to an assembly chat (the private one lives under the private routes below).
  /^\/api\/communities\/[A-Za-z0-9-]+\/attachments\/authorize$/,
  /^\/api\/private-messages\/conversations(\/|$)/,
  // "Mark all as read" on the app's own Chats page.
  /^\/api\/private-messages\/read-all$/,
  // The live events (listening, raising a hand, the host's controls) from the phone app.
  /^\/api\/live-events(\/|$)/,
  /^\/api\/member\/me\/community-memberships$/,
  // The little card under a link in a chat, and the member's own invite code for the link of a shared gathering.
  /^\/api\/member\/link-preview$/,
  /^\/api\/member\/referrals\/links$/,
  // Reporting a message and blocking a person, from the app's own chat screen.
  /^\/api\/member\/reports$/,
  /^\/api\/member\/blocks(\/[A-Za-z0-9-]+)?$/,
  // Forwarding a message, and what its screen needs (the times of the chats, and whether the label may be left off).
  /^\/api\/chat\/forward(\/(options|activity))?$/,
  // The cards of a chat (a gathering, the rating of a teaching) and a student's chat with the National Coordinator (journey, conditions).
  /^\/api\/gatherings\/[A-Za-z0-9-]+$/,
  /^\/api\/member\/teaching-rota\/rate$/,
  // A member's own scripture teaching, recorded in the app's chat.
  /^\/api\/scripture-turns(\/|$)/,
  /^\/api\/member\/training\/(agreement|agree)$/,
  /^\/api\/member\/exam-world$/,
  // Pictures of people next to their messages (the route redirects to a short-lived signed link).
  /^\/api\/people\/[A-Za-z0-9-]+\/photo$/,
  // The picture of an assembly, at the top of its chat.
  /^\/api\/group-photos\/[A-Za-z0-9-]+$/,
];

declare global {
  namespace Express {
    interface Request {
      /** True when this request was signed in with the phone app's header token (not a cookie). */
      viaBearer?: boolean;
    }
  }
}

const BEARER = /^Bearer\s+([A-Za-z0-9_-]{20,200})$/;

/** The member behind a valid phone access token, or null. Never throws for a bad token. */
export async function memberFromAccessToken(token: string): Promise<NonNullable<Request['member']> | null> {
  const accessHash = hashToken(token);
  const found = await aboutSignIn(`app:${accessHash}`, async () => {
    const session = await prisma.mobileSession.findUnique({ where: { accessHash } });
    const account = session && (await prisma.memberAccount.findUnique({ where: { id: session.memberAccountId }, include: { person: true } }));
    return session && account ? { session, account, noted: 0 } : null;
  });
  const now = Date.now();
  if (!found) return null;
  const { session, account } = found;
  if (session.revokedAt || session.accessExpiresAt.getTime() <= now || session.expiresAt.getTime() <= now) return null;
  if (account.person.erasedAt || account.person.deletionRequestedAt) return null;
  const p = account.person;
  // Once for each reading of the sign-in, not at every request.
  const first = found.noted === 0;
  found.noted += 1;
  if (first) touchLastSeen(account.personId, p.lastSeenAt);
  if (first && now - session.lastUsedAt.getTime() > 60_000) prisma.mobileSession.update({ where: { id: session.id }, data: { lastUsedAt: new Date(now) } }).catch(() => {});
  return {
    memberAccountId: account.id,
    personId: account.personId,
    name: p.name,
    email: account.email,
    preferredLanguage: p.preferredLanguage,
    sex: p.sex ?? null,
    locationCountry: p.locationCountry,
    locationCity: p.locationCity,
    locationArea: p.locationArea,
    locationRegion: p.locationRegion,
    locationDivision: p.locationDivision,
    locationSubdivision: p.locationSubdivision,
    locationQuarter: p.locationQuarter,
    profileCompletedAt: p.profileCompletedAt,
    termsVersion: p.termsVersion,
    photoStorageKey: p.photoStorageKey,
    photoUpdatedAt: p.photoUpdatedAt,
    coverStorageKey: p.coverStorageKey,
    coverUpdatedAt: p.coverUpdatedAt,
    bio: p.bio,
    joinedAt: account.createdAt,
  };
}

/**
 * Runs after the cookie sign-in is read: when a phone token is sent for an allowed path, signs the request in with it. This holds even
 * when cookies came along too (the phone's web view shares its cookies with the app's own requests): a browser never adds an
 * Authorization header by itself, so a request that carries one is the app's own and needs no CSRF token.
 */
export async function loadMemberFromBearer(req: Request, res: Response, next: NextFunction) {
  try {
    const header = req.header('authorization');
    if (!header || !ALLOWED.some((re) => re.test(req.path.startsWith('/api') ? req.path : `/api${req.path}`))) return next();
    const m = BEARER.exec(header);
    if (!m) return res.status(401).json({ error: 'Not signed in.' });
    const member = await memberFromAccessToken(m[1]);
    if (!member) return res.status(401).json({ error: 'Not signed in.' });
    req.member = member;
    req.viaBearer = true;
    next();
  } catch (err) {
    next(err);
  }
}

/** For the live line: the person behind the phone token in the Authorization header of the opening request, or null. */
export async function personFromBearerHeader(req: IncomingMessage): Promise<string | null> {
  const m = BEARER.exec(String(req.headers.authorization ?? ''));
  if (!m) return null;
  return (await memberFromAccessToken(m[1]))?.personId ?? null;
}
