import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireRole } from '../lib/auth';
import { requireMember } from '../lib/memberAuth';
import { requireCsrf } from '../lib/csrf';
import { isCentralAdminPerson } from '../lib/centralAdmin';
import { leadershipMutationLimiter } from '../lib/rateLimit';
import { asyncHandler } from '../lib/asyncHandler';
import { recordAudit } from '../lib/audit';
import { findSplitChats, joinChats } from '../lib/joinChats';
import { dismissSuspect, findDuplicateSuspects } from '../lib/duplicateSuspects';
import { adminClinicStatus, adminSendsBookTo, adminSendsBookToAll, adminSendsMessageToHolders, adminSendsTestMessage, clinicAutoSendOn, clinicCommunities, clinicPeopleSearch, saveBookMessage, setClinicAutoSend } from '../lib/clinic';
import { clinicRhythm } from '../lib/examWorld';
import { assemblyHealth, leadersHealthIn } from '../lib/assemblyHealth';
import { adminReadsEnabled, chatsOfLeader, readLeaderChat, setAdminReads } from '../lib/chatOversight';
import { addEscalationMessage, escalationViewFor, escalationsForAdmin, type EscalationActor } from '../lib/escalations';
import { handOverPeople, leaderLoads, redistributeEvenly, releasePeople, shareUnassigned } from '../lib/followUpShare';
import { appointLeader, assembliesOverview, findPeople, leadersOf, makeLeaders, readyToLeadIn } from '../lib/cells';
import { describePerson, mergePeople } from '../lib/mergePeople';

// Cells for the central admin: every assembly with its size, leaders and
// how many are ready to lead; the "Ready to lead" list of one assembly; and
// one-tap appointment. The SAME three endpoints are offered twice: in the
// admin dashboard (admin sign-in) and in the central admin's own member
// profile (member sign-in) — one set of rules, so they never disagree.
type Actor = { id: string; email: string; personId?: string | null };

