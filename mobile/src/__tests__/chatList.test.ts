import { afterEach, describe, expect, it, vi } from 'vitest';
import { arrange, founderMessage, greeting, lastLine, listRows, listTime, nameOf, newestFirst, number, rowKey, unreadIn, type Membership, type PrivateChat } from '../core/chatList';
import { ListSync } from '../core/listSync';
import { chatOfPath } from '../core/chatKey';
import { openPageScript, parseFromWeb } from '../core/bridge';
import { setLang } from '../core/texts';

const g = (communityId: string, communityName: string, over: Partial<Membership> = {}): Membership => ({ communityId, communityName, status: 'ACTIVE', generation: 3, ...over });
const last = (createdAt: string, over: object = {}) => ({ senderName: 'Ada B', isOwn: false, body: 'Hello', attachmentMimeType: null, createdAt, ...over });
const chat = (id: string, over: Partial<PrivateChat> = {}): PrivateChat => ({ id, createdAt: '2026-12-01T00:00:00Z', otherPartyType: 'MEMBER', otherPartyName: `Name ${id}`, unreadCount: 0, ...over });
afterEach(() => setLang('en'));

describe('the order of the assemblies', () => {
  const all = [g('z', 'Zion'), g('b', 'Bethel'), g('ld', 'Leadership Development'), g('hq', '|| HQ ASSEMBLY ||', { generation: 0 }), g('co', 'Coordination Team', { generation: 0 }), g('off', 'Closed', { status: 'INACTIVE' }), g('x', 'Another', { asCoordinator: true })];
  it('the three important ones first, the others folded with the newest message on top, those only looked after last', () => {
    const r = arrange(all, { z: { unreadCount: 0, lastMessage: last('2026-12-27T10:00:00Z') }, b: { unreadCount: 0, lastMessage: last('2026-12-20T10:00:00Z') } });
    expect(r.first.map((m) => m.communityId)).toEqual(['hq', 'co', 'ld']);
    expect(r.folded.map((m) => m.communityId)).toEqual(['z', 'b']);
    expect(r.coordinator.map((m) => m.communityId)).toEqual(['x']);
  });
  it('someone in ordinary assemblies sees the first two', () => {
    expect(arrange([g('a', 'A'), g('b', 'B'), g('c', 'C')], {}).first).toHaveLength(2);
  });
});

describe('the page from top to bottom', () => {
  const base = { groups: [g('hq', 'Headquarters', { generation: 0 }), g('a', 'A'), g('b', 'B')], metas: { a: { unreadCount: 2 }, b: { unreadCount: 5, name: 'Bee' } }, chats: [chat('1', { unreadCount: 1 })], total: 1, open: false, askForNotifications: false };
  it('names the folded assemblies with news; opened, they are all there', () => {
    const rows = listRows(base);
    expect(rows.map(rowKey)).toEqual(['hero', 'markall', 'h:groups', 'g:hq', 'g:a', 'more', 'newin', 'h:private', 'p:1', 'find', 'rest']);
    expect(rows.find((r) => r.type === 'newin')).toEqual({ type: 'newin', groups: [{ id: 'b', name: 'Bee', count: 5 }] });
    expect(listRows({ ...base, open: true }).map(rowKey)).toContain('g:b');
    expect(unreadIn(base)).toEqual({ groups: 7, privates: 1, all: 8 });
  });
  it('before anything is known, without an assembly, and with more chats on the server', () => {
    expect(listRows({ ...base, groups: null, metas: {}, chats: null, total: 0, askForNotifications: true }).map(rowKey)).toEqual(['hero', 'notify', 'h:groups', 'loading', 'h:private', 'rest']);
    expect(listRows({ ...base, groups: [], metas: {}, chats: [], total: 0 }).map(rowKey)).toEqual(['hero', 'h:groups', 'noassembly', 'h:private', 'find', 'rest']);
    expect(listRows({ ...base, total: 130 }).map(rowKey)).toContain('older');
  });
});

