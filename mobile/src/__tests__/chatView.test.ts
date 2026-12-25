import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
import { ChatStore, type SqlDb } from '../core/chatStore';
import { ChatSync } from '../core/chatSync';
import { presenceLabel, applyChange, buildRows, describe as show, dayLabel, initials, newestOthersId, tickOf, tickText } from '../core/chatView';
import { LiveLine, type SocketLike } from '../core/liveLine';
import { kindOf, idOf, paths, privateKey } from '../core/chatKey';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
function memoryDb(): SqlDb {
  const db = new DatabaseSync(':memory:');
  return { exec: (s) => db.exec(s), run: (s, p = []) => void db.prepare(s).run(...p), all: <T,>(s: string, p: (string | number | null)[] = []) => db.prepare(s).all(...p) as T[] };
}
const at = (n: number) => new Date(Date.UTC(2026, 11, 24, 10, n)).toISOString();
const msg = (n: number, extra: object = {}) => ({ id: `m${n}`, createdAt: at(n), body: `hello ${n}`, ...extra });
const ok = (json: object) => ({ ok: true, status: 200, json: async () => json });

describe('how a message is shown', () => {
  it('shows text, a removed message, and sends voice, photos, files and cards to the web view', () => {
    expect(show(msg(1))).toEqual({ kind: 'text', text: 'hello 1' });
    expect(show(msg(1, { deleted: true, deletedBySender: true, body: null }))).toEqual({ kind: 'deleted', text: 'This message was deleted' });
    expect(show(msg(1, { deleted: true, deletedBySender: false }))).toEqual({ kind: 'deleted', text: 'This message was removed' });
    expect(show(msg(1, { body: null, attachments: [{ mimeType: 'audio/webm' }] }))).toMatchObject({ kind: 'open', why: 'voice' });
    expect(show(msg(1, { body: 'look', attachments: [{ mimeType: 'image/jpeg' }] }))).toEqual({ kind: 'open', why: 'photo', text: '📷 Photo\nlook' });
    expect(show(msg(1, { body: null, attachments: [{ mimeType: 'application/pdf', originalFilename: 'a.pdf' }] }))).toMatchObject({ kind: 'open', why: 'file', text: '📎 a.pdf' });
    expect(show(msg(1, { teaching: { title: 'Day 3' } }))).toEqual({ kind: 'open', why: 'card', text: 'Day 3' });
    expect(show(msg(1, { kind: 'GATHERING', body: null }))).toMatchObject({ kind: 'open', why: 'card' });
    expect(show(msg(1, { kind: 'JOINED', body: '3 joined' }))).toEqual({ kind: 'text', text: '3 joined' });
  });
  it('ticks', () => {
    expect([tickOf('sent'), tickOf('delivered'), tickOf('read'), tickOf(undefined)]).toEqual(['sent', 'delivered', 'read', 'sent']);
    expect([tickText('sent'), tickText('delivered'), tickText('read')]).toEqual(['✓', '✓✓', '✓✓']);
  });
  it('applies a reported change; a removal clears the body, files, reply and reactions', () => {
    const m = msg(1, { status: 'sent', reactions: [{ emoji: '🙏', count: 1 }], attachments: [{ mimeType: 'image/png' }], replyTo: { id: 'x' } });
    expect(applyChange(m, { id: 'm1', status: 'read', reactions: [] })).toMatchObject({ status: 'read', reactions: [] });
    const gone = applyChange(m, { id: 'm1', deleted: true, deletedBySender: true });
    expect(gone).toMatchObject({ deleted: true, body: null, attachments: [], replyTo: null, reactions: [] });
    expect(applyChange(m, { id: 'm1', edited: true, body: 'new' })).toMatchObject({ edited: true, body: 'new' });
    expect(applyChange(m, { id: 'm1' })).toEqual(m);
  });
});

