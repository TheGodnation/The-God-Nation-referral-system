import { describe, it, expect } from 'vitest';
import { prisma } from '../lib/prisma';
import { groupsJustAddedTo } from '../lib/justAdded';
import { tellAddedPerson } from '../lib/notifications';
import { getOrCreateConversation, markCommunityConversationRead } from '../lib/communityConversation';

// The green "You have been added to a new group" card: a group added later, not opened yet.
let n = 0;
const DAY = 24 * 60 * 60 * 1000;
const person = () => prisma.person.create({ data: { name: `Added ${++n}`, whatsappNumber: `+2378600${String(n).padStart(5, '0')}` } });
const group = () => prisma.community.create({ data: { name: `JustAdded ${++n}-${Date.now()}` } });
const join = (personId: string, communityId: string, ago: number) =>
  prisma.communityMembership.create({ data: { personId, communityId, joinedAt: new Date(Date.now() - ago), createdAt: new Date(Date.now() - ago) } });
const mine = (personId: string) => prisma.communityMembership.findMany({ where: { personId } });

describe('Groups a member was just added to', () => {
  it('never the first group given at sign-up', async () => {
    const p = await person();
    await join(p.id, (await group()).id, 60_000);
    expect(await groupsJustAddedTo(p.id, await mine(p.id))).toEqual(new Set());
  });

  it('a group added later counts until its chat is opened', async () => {
    const p = await person();
    await join(p.id, (await group()).id, 30 * DAY);
    const added = await group();
    await join(p.id, added.id, 60_000);
    expect(await groupsJustAddedTo(p.id, await mine(p.id))).toEqual(new Set([added.id]));

    const conversation = await getOrCreateConversation(added.id);
    await markCommunityConversationRead(p.id, conversation.id, new Date());
    expect(await groupsJustAddedTo(p.id, await mine(p.id))).toEqual(new Set());
  });

  it('not a group added long ago, nor one they were taken out of', async () => {
    const p = await person();
    await join(p.id, (await group()).id, 60 * DAY);
    await join(p.id, (await group()).id, 20 * DAY);
    const left = await group();
    await join(p.id, left.id, 60_000);
    await prisma.communityMembership.updateMany({ where: { personId: p.id, communityId: left.id }, data: { status: 'INACTIVE' } });
    expect(await groupsJustAddedTo(p.id, await mine(p.id))).toEqual(new Set());
  });

  it('someone added by hand is told, with the group in their bell', async () => {
    const p = await person();
    const g = await group();
    await tellAddedPerson(p.id, g.id);
    const note = await prisma.notification.findFirst({ where: { recipientPersonId: p.id, type: 'ADDED_TO_ASSEMBLY' } });
    expect(note?.targetId).toBe(g.id);
  });
});
