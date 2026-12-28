import { announceJoined } from '../lib/joinNotice';
import { tellAddedPerson } from '../lib/notifications';
import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { searchPersonIds } from '../lib/personSearch';
import { isCentralAdminPerson } from '../lib/centralAdmin';
import { getAreaAncestors, formatAreaPath } from '../lib/geographicAreas';
import { positionTitle } from '../lib/areaSeats';
import { requireAuth, requireRole } from '../lib/auth';
import { adminSensitiveLimiter } from '../lib/rateLimit';
import { leaderSignInHelpLink, memberSignInHelpLink, type SignInHelpLink } from '../lib/signInHelp';
import { requireCsrf } from '../lib/csrf';
import { normalizeToE164 } from '../lib/phone';
import { parsePagination, paginatedResult } from '../lib/pagination';
import { recordAudit } from '../lib/audit';
import { DELETION_MODES, activeBlocksFor, blockContacts, eraseSignupTraces } from '../lib/contactBlocks';
import { asyncHandler } from '../lib/asyncHandler';
import { computeTrainingProgressForPerson } from '../lib/trainingProgress';

const router = Router();

router.use(requireAuth, requireRole('ADMIN'));

function includeTestData(req: any): boolean {
  return req.query.includeTestData === 'true';
}

const listQuerySchema = z.object({
  search: z.string().trim().min(1).max(200).optional(),
});

// GET /api/admin/people — search/filter, paginated. Each row includes only
// what the People list UI needs: a membership count — not the full
// membership list, which is fetched only when an Admin opens a specific
// person's detail.
router.get('/people', asyncHandler(async (req, res) => {
  const { page, pageSize, skip, take } = parsePagination(req);
  const q = listQuerySchema.parse(req.query);
  const testFilter = includeTestData(req) ? {} : { isTestData: false };

  // Every word typed must match somewhere (name without regard to accents or capitals, WhatsApp number even
  // when typed with spaces, or the email of the person or of their member account or leader account), in any order.
  const matchingIds = q.search ? await searchPersonIds(q.search, { includeTestData: includeTestData(req) }) : null;
  const where: Prisma.PersonWhereInput = {
    ...testFilter,
    // The empty placeholders left in chats by deleted accounts are nobody.
    erasedAt: null,
    ...(matchingIds ? { id: { in: matchingIds } } : {}),
  };

  const [total, people] = await Promise.all([
    prisma.person.count({ where }),
    prisma.person.findMany({
      where,
      include: {
        _count: { select: { communityMemberships: true, registrations: true } },
      },
      orderBy: { createdAt: 'desc' },
      skip,
      take,
    }),
  ]);

  // Leader accounts that match the search but are not linked to any person profile yet: they cannot be
  // picked for a role until they are linked, so the page says so instead of showing an empty list.
  const unlinkedLeaders = q.search
    ? await prisma.user.findMany({
        where: {
          role: 'LEADER',
          personId: null,
          AND: q.search
            .split(/\s+/)
            .filter(Boolean)
            .slice(0, 6)
            .map((word) => ({ OR: [{ name: { contains: word, mode: 'insensitive' as const } }, { email: { contains: word, mode: 'insensitive' as const } }] })),
        },
        select: { id: true, name: true, email: true },
        take: 5,
      })
    : [];

  res.json({ ...paginatedResult(people, total, page, pageSize), unlinkedLeaders });
}));