describe('the list on screen', () => {
  it('is newest first, with day lines, and the waiting messages in time order', () => {
    const now = Date.parse(at(30));
    const old = { id: 'm0', createdAt: new Date(now - 3 * 24 * 3600 * 1000).toISOString(), body: 'old' };
    const rows = buildRows([old, msg(1), msg(2)], [{ clientId: 'c1', communityId: 'c', body: 'waiting', replyToMessageId: null, createdAt: now - 1000, attempts: 0, state: 'waiting', lastError: null }], now);
    expect(rows.map((r) => (r.type === 'day' ? `day:${r.label}` : r.type === 'pending' ? 'pending' : r.message.id))).toEqual(['pending', 'm2', 'm1', 'day:Today', 'm0', expect.stringMatching(/^day:/)]);
  });
  it('day names, newest message from someone else, initials', () => {
    const now = Date.parse(at(30));
    expect(dayLabel(now, now)).toBe('Today');
    expect(dayLabel(now - 24 * 3600 * 1000, now)).toBe('Yesterday');
    expect(newestOthersId([msg(1, { isOwn: false }), msg(2, { isOwn: true })])).toBe('m1');
    expect(newestOthersId([msg(1, { isOwn: true })])).toBeNull();
    expect(initials('Stanley A. Ndoh')).toBe('SN');
    expect(initials('  ')).toBe('?');
  });
});

describe('refresh also applies the recent changes, and read / title', () => {
  function sync(fetchFn: any) {
    const store = new ChatStore(memoryDb());
    return { store, sync: new ChatSync({ store, origin: 'https://x.example', fetchFn, accessToken: async () => 'T'.repeat(43) }) };
  }
  it('patches ticks and removals of kept messages from "recent", and reports a held-back chat', async () => {
    const fetchFn = vi.fn().mockResolvedValue(ok({ items: [msg(3)], canPost: false, agreementRequired: true, recent: [{ id: 'm1', status: 'read' }, { id: 'm2', deleted: true, deletedBySender: true }, { id: 'unknown', status: 'read' }] }));
    const { sync: s, store } = sync(fetchFn);
    store.saveMessages('c', [msg(1, { status: 'delivered' }), msg(2)]);
    const r = await s.refresh('c');
    expect(r).toMatchObject({ ok: true, canPost: false, agreementRequired: true, muted: false });
    const kept = Object.fromEntries(store.messages('c').map((m) => [m.id, m as any]));
    expect(kept.m1.status).toBe('read');
    expect(kept.m2).toMatchObject({ deleted: true, body: null });
    expect(kept.m3.body).toBe('hello 3');
  });
  it('marks read with the message id, and keeps the chat name for next time', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(ok({}))
      .mockResolvedValueOnce(ok({ items: [{ communityId: 'c', communityName: 'Headquarters' }] }))
      .mockRejectedValueOnce(new Error('offline'));
    const { sync: s } = sync(fetchFn);
    await s.markRead('c', 'm9');
    expect(fetchFn.mock.calls[0][0]).toBe('https://x.example/api/communities/c/conversation/read');
    expect(JSON.parse(fetchFn.mock.calls[0][1].body)).toEqual({ messageId: 'm9' });
    expect(await s.title('c')).toBe('Headquarters');
    expect(await s.title('c')).toBe('Headquarters'); // offline: the kept name
  });
});

class FakeSocket implements SocketLike {
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  sent: string[] = [];
  closed = false;
  send(d: string) { this.sent.push(d); }
  close() { this.closed = true; }
  say(m: object) { this.onmessage?.({ data: JSON.stringify(m) }); }
}