describe('the words', () => {
  it('the latest message in one line', () => {
    expect(lastLine(last('x', { body: '*Good*\n news' }))).toBe('Good news');
    expect(lastLine(last('x', { body: null, attachmentMimeType: 'audio/mp4' }))).toBe('🎙️ Voice message');
    expect(lastLine(last('x', { deleted: true, deletedBySender: false }))).toContain('removed');
    expect(lastLine(last('x', { deleted: true, isOwn: true }))).toBe('🚫 You deleted this message');
  });
  it('time, name, greeting, numbers, and the sign of the National Coordinator', () => {
    const now = new Date('2026-12-27T15:00:00').getTime();
    expect([listTime('2026-12-27T09:05:00', now), listTime('2026-12-26T09:05:00', now), listTime('2026-12-01T09:05:00', now), listTime('x', now)]).toEqual(['09:05', 'Yesterday', '01/12/26', '']);
    const me = { firstName: 'Ada', photoUrl: null, sex: null, isNew: false, leaderId: null };
    expect([greeting(me, 9), greeting(me, 13), greeting(me, 20), greeting({ ...me, isNew: true }, 9), greeting(null, 9)]).toEqual(['Good morning, Ada', 'Good afternoon, Ada', 'Good evening, Ada', 'Welcome, Ada', 'Good morning']);
    expect(number(1240)).toBe('1,240');
    const hq = chat('h', { otherPartyType: 'CENTRAL_AUTHORITY', unreadCount: 1 });
    expect(founderMessage([chat('1', { unreadCount: 3 }), hq])).toBe(hq);
    expect(founderMessage([{ ...hq, unreadCount: 0 }])).toBeNull();
    expect(nameOf(hq)).toBe('Headquarters');
    expect(newestFirst([chat('1'), chat('2', { lastMessage: last('2026-12-27T10:00:00Z') })]).map((c) => c.id)).toEqual(['2', '1']);
  });
});

describe('bringing and keeping it', () => {
  function make(fetchFn: any) {
    const kept = new Map<string, string>();
    const store = { getMeta: (k: string) => kept.get(k) ?? null, setMeta: (k: string, v: string) => void kept.set(k, v) };
    return new ListSync({ store, origin: 'https://x.example', fetchFn, accessToken: async () => 'T' });
  }
  it('keeps what came for the next opening, and what was kept stays when the network is gone', async () => {
    let up = true;
    const s = make(vi.fn(async (u: string) => {
      if (!up) throw new Error('offline');
      const body = u.includes('memberships') ? { items: [g('a', 'A')] } : u.includes('/communities/') ? { unreadCount: 2, name: 'A', pins: [{ body: 'long' }], faces: [], lastMessage: last('2026-12-27T10:00:00Z', { body: 'x'.repeat(900) }) } : { items: [chat('1')], pagination: { total: 1 } };
      return { ok: true, status: 200, json: async () => body };
    }));
    expect(await s.groups()).toHaveLength(1);
    const got: string[] = [];
    await s.metas(['a', 'b', 'c', 'd', 'e'], (id) => got.push(id));
    expect(got.sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(await s.chats()).toMatchObject({ total: 1 });
    up = false;
    expect(await s.groups()).toBeNull();
    expect(await s.chats()).toBeNull();
    await s.metas(['a'], () => { throw new Error('nothing came'); });
    expect(await s.readAll()).toBe(false);
    expect(s.keptGroups()).toHaveLength(1);
    expect(s.keptMetas().a).toMatchObject({ unreadCount: 2, name: 'A' });
    expect(s.keptMetas().a!.lastMessage!.body).toHaveLength(300);
    expect(JSON.stringify(s.keptMetas())).not.toContain('pins');
    expect(s.keptChats()!.items).toHaveLength(1);
  });
});

describe('between the website and the app', () => {
  it('knows the chat of a page, and nothing else', () => {
    expect(chatOfPath('/member/chats/group/g-1')).toBe('g-1');
    expect(chatOfPath('/member/chats/private/c1')).toBe('p:c1');
    for (const p of ['/member/chats', '/member/chats/group/g1/info', '/member/chats/group/g1?web=1', '/x/member/chats/group/g1', '']) expect(chatOfPath(p)).toBeNull();
  });
  it('reads who is signed in, strictly', () => {
    expect(parseFromWeb({ type: 'gn-chats', show: true, lang: 'fr', firstName: 'Ada', photoUrl: '/api/people/p1/photo?v=1', sex: 'FEMALE', isNew: false, leaderId: 'l1' })).toEqual({ type: 'gn-chats', show: true, off: false, lang: 'fr', me: { firstName: 'Ada', photoUrl: '/api/people/p1/photo?v=1', sex: 'FEMALE', isNew: false, leaderId: 'l1' } });
    expect(parseFromWeb({ type: 'gn-chats', show: true, firstName: 'Ada', photoUrl: 'https://evil.example/a', sex: 'x', leaderId: '../x' })).toMatchObject({ me: { photoUrl: null, sex: null, leaderId: null } });
    expect(parseFromWeb({ type: 'gn-chats', show: true, off: true })).toEqual({ type: 'gn-chats', show: false, off: true });
    expect(parseFromWeb({ type: 'gn-bell', count: 4.7 })).toEqual({ type: 'gn-bell', count: 4 });
    expect(parseFromWeb({ type: 'gn-bell', count: 'x' })).toBeNull();
  });
  it('changes page inside the website when it can, and never through a broken-out address', () => {
    const script = openPageScript('/member/learn"</script>');
    const seen: string[] = [];
    new Function('window', script.replace(/true;$/, ''))({ __GN_GO: (p: string) => seen.push(p), location: { assign: () => {} } });
    expect(seen).toEqual(['/member/learn"</script>']);
  });
});