// GET /api/admin/people/:id — full detail for one Person.
router.get('/people/:id', asyncHandler(async (req, res) => {
  const person = await prisma.person.findUnique({
    where: { id: req.params.id },
    include: {
      communityMemberships: {
        include: { community: { select: { id: true, name: true } } },
        orderBy: { joinedAt: 'desc' },
      },
      registrations: {
        select: { id: true, language: true, pathway: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: 20,
      },
      users: { select: { id: true, name: true, email: true, role: true } },
      memberAccount: { select: { id: true, email: true, createdAt: true, lastLoginAt: true } },
    },
  });
  if (!person) return res.status(404).json({ error: 'Person not found.' });
  res.json(person);
}));

// GET /api/admin/people/:id/powers — everything this person can do as a leader, in one place: the central
// admin profile, the Leader account (which opens the "My Leadership Dashboard"), the assemblies they lead
// (Role Assignments), the places they represent, and the National Team. `notes` says what is missing, if anything.
router.get('/people/:id/powers', asyncHandler(async (req, res) => {
  const person = await prisma.person.findUnique({ where: { id: req.params.id }, select: { id: true, name: true } });
  if (!person) return res.status(404).json({ error: 'Person not found.' });

  const [central, leaderUser, roles, areas, team] = await Promise.all([
    isCentralAdminPerson(person.id),
    prisma.user.findUnique({ where: { personId: person.id }, select: { id: true, role: true, active: true, email: true } }),
    prisma.roleAssignment.findMany({
      where: { personId: person.id, status: 'ACTIVE' },
      include: { community: { select: { id: true, name: true, postingPolicy: true } } },
      orderBy: { assignedAt: 'asc' },
    }),
    prisma.areaLeadershipAssignment.findMany({
      where: { personId: person.id, status: 'ACTIVE' },
      include: { area: { select: { id: true, name: true, level: true } } },
      orderBy: { assignedAt: 'asc' },
    }),
    prisma.nationalTeamMember.findUnique({ where: { personId: person.id }, select: { title: true } }),
  ]);

  const assemblies = roles.filter((r) => r.community).map((r) => ({ communityId: r.community!.id, name: r.community!.name, since: r.assignedAt }));
  const areaPlaces = await Promise.all(
    areas.map(async (a) => ({
      areaId: a.area.id,
      level: a.area.level,
      title: positionTitle(a.area.level, a.seat, a.title),
      place: formatAreaPath(a.area, await getAreaAncestors(a.area.id)),
      since: a.assignedAt,
    })),
  );
  const leaderAccount = leaderUser && leaderUser.role === 'LEADER' ? { active: leaderUser.active, email: leaderUser.email } : null;
  const hasDashboard = Boolean(leaderAccount?.active);

  const notes: string[] = [];
  if (assemblies.length > 0 && !hasDashboard) notes.push('LEADS_ASSEMBLY_NO_LEADER_ACCOUNT');
  if (leaderAccount && !leaderAccount.active) notes.push('LEADER_ACCOUNT_INACTIVE');
  if (hasDashboard && assemblies.length === 0) notes.push('LEADER_ACCOUNT_NO_ASSEMBLY');
  if (hasDashboard) notes.push('SIGN_IN_AGAIN_ONCE');

  res.json({
    person,
    centralAdmin: central,
    leaderAccount,
    hasDashboard,
    assemblies,
    areas: areaPlaces,
    nationalTeamTitle: team?.title ?? null,
    notes,
  });
}));

// GET /api/admin/people/:id/training-progress — Phase 3E. Admin may inspect
// any Person's derived progress, regardless of Community/Geography scope. A
// Person with no eligible devotional returns a clean zero-value result
// (totalEligible: 0), never an error — only a genuinely nonexistent Person
// is a 404.
router.get('/people/:id/training-progress', asyncHandler(async (req, res) => {
  const person = await prisma.person.findUnique({ where: { id: req.params.id }, select: { id: true } });
  if (!person) return res.status(404).json({ error: 'Person not found.' });

  const progress = await computeTrainingProgressForPerson(person.id);
  res.json(progress);
}));

const createSchema = z.object({
  name: z.string().trim().min(1).max(200),
  whatsappNumber: z.string().trim().min(1).max(32),
  email: z
    .string()
    .trim()
    .email()
    .max(320)
    .optional()
    .or(z.literal('').transform(() => undefined)),
  preferredLanguage: z.enum(['en', 'fr']).optional(),
});

router.post('/people', requireCsrf, asyncHandler(async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid person.' });
  }
  const { name, whatsappNumber, email, preferredLanguage } = parsed.data;

  const normalized = normalizeToE164(whatsappNumber);
  if (!normalized) {
    return res.status(400).json({ error: 'Please enter a valid WhatsApp number, including country code.' });
  }

  const existing = await prisma.person.findUnique({ where: { whatsappNumber: normalized } });
  if (existing) {
    return res.status(409).json({ error: 'A person with this WhatsApp number already exists.', code: 'NUMBER_EXISTS' });
  }
  // A number or email kept out after a deletion cannot be added by hand either (allow it first, under Account deletions).
  if ((await activeBlocksFor(normalized, email)).length > 0) {
    return res.status(409).json({ error: 'This WhatsApp number or email was kept out after an earlier deletion. Allow it first under Account deletions.', code: 'KEPT_OUT' });
  }

  const created = await prisma.person.create({
    data: {
      name,
      whatsappNumber: normalized,
      email: email ?? null,
      preferredLanguage: preferredLanguage ?? 'en',
    },
  });

  await recordAudit({
    actorId: req.user!.id,
    actorEmail: req.user!.email,
    action: 'PERSON_CREATED',
    targetType: 'Person',
    targetId: created.id,
    metadata: { whatsappNumber: created.whatsappNumber },
  });

  res.status(201).json(created);
}));

const patchSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  whatsappNumber: z.string().trim().min(1).max(32).optional(),
  email: z
    .string()
    .trim()
    .email()
    .max(320)
    .optional()
    .nullable()
    .transform((v) => (v === undefined ? undefined : v ? v : null)),
  preferredLanguage: z.enum(['en', 'fr']).optional(),
});

router.patch('/people/:id', requireCsrf, asyncHandler(async (req, res) => {
  const { id } = req.params;
  const parsed = patchSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid request.' });
  }
  const d = parsed.data;

  const person = await prisma.person.findUnique({ where: { id } });
  if (!person) return res.status(404).json({ error: 'Person not found.' });

  let normalizedWhatsApp: string | undefined;
  if (d.whatsappNumber !== undefined) {
    const normalized = normalizeToE164(d.whatsappNumber);
    if (!normalized) {
      return res.status(400).json({ error: 'Please enter a valid WhatsApp number, including country code.' });
    }
    if (normalized !== person.whatsappNumber) {
      const existing = await prisma.person.findUnique({ where: { whatsappNumber: normalized } });
      if (existing) return res.status(409).json({ error: 'A person with this WhatsApp number already exists.', code: 'NUMBER_EXISTS' });
    }
    normalizedWhatsApp = normalized;
  }

  const updated = await prisma.person.update({
    where: { id },
    data: {
      ...(d.name !== undefined ? { name: d.name } : {}),
      ...(normalizedWhatsApp !== undefined ? { whatsappNumber: normalizedWhatsApp } : {}),
      ...(d.email !== undefined ? { email: d.email } : {}),
      ...(d.preferredLanguage !== undefined ? { preferredLanguage: d.preferredLanguage } : {}),
    },
  });

  await recordAudit({
    actorId: req.user!.id,
    actorEmail: req.user!.email,
    action: 'PERSON_UPDATED',
    targetType: 'Person',
    targetId: id,
    metadata: { changedKeys: Object.keys(req.body ?? {}) },
  });

  res.json(updated);
}));

// PATCH /api/admin/people/:id/sign-in-email — corrects a member's actual
// sign-in email (MemberAccount.email). This is deliberately separate from
// PATCH /people/:id above: that route only ever touches Person.email, a
// plain descriptive field with no bearing on authentication — it has never
// updated MemberAccount.email, so editing a Person's email there does NOT
// change where that member's 6-digit sign-in code is sent. A Person with no
// MemberAccount yet (never completed their own member sign-up) has nothing
// to correct here; 404 in that case rather than silently creating one,
// since Admin granting a login identity on someone's behalf is a distinct
// decision this route does not make.
const signInEmailSchema = z.object({ email: z.string().trim().email().max(320) });

router.patch('/people/:id/sign-in-email', requireCsrf, asyncHandler(async (req, res) => {
  const { id } = req.params;
  const parsed = signInEmailSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Please enter a valid email address.' });
  }
  const normalizedEmail = parsed.data.email.toLowerCase();

  const account = await prisma.memberAccount.findUnique({ where: { personId: id } });
  if (!account) {
    return res.status(404).json({ error: 'This person has no sign-in account yet — they have not completed member sign-up.' });
  }

  if (normalizedEmail !== account.email) {
    const owner = await prisma.memberAccount.findUnique({ where: { email: normalizedEmail } });
    if (owner) return res.status(409).json({ error: 'Another member already signs in with this email.' });
  }

  const updated = await prisma.memberAccount.update({
    where: { id: account.id },
    data: { email: normalizedEmail },
  });

  await recordAudit({
    actorId: req.user!.id,
    actorEmail: req.user!.email,
    action: 'MEMBER_SIGN_IN_EMAIL_UPDATED',
    targetType: 'MemberAccount',
    targetId: account.id,
    metadata: { personId: id, previousEmail: account.email, newEmail: normalizedEmail },
  });

  res.json({ id: updated.id, email: updated.email });
}));

