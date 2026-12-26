import { describe, expect, it, vi } from 'vitest';
import { forwardBody, targetsFrom, toggleTarget } from '../core/forward';
import { ChatSync } from '../core/chatSync';
import { t } from '../core/texts';

const groups = { items: [{ communityId: 'g1', communityName: 'Douala', status: 'ACTIVE' }, { communityId: 'g2', communityName: 'Bonn', status: 'ACTIVE' }, { communityId: 'g3', communityName: 'Left', status: 'REMOVED' }] };
const privates = { items: [{ id: 'c1', otherPartyType: 'MEMBER', otherPartyName: 'Mary', otherPartyPhotoUrl: '/p.jpg', lastMessage: { createdAt: '2026-12-26T10:00:00Z' } }, { id: 'c2', otherPartyType: 'CENTRAL_AUTHORITY', createdAt: '2026-12-01T10:00:00Z' }] };
const activity = { groups: { g1: '2026-12-26T12:00:00Z' } };

describe('choosing where to forward', () => {
  it('puts the chats used last first, assemblies and people together, and leaves out assemblies that were left', () => {
    expect(targetsFrom(groups, privates, activity).map((c) => [c.key, c.name])).toEqual([['g1', 'Douala'], ['p:c1', 'Mary'], ['p:c2', 'Headquarters'], ['g2', 'Bonn']]);
    expect(targetsFrom(null, null, null)).toEqual([]);
  });

  it('never chooses more than five', () => {
    const five = ['a', 'b', 'c', 'd', 'e'];
    expect(toggleTarget(five, 'f')).toEqual(five);
    expect(toggleTarget(five, 'c')).toEqual(['a', 'b', 'd', 'e']);
  });

  it('asks the server in its own words', () => {
    expect(forwardBody('p:c1', 'm1', ['g1', 'p:c2'])).toEqual({ source: { kind: 'private', chatId: 'c1', messageId: 'm1' }, targets: [{ kind: 'group', chatId: 'g1' }, { kind: 'private', chatId: 'c2' }] });
    expect(forwardBody('g1', 'm1', ['g2'], false)).toMatchObject({ markForwarded: false });
  });
});

describe('forwarding', () => {
  const make = (fetchFn: any) => new ChatSync({ store: {} as never, origin: 'https://x.example', fetchFn, accessToken: async () => 'T' });
  const answer = (json: unknown, ok = true) => ({ ok, status: ok ? 200 : 403, json: async () => json });

  it('is asked once only: a lost answer is said, never tried again by itself', async () => {
    const lost = vi.fn().mockRejectedValue(new Error('offline'));
    expect(await make(lost).forward('g1', 'm1', ['g2'])).toBe(t('forward_unsure'));
    expect(lost).toHaveBeenCalledTimes(1);
    expect(await make(vi.fn().mockResolvedValue(answer({ sent: [] }))).forward('g1', 'm1', ['g2'])).toBeNull();
    expect(await make(vi.fn().mockResolvedValue(answer({ error: 'You cannot send messages to one of these chats.' }, false))).forward('g1', 'm1', ['g2'])).toMatch(/cannot send/);
  });

  it('still shows the chats when only part of the list could be loaded, and says so when nothing could', async () => {
    const part = vi.fn(async (url: string) => (url.includes('memberships') ? answer(groups) : url.includes('options') ? answer({ canHideLabel: true }) : Promise.reject(new Error('slow'))));
    expect(await make(part).forwardChoices()).toMatchObject({ canHideLabel: true, targets: [{ key: 'g2' }, { key: 'g1' }] });
    expect(await make(vi.fn().mockRejectedValue(new Error('offline'))).forwardChoices()).toBeNull();
  });
});