describe('the live line', () => {
  function line() {
    const sockets: FakeSocket[] = [];
    const timers: { fn: () => void; ms: number; id: number }[] = [];
    let id = 0;
    let t = 1_000_000;
    const l = new LiveLine({
      url: 'wss://x.example/api/live',
      accessToken: async () => 'TOKEN'.repeat(9),
      open: (url, token) => { const s = new FakeSocket(); (s as any).url = url; (s as any).token = token; sockets.push(s); return s; },
      setTimer: (fn, ms) => { const x = { fn, ms, id: ++id }; timers.push(x); return x.id; },
      clearTimer: (h) => { const i = timers.findIndex((x) => x.id === h); if (i >= 0) timers.splice(i, 1); },
      random: () => 0.5,
      now: () => t,
    });
    return { l, sockets, timers, advance: (ms: number) => { t += ms; } };
  }
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it('opens with the token, is "connected" after hello, and passes pokes on', async () => {
    const { l, sockets } = line();
    const pokes: unknown[] = [];
    const states: boolean[] = [];
    l.onPoke((p) => pokes.push(p));
    l.onStatus((c) => states.push(c));
    l.start();
    await flush();
    expect((sockets[0] as any).token).toBe('TOKEN'.repeat(9));
    sockets[0].say({ t: 'hello', v: 1 });
    expect(l.isConnected).toBe(true);
    sockets[0].say({ t: 'poke', k: 'g', id: 'c1' });
    sockets[0].say({ t: 'poke', k: 'x', id: 'bad' });
    sockets[0].say({ t: 'nonsense' });
    sockets[0].onmessage?.({ data: 'not json' });
    expect(pokes).toEqual([{ k: '*', id: '*' }, { k: 'g', id: 'c1' }]);
    expect(states).toEqual([true]);
  });

  it('reconnects after a drop with a growing wait, and a hello starts the wait again', async () => {
    const { l, sockets, timers } = line();
    l.start();
    await flush();
    sockets[0].say({ t: 'hello' });
    sockets[0].onclose?.();
    expect(l.isConnected).toBe(false);
    const wait1 = timers[timers.length - 1];
    expect(wait1.ms).toBe(3000); // base 3000 × (0.5 + 0.5)
    wait1.fn();
    await flush();
    expect(sockets).toHaveLength(2);
    sockets[1].onerror?.();
    expect(timers[timers.length - 1].ms).toBe(6000);
    timers[timers.length - 1].fn();
    await flush();
    sockets[2].say({ t: 'hello' });
    sockets[2].onclose?.();
    expect(timers[timers.length - 1].ms).toBe(3000);
  });

  it('pings every 30 seconds, and drops a line that has been silent too long', async () => {
    const { l, sockets, timers, advance } = line();
    l.start();
    await flush();
    sockets[0].say({ t: 'hello' });
    let hb = timers[timers.length - 1];
    expect(hb.ms).toBe(30_000);
    advance(30_000);
    hb.fn();
    expect(sockets[0].sent).toEqual([JSON.stringify({ t: 'ping' })]);
    hb = timers[timers.length - 1];
    advance(80_000);
    hb.fn();
    expect(l.isConnected).toBe(false);
  });

  it('stop closes the line and nothing comes back; without a token it only waits', async () => {
    const a = line();
    a.l.start();
    await flush();
    a.sockets[0].say({ t: 'hello' });
    a.l.stop();
    expect(a.sockets[0].closed).toBe(true);
    expect(a.l.isConnected).toBe(false);
    const b = new LiveLine({ url: 'u', accessToken: async () => null, open: () => { throw new Error('never'); }, setTimer: () => 1, clearTimer: () => {} });
    b.start();
    await flush();
    expect(b.isConnected).toBe(false);
  });
});

import { parseFromWeb, stateScript, openChatInWebScript, chatClosedScript } from '../core/bridge';
describe('the bridge for the chat screen', () => {
  it('accepts only a plain chat id', () => {
    expect(parseFromWeb(JSON.stringify({ type: 'gn-open-chat', communityId: 'cmabc-123' }))).toEqual({ type: 'gn-open-chat', communityId: 'cmabc-123' });
    expect(parseFromWeb(JSON.stringify({ type: 'gn-open-chat', communityId: 'p:conv-9' }))).toEqual({ type: 'gn-open-chat', communityId: 'p:conv-9' });
    for (const bad of ['', 'p:', 'p:a/b', 'q:abc', 'a/b', '../x', 'a b', 'x'.repeat(65), 5, null]) expect(parseFromWeb(JSON.stringify({ type: 'gn-open-chat', communityId: bad }))).toBeNull();
  });
  it('tells the website the chat capability, and scripts carry the id safely', () => {
    expect(stateScript({ push: 'granted', hasSession: true, version: '2', platform: 'android', chat: true })).toContain('"chat":true');
    const s = openChatInWebScript("abc-1");
    expect(s).toContain('"/member/chats/group/abc-1?web=1"');
    expect(openChatInWebScript('p:conv-9')).toContain('"/member/chats/private/conv-9?web=1"');
    expect(chatClosedScript).toContain('gn-native-chat-closed');
  });
});