// POST /api/admin/people/:id/sign-in-help — "Help them sign in" (see
// lib/signInHelp.ts). Never for the central admin's own profile, whose
// sign-in stays protected by the emailed code.
router.post('/people/:id/sign-in-help', adminSensitiveLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const person = await prisma.person.findUnique({
    where: { id: req.params.id },
    include: {
      memberAccount: { select: { id: true } },
      users: { select: { id: true, role: true, active: true } },
    },
  });
  if (!person || person.erasedAt) return res.status(404).json({ error: 'Person not found.' });
  if (person.users.some((u) => u.role === 'ADMIN')) {
    return res.status(409).json({ error: 'This is the central admin’s own profile; it signs in with the emailed code.', code: 'CENTRAL_ADMIN' });
  }

  let link: SignInHelpLink;
  if (person.memberAccount) {
    link = await memberSignInHelpLink(person.memberAccount.id, req.user!.id);
  } else {
    // No member sign-in yet, only a leader account: the leader page's own
    // "choose a new password" link.
    const leader = person.users.find((u) => u.role === 'LEADER' && u.active);
    if (leader) {
      link = await leaderSignInHelpLink(leader.id);
    } else {
      // Not signed up at all (for instance someone who cannot open their
      // email, so the emailed code never reaches them): the admin, who knows
      // them, opens the account here. They still choose their own password
      // with the link, then fill in their details like any new member.
      const parsedEmail = z.string().trim().toLowerCase().email().max(320).safeParse(req.body?.email ?? person.email);
      if (!parsedEmail.success) {
        return res.status(400).json({ error: 'Please enter the email this person will sign in with.', code: 'EMAIL_NEEDED' });
      }
      if (await prisma.memberAccount.findUnique({ where: { email: parsedEmail.data }, select: { id: true } })) {
        return res.status(409).json({ error: 'Another member already signs in with this email.', code: 'EMAIL_TAKEN' });
      }
      const account = await prisma.memberAccount.create({ data: { personId: person.id, email: parsedEmail.data } });
      if (!person.email) await prisma.person.update({ where: { id: person.id }, data: { email: parsedEmail.data } });
      await recordAudit({
        actorId: req.user!.id,
        actorEmail: req.user!.email,
        action: 'MEMBER_ACCOUNT_CREATED_BY_ADMIN',
        targetType: 'MemberAccount',
        targetId: account.id,
        metadata: { personId: person.id, email: parsedEmail.data },
      });
      link = await memberSignInHelpLink(account.id, req.user!.id);
    }
  }

  await recordAudit({
    actorId: req.user!.id,
    actorEmail: req.user!.email,
    action: 'SIGN_IN_HELP_LINK_CREATED',
    targetType: 'Person',
    targetId: person.id,
    metadata: { kind: link.kind, expiresAt: link.expiresAt.toISOString() },
  });

  res.json({ ...link, name: person.name, whatsappNumber: person.whatsappNumber, language: person.preferredLanguage });
}));

// DELETE /api/admin/people/:id — permanently removes a Person and
// everything tied to it (community memberships, registrations, the member
// sign-in account and sessions, posts, messages, etc. — see the Person
// relations in schema.prisma, all `onDelete: Cascade`). Meant for cleaning
// up test/placeholder records an Admin created by hand; there is no undo,
// so the client is expected to make the Admin confirm before calling this.
const deletePersonSchema = z.object({
  // Free to register again (the default), only with the admin's approval, or never (lib/contactBlocks.ts).
  mode: z.enum(DELETION_MODES as [string, ...string[]]).default('FREE'),
  note: z.string().trim().max(500).optional(),
});

router.delete('/people/:id', requireCsrf, asyncHandler(async (req, res) => {
  const { id } = req.params;
  const parsed = deletePersonSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid delete choice.' });
  const { mode, note } = parsed.data;
  const person = await prisma.person.findUnique({
    where: { id },
    select: { id: true, name: true, whatsappNumber: true, email: true, memberAccount: { select: { email: true } }, users: { select: { email: true } } },
  });
  if (!person) return res.status(404).json({ error: 'Person not found.' });

  await prisma.$transaction(async (tx) => {
    await blockContacts(tx, { mode: mode as (typeof DELETION_MODES)[number], contacts: { whatsappNumber: person.whatsappNumber, emails: [person.email, person.memberAccount?.email, ...person.users.map((u) => u.email)] }, personName: person.name, note, byUserId: req.user!.id });
    await eraseSignupTraces(tx, { personId: id, whatsappNumber: person.whatsappNumber });
    await tx.person.delete({ where: { id } });
  });

  await recordAudit({
    actorId: req.user!.id,
    actorEmail: req.user!.email,
    action: 'PERSON_DELETED',
    targetType: 'Person',
    targetId: id,
    metadata: { name: person.name, whatsappNumber: person.whatsappNumber, email: person.email, mode },
  });

  res.status(204).end();
}));