function buildCellsRouter(resolveActor: (req: Request) => Promise<Actor | null>) {
  const router = Router();

  router.get('/overview', asyncHandler(async (_req, res) => {
    res.json(await assembliesOverview());
  }));

  router.get('/ready-to-lead', asyncHandler(async (req, res) => {
    const communityId = z.string().min(1).safeParse(req.query.communityId);
    if (!communityId.success) return res.status(400).json({ error: 'communityId is required.' });
    res.json(await readyToLeadIn(communityId.data));
  }));

  const appointSchema = z.object({ personId: z.string().min(1), communityId: z.string().min(1) });
  router.post('/appoint', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const parsed = appointSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'personId and communityId are required.' });
    const actor = await resolveActor(req);
    if (!actor) return res.status(403).json({ error: 'Forbidden.' });
    const result = await appointLeader(parsed.data.personId, parsed.data.communityId, actor);
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    res.status(201).json({ id: result.id, leaderAccount: result.leaderAccount });
  }));

  // Make people leaders of an assembly in one step: adds them if needed, appoints them and gives them the Leader
  // account that opens their dashboard. People are found by name or number, or brought from another group's leaders.
  router.get('/people', asyncHandler(async (req, res) => {
    res.json({ items: await findPeople(String(req.query.search ?? '')) });
  }));

  router.get('/leaders-of', asyncHandler(async (req, res) => {
    const communityId = z.string().min(1).safeParse(req.query.communityId);
    if (!communityId.success) return res.status(400).json({ error: 'communityId is required.' });
    res.json({ items: await leadersOf(communityId.data) });
  }));

  router.post('/make-leaders', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const parsed = z.object({ communityId: z.string().min(1), personIds: z.array(z.string().min(1)).min(1).max(200) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Choose the assembly and at least one person.' });
    const actor = await resolveActor(req);
    if (!actor) return res.status(403).json({ error: 'Forbidden.' });
    const results = await makeLeaders(parsed.data.communityId, parsed.data.personIds, actor);
    if (!results) return res.status(404).json({ error: 'Assembly not found.' });
    res.status(201).json({ results });
  }));

  // Give the people nobody follows yet to the assembly's leaders: evenly by headcount, or to the leaders chosen and
  // up to a number each. `dryRun` only shows who would get how many.
  router.post('/share', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const parsed = z
      .object({
        communityId: z.string().min(1),
        leaderPersonIds: z.array(z.string().min(1)).max(500).optional(),
        perLeader: z.number().int().min(1).max(2000).optional(),
        dryRun: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'communityId is required.' });
    const actor = await resolveActor(req);
    if (!actor) return res.status(403).json({ error: 'Forbidden.' });
    const { communityId, ...options } = parsed.data;
    const result = await shareUnassigned(communityId, actor.id, options);
    if (!result.dryRun) {
      await recordAudit({ actorId: actor.id, actorEmail: actor.email, action: 'FOLLOW_UP_BULK_DISTRIBUTED', targetType: 'Community', targetId: communityId, metadata: { totalAssigned: result.assigned, remaining: result.remaining, perLeader: options.perLeader ?? null, chosenLeaders: options.leaderPersonIds?.length ?? null, via: 'share-by-headcount' } });
    }
    res.json(result);
  }));

  // The leaders of one assembly with how many people each follows and who is away.
  router.get('/leaders', asyncHandler(async (req, res) => {
    const communityId = z.string().min(1).safeParse(req.query.communityId);
    if (!communityId.success) return res.status(400).json({ error: 'communityId is required.' });
    res.json({ items: await leaderLoads(communityId.data) });
  }));

  // Hand every person (or the people of a leader in one assembly) to another leader, records and chat with them.
  router.post('/handover', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const parsed = z
      .object({ fromLeaderPersonId: z.string().min(1), communityId: z.string().min(1), toLeaderPersonId: z.string().min(1).optional() })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'fromLeaderPersonId and communityId are required.' });
    const actor = await resolveActor(req);
    if (!actor) return res.status(403).json({ error: 'Forbidden.' });
    const result = await handOverPeople({ ...parsed.data, fromLeaderId: parsed.data.fromLeaderPersonId, toLeaderId: parsed.data.toLeaderPersonId, actorUserId: actor.id });
    await recordAudit({ actorId: actor.id, actorEmail: actor.email, action: 'FOLLOW_UP_REASSIGNED', targetType: 'Community', targetId: parsed.data.communityId, metadata: { ...result, fromLeaderPersonId: parsed.data.fromLeaderPersonId, via: 'handover' } });
    res.json(result);
  }));

  // Take back everyone a leader follows in one assembly (to undo a mistaken or test assignment). Nothing is deleted.
  router.post('/release', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const parsed = z.object({ fromLeaderPersonId: z.string().min(1), communityId: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'fromLeaderPersonId and communityId are required.' });
    const actor = await resolveActor(req);
    if (!actor) return res.status(403).json({ error: 'Forbidden.' });
    const result = await releasePeople({ fromLeaderId: parsed.data.fromLeaderPersonId, communityId: parsed.data.communityId, actorUserId: actor.id });
    await recordAudit({ actorId: actor.id, actorEmail: actor.email, action: 'FOLLOW_UP_CLOSED', targetType: 'Community', targetId: parsed.data.communityId, metadata: { ...result, fromLeaderPersonId: parsed.data.fromLeaderPersonId, bulk: true, via: 'take-back' } });
    res.json(result);
  }));

  // Share the people of an assembly or group again, evenly, from the start (take back from its leaders, then share).
  router.post('/redistribute', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const parsed = z
      .object({ communityId: z.string().min(1), leaderPersonIds: z.array(z.string().min(1)).max(500).optional(), dryRun: z.boolean().optional() })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'communityId is required.' });
    const actor = await resolveActor(req);
    if (!actor) return res.status(403).json({ error: 'Forbidden.' });
    const { communityId, ...options } = parsed.data;
    const result = await redistributeEvenly(communityId, actor.id, options);
    if (!result.dryRun) {
      await recordAudit({ actorId: actor.id, actorEmail: actor.email, action: 'FOLLOW_UP_BULK_DISTRIBUTED', targetType: 'Community', targetId: communityId, metadata: { totalAssigned: result.assigned, takenBack: result.takenBack, chosenLeaders: options.leaderPersonIds?.length ?? null, via: 'redistribute-evenly' } });
    }
    res.json(result);
  }));

  // One person with two accounts: describe an account (to choose the one to keep), and merge the duplicate into it.
  // The role, the people he follows, who follows him, his assemblies, chats, posts and progress all continue on the kept
  // account. `dryRun` shows what would move and changes nothing.
  router.get('/merge-people/describe', asyncHandler(async (req, res) => {
    const personId = z.string().min(1).safeParse(req.query.personId);
    if (!personId.success) return res.status(400).json({ error: 'personId is required.' });
    const info = await describePerson(personId.data);
    if (!info) return res.status(404).json({ error: 'Account not found.' });
    res.json(info);
  }));

  router.post('/merge-people', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const parsed = z.object({ keepPersonId: z.string().min(1), mergePersonId: z.string().min(1), dryRun: z.boolean().optional(), signInEmail: z.enum(['keep', 'duplicate']).optional() }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Choose the account to keep and the duplicate to merge into it.' });
    const actor = await resolveActor(req);
    if (!actor) return res.status(403).json({ error: 'Forbidden.' });
    const result = await mergePeople(parsed.data.keepPersonId, parsed.data.mergePersonId, { dryRun: Boolean(parsed.data.dryRun), signInEmail: parsed.data.signInEmail });
    if (!result.ok) return res.status(400).json({ error: result.error });
    if (!result.dryRun) {
      await recordAudit({
        actorId: actor.id,
        actorEmail: actor.email,
        action: 'PEOPLE_MERGED',
        targetType: 'Person',
        targetId: parsed.data.keepPersonId,
        metadata: { keptPersonId: parsed.data.keepPersonId, merged: result.report.duplicate, droppedSignInEmail: result.report.droppedSignInEmail, signInEmail: result.report.signInEmail, summary: result.report.summary },
      });
    }
    res.json({ dryRun: result.dryRun, report: result.report });
  }));

  // Accounts that may be one person (same inbox written differently, same name, near-same phone). Only a suggestion list;
  // "Not the same person" hides a pair for good, "Merge" opens the merge tool with both chosen.
  router.get('/duplicate-suspects', asyncHandler(async (req, res) => {
    const actor = await resolveActor(req);
    if (!actor) return res.status(403).json({ error: 'Forbidden.' });
    res.json({ items: await findDuplicateSuspects() });
  }));

  router.post('/duplicate-suspects/dismiss', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const parsed = z.object({ personAId: z.string().min(1), personBId: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success || parsed.data.personAId === parsed.data.personBId) return res.status(400).json({ error: 'Choose the two accounts.' });
    const actor = await resolveActor(req);
    if (!actor) return res.status(403).json({ error: 'Forbidden.' });
    await dismissSuspect(parsed.data.personAId, parsed.data.personBId);
    await recordAudit({ actorId: actor.id, actorEmail: actor.email, action: 'DUPLICATE_DISMISSED', targetType: 'Person', targetId: parsed.data.personAId, metadata: { otherPersonId: parsed.data.personBId } });
    res.json({ ok: true });
  }));

  // Two people with TWO private chats between them (one started by each): list them, and join a pair into one chat.
  router.get('/split-chats', asyncHandler(async (req, res) => {
    const actor = await resolveActor(req);
    if (!actor) return res.status(403).json({ error: 'Forbidden.' });
    res.json({ items: await findSplitChats() });
  }));

  router.post('/split-chats/join', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const parsed = z.object({ keepId: z.string().min(1), dropId: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Choose the chat to join.' });
    const actor = await resolveActor(req);
    if (!actor) return res.status(403).json({ error: 'Forbidden.' });
    const result = await joinChats(parsed.data.keepId, parsed.data.dropId);
    if (!result.ok) return res.status(400).json({ error: result.error });
    await recordAudit({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'CHATS_JOINED',
      targetType: 'PrivateConversation',
      targetId: result.keepId,
      metadata: { keptChatId: result.keepId, joinedChatId: parsed.data.dropId, movedMessages: result.movedMessages },
    });
    res.json({ ok: true, movedMessages: result.movedMessages });
  }));

  // Hard questions from leaders: everything open or recent, one thread, and a reply.
  const asEscalationActor = (a: Actor): EscalationActor => ({ kind: 'ADMIN', userId: a.id, personId: a.personId ?? null });

  router.get('/escalations', asyncHandler(async (req, res) => {
    const actor = await resolveActor(req);
    if (!actor) return res.status(403).json({ error: 'Forbidden.' });
    res.json({ items: await escalationsForAdmin(asEscalationActor(actor)) });
  }));

  router.post('/escalations/:id/messages', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const parsed = z.object({ body: z.string().trim().min(1).max(4000) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Write a reply.' });
    const actor = await resolveActor(req);
    if (!actor) return res.status(403).json({ error: 'Forbidden.' });
    const id = String(req.params.id);
    const result = await addEscalationMessage(id, asEscalationActor(actor), parsed.data.body);
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    res.status(201).json({ item: await escalationViewFor(id, asEscalationActor(actor)) });
  }));

  // How each assembly is doing (green / yellow / red), rolled up the tree, and who is behind it.
  router.get('/health', asyncHandler(async (_req, res) => {
    res.json({ items: await assemblyHealth() });
  }));

  router.get('/health/:communityId/leaders', asyncHandler(async (req, res) => {
    res.json({ items: await leadersHealthIn(String(req.params.communityId)) });
  }));

  // Reading the follow-up chats between leaders and their people (read-only; nobody is told).
  router.get('/oversight/settings', asyncHandler(async (_req, res) => {
    res.json({ enabled: await adminReadsEnabled() });
  }));

  router.put('/oversight/settings', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const parsed = z.object({ enabled: z.boolean() }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'enabled must be true or false.' });
    const actor = await resolveActor(req);
    if (!actor) return res.status(403).json({ error: 'Forbidden.' });
    await setAdminReads(parsed.data.enabled);
    await recordAudit({ actorId: actor.id, actorEmail: actor.email, action: 'FOLLOW_UP_CHAT_OVERSIGHT_SETTING', targetType: 'Settings', targetId: 'singleton', metadata: { enabled: parsed.data.enabled } });
    res.json({ enabled: parsed.data.enabled });
  }));

  router.get('/oversight/leaders/:leaderPersonId/chats', asyncHandler(async (req, res) => {
    if (!(await adminReadsEnabled())) return res.status(403).json({ error: 'Reading follow-up chats is switched off.' });
    const actor = await resolveActor(req);
    if (!actor) return res.status(403).json({ error: 'Forbidden.' });
    const leaderPersonId = String(req.params.leaderPersonId);
    await recordAudit({ actorId: actor.id, actorEmail: actor.email, action: 'FOLLOW_UP_CHAT_OVERSIGHT_LIST', targetType: 'Person', targetId: leaderPersonId });
    res.json({ items: await chatsOfLeader(leaderPersonId) });
  }));

  router.get('/oversight/chats/:conversationId', asyncHandler(async (req, res) => {
    if (!(await adminReadsEnabled())) return res.status(403).json({ error: 'Reading follow-up chats is switched off.' });
    const actor = await resolveActor(req);
    if (!actor) return res.status(403).json({ error: 'Forbidden.' });
    const conversationId = String(req.params.conversationId);
    const chat = await readLeaderChat(conversationId);
    if (!chat) return res.status(404).json({ error: 'Chat not found.' });
    // Only the central admin's own access record; the leader and the person see nothing.
    await recordAudit({ actorId: actor.id, actorEmail: actor.email, action: 'FOLLOW_UP_CHAT_OVERSIGHT_READ', targetType: 'PrivateConversation', targetId: conversationId, metadata: { leaderPersonId: chat.leaderPersonId, memberPersonId: chat.memberPersonId } });
    res.json(chat);
  }));

  // The Dominion Clinic book: how many members have it, and send it to everyone who does not.
  router.get('/clinic', asyncHandler(async (_req, res) => {
    res.json({ ...(await adminClinicStatus()), autoSend: await clinicAutoSendOn() });
  }));

  // Choosing who gets the book: the assemblies (with how many have it), members found by name, and sending to either.
  router.get('/clinic/communities', asyncHandler(async (_req, res) => {
    res.json({ items: await clinicCommunities() });
  }));
  router.get('/clinic/people', asyncHandler(async (req, res) => {
    res.json({ items: await clinicPeopleSearch(String(req.query.search ?? '')) });
  }));
  const sendToSchema = z.object({ communityId: z.string().min(1).optional(), personIds: z.array(z.string().min(1)).max(500).optional() }).refine((v) => Boolean(v.communityId) !== Boolean(v.personIds?.length), { message: 'Choose an assembly or some members.' });
  router.post('/clinic/send', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const actor = await resolveActor(req);
    if (!actor) return res.status(403).json({ error: 'Forbidden.' });
    const parsed = sendToSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid request.' });
    const result = await adminSendsBookTo(actor.id, parsed.data);
    if (!result) return res.status(404).json({ error: 'There is no Dominion Clinic book open right now.' });
    await recordAudit({ actorId: actor.id, actorEmail: actor.email, action: 'CLINIC_BOOK_SENT', targetType: 'Settings', targetId: 'singleton', metadata: { ...result, communityId: parsed.data.communityId ?? null, people: parsed.data.personIds?.length ?? 0 } });
    res.json(result);
  }));
  // Automatic sending (to everyone two days after the book opens, to leaders at once): off until the central admin switches it on.
  router.put('/clinic/auto-send', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const actor = await resolveActor(req);
    if (!actor) return res.status(403).json({ error: 'Forbidden.' });
    const parsed = z.object({ on: z.boolean() }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid request.' });
    await setClinicAutoSend(parsed.data.on);
    await recordAudit({ actorId: actor.id, actorEmail: actor.email, action: 'CLINIC_AUTO_SEND_SET', targetType: 'Settings', targetId: 'singleton', metadata: { on: parsed.data.on } });
    res.json({ autoSend: parsed.data.on });
  }));

  router.post('/clinic/send-all', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const actor = await resolveActor(req);
    if (!actor) return res.status(403).json({ error: 'Forbidden.' });
    const result = await adminSendsBookToAll(actor.id);
    if (!result) return res.status(404).json({ error: 'There is no Dominion Clinic book open right now.' });
    await recordAudit({ actorId: actor.id, actorEmail: actor.email, action: 'CLINIC_BOOK_SENT_TO_ALL', targetType: 'Settings', targetId: 'singleton', metadata: { ...result } });
    res.json(result);
  }));

  // The message that goes with this month's book (English and French), and sending it to those who already have the book.
  router.put('/clinic/message', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const actor = await resolveActor(req);
    if (!actor) return res.status(403).json({ error: 'Forbidden.' });
    const parsed = z.object({ en: z.string().max(20000), fr: z.string().max(20000) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'The message is too long.' });
    if (!(await saveBookMessage(parsed.data))) return res.status(404).json({ error: 'There is no Dominion Clinic book open right now.' });
    await recordAudit({ actorId: actor.id, actorEmail: actor.email, action: 'CLINIC_BOOK_MESSAGE_SAVED', targetType: 'Settings', targetId: 'singleton', metadata: { en: parsed.data.en.length, fr: parsed.data.fr.length } });
    res.json({ ...(await adminClinicStatus()), autoSend: await clinicAutoSendOn() });
  }));
  // A test of the message to the central admin only (English and French), before sending it to everyone.
  router.post('/clinic/message/test', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const actor = await resolveActor(req);
    if (!actor) return res.status(403).json({ error: 'Forbidden.' });
    const result = await adminSendsTestMessage(actor.id);
    if (!result) return res.status(404).json({ error: 'There is no Dominion Clinic book open right now.' });
    if ('error' in result) return res.status(409).json({ error: result.error });
    res.json(result);
  }));
  router.post('/clinic/message/send', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const actor = await resolveActor(req);
    if (!actor) return res.status(403).json({ error: 'Forbidden.' });
    const result = await adminSendsMessageToHolders(actor.id);
    if (!result) return res.status(404).json({ error: 'There is no Dominion Clinic book open right now.' });
    await recordAudit({ actorId: actor.id, actorEmail: actor.email, action: 'CLINIC_BOOK_MESSAGE_SENT', targetType: 'Settings', targetId: 'singleton', metadata: { ...result } });
    res.json(result);
  }));

  // The Dominion Clinic rhythm: how often a new topic is taught, the days between exams, the questions in an exam.
  router.get('/clinic/settings', asyncHandler(async (_req, res) => {
    res.json(await clinicRhythm());
  }));

  const rhythmSchema = z.object({
    topicRhythm: z.enum(['DAILY', 'EVERY_2_DAYS', 'EVERY_3_DAYS', 'MORNING_EVENING']),
    examEveryDays: z.number().int().min(1).max(31),
    examQuestions: z.number().int().min(1).max(50),
  });
  router.put('/clinic/settings', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const parsed = rhythmSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Days between exams: 1 to 31. Questions per exam: 1 to 50.' });
    const actor = await resolveActor(req);
    if (!actor) return res.status(403).json({ error: 'Forbidden.' });
    const d = parsed.data;
    await prisma.settings.upsert({
      where: { id: 'singleton' },
      create: { id: 'singleton', clinicTopicRhythm: d.topicRhythm, clinicExamEveryDays: d.examEveryDays, clinicExamQuestions: d.examQuestions },
      update: { clinicTopicRhythm: d.topicRhythm, clinicExamEveryDays: d.examEveryDays, clinicExamQuestions: d.examQuestions },
    });
    await recordAudit({ actorId: actor.id, actorEmail: actor.email, action: 'CLINIC_RHYTHM_UPDATED', targetType: 'Settings', targetId: 'singleton', metadata: { ...d } });
    res.json(d);
  }));

  // The size of an assembly: when it is reached, newcomers go to a new assembly.
  const capacitySchema = z.object({ assemblyCapacity: z.number().int().min(10).max(5000) });
  router.put('/capacity', leadershipMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
    const parsed = capacitySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'assemblyCapacity must be a whole number from 10 to 5000.' });
    const actor = await resolveActor(req);
    if (!actor) return res.status(403).json({ error: 'Forbidden.' });
    const { assemblyCapacity } = parsed.data;
    await prisma.settings.upsert({
      where: { id: 'singleton' },
      create: { id: 'singleton', assemblyCapacity },
      update: { assemblyCapacity },
    });
    await recordAudit({
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'PLACEMENT_MODE_UPDATED',
      targetType: 'Settings',
      targetId: 'singleton',
      metadata: { assemblyCapacity },
    });
    res.json({ assemblyCapacity });
  }));

  return router;
}

// Admin dashboard (admin sign-in).
export const adminCellsRoutes = (() => {
  const router = Router();
  router.use(requireAuth, requireRole('ADMIN'));
  router.use(buildCellsRouter(async (req) => (req.user ? { id: req.user.id, email: req.user.email, personId: req.user.personId ?? null } : null)));
  return router;
})();

// The central admin's own member profile (member sign-in).
export const memberCentralCellsRoutes = (() => {
  const router = Router();
  router.use(requireMember);
  router.use(
    asyncHandler(async (req, res, next) => {
      if (!(await isCentralAdminPerson(req.member!.personId))) return res.status(403).json({ error: 'Forbidden.' });
      next();
    }),
  );
  router.use(
    buildCellsRouter(async (req) => {
      const user = await prisma.user.findUnique({ where: { personId: req.member!.personId }, select: { id: true, email: true, role: true, active: true } });
      return user && user.role === 'ADMIN' && user.active ? { id: user.id, email: user.email, personId: req.member!.personId } : null;
    }),
  );
  return router;
})();