describe('chat names and the line under a private chat name', () => {
  it('turns a chat name into the server\'s addresses and the website page', () => {
    expect([kindOf('abc'), kindOf('p:abc'), idOf('p:abc'), privateKey('x')]).toEqual(['group', 'private', 'abc', 'p:x']);
    expect(paths('g1')).toEqual({ messages: '/api/communities/g1/conversation/messages', read: '/api/communities/g1/conversation/read', web: '/member/chats/group/g1' });
    expect(paths('p:c1')).toEqual({ messages: '/api/private-messages/conversations/c1/messages', read: '/api/private-messages/conversations/c1/read', web: '/member/chats/private/c1' });
  });
  it('says typing, online or when the person was last seen', () => {
    const now = Date.parse('2026-12-25T12:00:00');
    const h = { online: false, lastSeenAt: null as string | null, typing: false, recording: false };
    expect(presenceLabel({ ...h, typing: true }, now)).toBe('typing…');
    expect(presenceLabel({ ...h, recording: true, typing: true }, now)).toBe('recording a voice message…');
    expect(presenceLabel({ ...h, online: true }, now)).toBe('online');
    expect(presenceLabel(h, now)).toBe('');
    expect(presenceLabel({ ...h, lastSeenAt: '2026-12-25T10:45:00' }, now)).toBe('last seen today at 10:45');
    expect(presenceLabel({ ...h, lastSeenAt: '2026-12-24T22:05:00' }, now)).toBe('last seen yesterday at 22:05');
  });
});

describe('a private chat uses the private routes and keeps who it is with', () => {
  function sync(fetchFn: any) {
    const store = new ChatStore(memoryDb());
    return { store, sync: new ChatSync({ store, origin: 'https://x.example', fetchFn, accessToken: async () => 'T'.repeat(43) }) };
  }
  it('loads, sends and marks read on the private addresses, and keeps the header', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(ok({ items: [msg(1, { isOwn: false })], otherPartyType: 'MEMBER', otherPartyName: 'Etabu G.', otherPartyPhotoUrl: '/api/people/p1/photo?v=1', otherPartyLanguage: 'en', otherPartyPresence: { online: true, lastSeenAt: null }, typing: true }))
      .mockResolvedValueOnce(ok({ id: 'srv' }))
      .mockResolvedValueOnce(ok({}));
    const { sync: s, store } = sync(fetchFn);
    const r = await s.refresh('p:c1');
    expect(r.ok).toBe(true);
    expect(fetchFn.mock.calls[0][0]).toBe('https://x.example/api/private-messages/conversations/c1/messages?limit=50');
    expect(s.header('p:c1')).toMatchObject({ title: 'Etabu G.', photoUrl: '/api/people/p1/photo?v=1', language: 'en', online: true, typing: true, badge: null });
    expect(await s.title('p:c1')).toBe('Etabu G.');
    store.enqueue('p:c1', 'hello', null, 'idAAAAAAA', 1);
    await s.flush();
    expect(fetchFn.mock.calls[1][0]).toBe('https://x.example/api/private-messages/conversations/c1/messages');
    await s.markRead('p:c1', 'm1');
    expect(fetchFn.mock.calls[2][0]).toBe('https://x.example/api/private-messages/conversations/c1/read');
  });
  it('a conversation with Headquarters is titled Headquarters; an assembly chat has no header', async () => {
    const fetchFn = vi.fn().mockResolvedValue(ok({ items: [], otherPartyType: 'CENTRAL_AUTHORITY' }));
    const { sync: s } = sync(fetchFn);
    await s.refresh('p:c2');
    expect(s.header('p:c2')?.title).toBe('Headquarters');
    await s.refresh('g1');
    expect(s.header('g1')).toBeNull();
  });
});