// ---------------------------------------------------------------------------
// Community membership (Phase 3A)
// ---------------------------------------------------------------------------

const addMembershipSchema = z.object({ communityId: z.string().min(1) });

router.post('/people/:id/community-memberships', requireCsrf, asyncHandler(async (req, res) => {
  const { id } = req.params;
  const parsed = addMembershipSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'communityId is required.' });
  }

  const person = await prisma.person.findUnique({ where: { id } });
  if (!person) return res.status(404).json({ error: 'Person not found.' });

  const community = await prisma.community.findUnique({ where: { id: parsed.data.communityId } });
  if (!community) return res.status(400).json({ error: 'Community not found.' });

  const existing = await prisma.communityMembership.findUnique({
    where: { personId_communityId: { personId: id, communityId: community.id } },
  });
  if (existing?.status === 'ACTIVE') {
    return res.status(409).json({ error: 'This person is already an active member of this community.' });
  }

  // Reactivating an existing (inactive) row rather than creating a
  // duplicate — the unique (personId, communityId) constraint is what
  // prevents duplicate active memberships in the same community.
  const membership = existing
    ? await prisma.communityMembership.update({
        where: { id: existing.id },
        data: { status: 'ACTIVE', joinedAt: new Date() },
        include: { community: { select: { id: true, name: true } } },
      })
    : await prisma.communityMembership.create({
        data: { personId: id, communityId: community.id },
        include: { community: { select: { id: true, name: true } } },
      });

  await announceJoined(community.id, [id]);
  await tellAddedPerson(id, community.id);
  await recordAudit({
    actorId: req.user!.id,
    actorEmail: req.user!.email,
    action: 'COMMUNITY_MEMBERSHIP_ADDED',
    targetType: 'Person',
    targetId: id,
    metadata: { communityId: community.id },
  });

  res.status(201).json(membership);
}));

const membershipStatusSchema = z.object({ status: z.enum(['ACTIVE', 'INACTIVE']) });

// PATCH /api/admin/community-memberships/:membershipId — addressed by its
// own id since a membership uniquely identifies its (person, community)
// pair; kept in this file since it's the other half of the Person <->
// Community relationship managed above.
router.patch('/community-memberships/:membershipId', requireCsrf, asyncHandler(async (req, res) => {
  const parsed = membershipStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'A valid status is required.' });
  }

  const membership = await prisma.communityMembership.findUnique({ where: { id: req.params.membershipId } });
  if (!membership) return res.status(404).json({ error: 'Membership not found.' });

  const updated = await prisma.communityMembership.update({
    where: { id: membership.id },
    data: { status: parsed.data.status },
    include: { community: { select: { id: true, name: true } } },
  });

  await recordAudit({
    actorId: req.user!.id,
    actorEmail: req.user!.email,
    action: 'COMMUNITY_MEMBERSHIP_STATUS_CHANGED',
    targetType: 'CommunityMembership',
    targetId: membership.id,
    metadata: { status: parsed.data.status },
  });

  res.json(updated);
}));

// ---------------------------------------------------------------------------
// Member Reassignment — atomic Community membership move.
//
// Moves one Person's ACTIVE membership from one Community directly to
// another, as a single transaction: never a state where the source
// membership was removed but the target was not created (or vice versa).
// Reuses the exact same "reactivate an existing row, hard unique constraint
// on (personId, communityId)" mechanism as POST .../community-memberships
// above — no new membership lifecycle. Deliberately touches ONLY
// CommunityMembership: RoleAssignment (leadership), GeographicAssignment,
// ResourceAccessGrant, PrivateConversation/Message, FollowUpAssignment, and
// every other domain are untouched by design — membership and leadership
// are separate systems in this codebase, and this endpoint must not
// silently move or alter leadership data.
// ---------------------------------------------------------------------------

