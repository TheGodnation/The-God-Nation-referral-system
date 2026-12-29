import { describe, expect, it } from 'vitest';
import { cameroonTime, coordinatorMessageOf, moreLabel, peopleSummary, teachingNowOf, teachingTodayOf } from '../core/chatTop';

const person = (id: string, extra: Record<string, unknown> = {}) => ({ personId: id, name: `Person ${id}`, photoUrl: null, isLeader: false, isYou: false, online: false, ...extra });

describe('the top of a group chat', () => {
  it('shows the leaders, then members who are online or have a photo, and counts the rest', () => {
    const people = [person('me', { isYou: true }), person('a'), person('b', { photoUrl: '/p/b' }), person('c', { online: true }), person('d'), person('boss', { isLeader: true })];
    const s = peopleSummary(people)!;
    expect(s.leaders.map((p) => p.personId)).toEqual(['boss']);
    expect(s.faces.map((p) => p.personId)).toEqual(['c', 'b', 'a']);
    expect(s).toMatchObject({ more: 2, total: 6 });
    expect(peopleSummary([person('alone')])).toBeNull();
    expect(peopleSummary(undefined)).toBeNull();
    expect([moreLabel(12), moreLabel(1500)]).toEqual(['+12', '+1.5K']);
  });

  it('takes the topic in the reader’s language, and the time of Cameroon', () => {
    const items = [{ personId: 'p', name: 'Teacher', firstMessageId: 'm1', topicEn: 'Faith', topicFr: 'La foi' }, { personId: 'q', name: 'No message yet' }];
    expect(teachingNowOf(items, true)).toEqual([{ personId: 'p', name: 'Teacher', photoUrl: null, topic: 'La foi', firstMessageId: 'm1' }]);
    expect(teachingNowOf(items, false)[0]!.topic).toBe('Faith');
    expect(teachingTodayOf([{ name: 'Teacher', startsAt: '2026-12-30T17:30:00Z', passed: true }, { name: '', startsAt: 'x' }])).toEqual([{ name: 'Teacher', startsAt: '2026-12-30T17:30:00Z', passed: true }]);
    expect(cameroonTime('2026-12-30T17:30:00Z')).toBe('18:30');
    expect(cameroonTime('2026-12-30T23:05:00Z')).toBe('00:05');
  });

  it('announces only an unread message from the National Coordinator or Headquarters', () => {
    const rows = [
      { id: '1', unreadCount: 4, otherPartyName: 'A friend' },
      { id: '2', unreadCount: 0, otherPartyBadge: 'NATIONAL_COORDINATOR' },
      { id: '3', unreadCount: 2, otherPartyType: 'CENTRAL_AUTHORITY', otherPartyName: null },
    ];
    expect(coordinatorMessageOf(rows)).toEqual({ id: '3', name: 'Headquarters', photoUrl: null, count: 2 });
    expect(coordinatorMessageOf(rows.slice(0, 2))).toBeNull();
  });
});