class MembershipMoveConflictError extends Error {
  code: string;
  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

const moveMembershipSchema = z.object({
  fromCommunityId: z.string().min(1),
  toCommunityId: z.string().min(1),
});

router.post('/people/:id/community-memberships/move', requireCsrf, asyncHandler(async (req, res) => {
  const { id } = req.params;
  const parsed = moveMembershipSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'fromCommunityId and toCommunityId are required.' });
  }
  const { fromCommunityId, toCommunityId } = parsed.data;

  const person = await prisma.person.findUnique({ where: { id } });
  if (!person) return res.status(404).json({ error: 'Person not found.' });

  if (fromCommunityId === toCommunityId) {
    return res.status(400).json({ error: 'The source and destination Community cannot be the same.', code: 'SAME_COMMUNITY' });
  }

  // Community.active is a display-only toggle everywhere else in this
  // codebase (see adminCommunities.ts's own comment on the Headquarters
  // designation route) — this move deliberately imposes no active-status
  // gate either, matching that established rule rather than inventing one.
  const [fromCommunity, toCommunity] = await Promise.all([
    prisma.community.findUnique({ where: { id: fromCommunityId } }),
    prisma.community.findUnique({ where: { id: toCommunityId } }),
  ]);
  if (!fromCommunity) return res.status(400).json({ error: 'Source Community not found.', code: 'COMMUNITY_UNAVAILABLE' });
  if (!toCommunity) return res.status(400).json({ error: 'Target Community not found.', code: 'COMMUNITY_UNAVAILABLE' });

  const sourceMembership = await prisma.communityMembership.findUnique({
    where: { personId_communityId: { personId: id, communityId: fromCommunityId } },
  });
  if (!sourceMembership || sourceMembership.status !== 'ACTIVE') {
    return res
      .status(404)
      .json({ error: 'This person does not have an active membership in the source Community.', code: 'NOT_IN_SOURCE' });
  }

  const targetMembership = await prisma.communityMembership.findUnique({
    where: { personId_communityId: { personId: id, communityId: toCommunityId } },
  });
  if (targetMembership?.status === 'ACTIVE') {
    return res
      .status(409)
      .json({ error: 'This person already has an active membership in the destination Community.', code: 'ALREADY_IN_TARGET' });
  }

  let moved;
  try {
    moved = await prisma.$transaction(async (tx) => {
      // Atomic compare-and-swap, mirroring the resourceAccessGrant revoke
      // pattern: guards against a concurrent request having already moved
      // this exact membership out from under us between the read above and
      // this write.
      const deactivated = await tx.communityMembership.updateMany({
        where: { id: sourceMembership.id, status: 'ACTIVE' },
        data: { status: 'INACTIVE' },
      });
      if (deactivated.count !== 1) {
        throw new MembershipMoveConflictError(
          'This person does not have an active membership in the source Community.',
          'NOT_IN_SOURCE',
        );
      }

      // Reactivate an existing (inactive) target row rather than creating a
      // duplicate — identical to POST .../community-memberships above. A
      // concurrent request racing to create the same brand-new row instead
      // hits the (personId, communityId) unique constraint (P2002, caught
      // below), never a duplicate ACTIVE row.
      const target = targetMembership
        ? await tx.communityMembership.update({
            where: { id: targetMembership.id },
            data: { status: 'ACTIVE', joinedAt: new Date() },
            select: { id: true, status: true, joinedAt: true, community: { select: { id: true, name: true } } },
          })
        : await tx.communityMembership.create({
            data: { personId: id, communityId: toCommunityId },
            select: { id: true, status: true, joinedAt: true, community: { select: { id: true, name: true } } },
          });

      return target;
    });
  } catch (err) {
    if (err instanceof MembershipMoveConflictError) {
      return res.status(409).json({ error: err.message, code: err.code });
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      // Transaction rolled back automatically — the source membership is
      // still ACTIVE, exactly as if the move had never been attempted.
      return res
        .status(409)
        .json({ error: 'This person already has an active membership in the destination Community.', code: 'ALREADY_IN_TARGET' });
    }
    throw err;
  }

  await recordAudit({
    actorId: req.user!.id,
    actorEmail: req.user!.email,
    action: 'COMMUNITY_MEMBERSHIP_MOVED',
    targetType: 'Person',
    targetId: id,
    metadata: { fromCommunityId, toCommunityId },
  });

  await announceJoined(toCommunityId, [id]);
  await tellAddedPerson(id, toCommunityId);
  res.json(moved);
}));

export default router;
