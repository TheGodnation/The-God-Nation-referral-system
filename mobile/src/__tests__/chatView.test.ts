import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
import { ChatStore, type SqlDb } from '../core/chatStore';
import { ChatSync } from '../core/chatSync';
import { clock, presenceLabel, applyChange, buildRows, describe as show, dayLabel, groupActivity, initials, sizeLabel, summaryOf, tickOf, transcriptOf, translationOf, tickText } from '../core/chatView';
import { LiveLine, type SocketLike } from '../core/liveLine';
import { setLang } from '../core/texts';
import { kindOf, idOf, paths, privateKey } from '../core/chatKey';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
function memoryDb(): SqlDb {
  const db = new DatabaseSync(':memory:');
  return { exec: (s) => db.exec(s), run: (s, p = []) => void db.prepare(s).run(...p), all: <T,>(s: string, p: (string | number | null)[] = []) => db.prepare(s).all(...p) as T[] };
}
const at = (n: number) => new Date(Date.UTC(2026, 11, 24, 10, n)).toISOString();
const msg = (n: number, extra: object = {}) => ({ id: `m${n}`, createdAt: at(n), body: `hello ${n}`, ...extra });
const ok = (json: object) => ({ ok: true, status: 200, json: async () => json });
const no = (s: number, json: object = {}) => ({ ok: false, status: s, json: async () => json });

describe('how a message is shown', () => {
  const file = (over: object) => ({ id: 'a', type: 'file', mimeType: '', name: '', byteSize: 0, durationMs: null, pageCount: null, thumb: null, language: null, ...over });
  it('shows text and removed messages, plays or opens every kind of file here, and sends only the special cards to the web view', () => {
    expect(show(msg(1))).toEqual({ kind: 'text', text: 'hello 1' });
    expect(show(msg(1, { deleted: true, deletedBySender: true, body: null }))).toEqual({ kind: 'deleted', text: 'This message was deleted' });
    expect(show(msg(1, { deleted: true, deletedBySender: false }))).toEqual({ kind: 'deleted', text: 'This message was removed' });
    expect(show(msg(1, { body: null, attachments: [{ id: 'a', mimeType: 'audio/webm', durationMs: 7300 }] }))).toEqual({ kind: 'media', text: '', label: null, items: [file({ type: 'voice', mimeType: 'audio/webm', durationMs: 7300 })] });
    expect(show(msg(1, { body: 'look', attachments: [{ id: 'a', mimeType: 'image/jpeg', thumb: 'data:image/jpeg;base64,xx' }, { id: 'b', mimeType: 'video/mp4' }] }))).toMatchObject({ kind: 'media', text: 'look', items: [{ type: 'photo', thumb: 'data:image/jpeg;base64,xx' }, { id: 'b', type: 'video' }] });
    expect(show(msg(1, { body: null, attachments: [{ id: 'a', mimeType: 'application/pdf', originalFilename: 'a.pdf', byteSize: 2048, pageCount: 3 }] }))).toMatchObject({ items: [{ type: 'file', name: 'a.pdf', byteSize: 2048, pageCount: 3 }] });
    expect(show(msg(1, { teaching: { title: 'Day 3' } }))).toEqual({ kind: 'open', text: 'Day 3' });
    expect(show(msg(1, { kind: 'GATHERING', body: null }))).toMatchObject({ kind: 'open' });
    expect(show(msg(1, { kind: 'JOINED', body: '3 joined' }))).toEqual({ kind: 'text', text: '3 joined' });
  });
  it('a voice message in both languages: the reader\'s own first; a part of a teaching says which', () => {
    const both = msg(1, { body: null, series: { title: 'Faith', part: 2 }, attachments: [{ id: 'f', mimeType: 'audio/mp4', language: 'fr' }, { id: 'e', mimeType: 'audio/mp4', language: 'en' }] });
    expect(show(both)).toMatchObject({ label: 'Faith · Part 2', items: [{ id: 'e' }, { id: 'f' }] });
    setLang('fr');
    expect((show(both) as any).items.map((a: any) => a.id)).toEqual(['f', 'e']);
    setLang('en');
  });
  it('one line for the reply bar, without the marks; sizes', () => {
    expect(summaryOf(msg(1, { body: '*Greetings* to all' }))).toBe('Greetings to all');
    expect(summaryOf(msg(1, { body: 'see', attachments: [{ id: 'a', mimeType: 'image/png' }] }))).toBe('📷 see');
    expect(summaryOf(msg(1, { body: null, attachments: [{ id: 'a', mimeType: 'application/pdf', originalFilename: 'a.pdf' }] }))).toBe('📎 a.pdf');
    expect([sizeLabel(0), sizeLabel(500), sizeLabel(320 * 1024), sizeLabel(1.44 * 1024 * 1024)]).toEqual(['', '1 KB', '320 KB', '1.4 MB']);
  });
  it('the translation and the words of a voice message, only when they are really there', () => {
    expect(translationOf(msg(1, { translation: { sourceLanguage: 'fr', translatedBody: 'Hello' } }))).toEqual({ from: 'fr', words: 'Hello' });
    for (const bad of [null, {}, { sourceLanguage: 'fr', translatedBody: '' }, { sourceLanguage: 'xx', translatedBody: 'a' }]) expect(translationOf(msg(1, { translation: bad }))).toBeNull();
    expect(transcriptOf(msg(1, { transcript: { text: 'Hello', sourceLanguage: 'fr', translated: true, original: 'Bonjour' } }))).toEqual({ text: 'Hello', from: 'fr', original: 'Bonjour' });
    expect(transcriptOf(msg(1, { transcript: { text: 'Hello', sourceLanguage: 'en' } }))).toEqual({ text: 'Hello', from: 'en', original: null });
    expect(transcriptOf(msg(1))).toBeNull();
  });
  it('who is writing or recording in an assembly', () => {
    expect(groupActivity([], [])).toBe('');
    expect(groupActivity(['Ada'], [])).toContain('Ada');
    expect(groupActivity(['Ada', 'Ben', 'Cy'], [])).toContain('3');
    expect(groupActivity(['Ada'], [{ name: 'Ben' }])).toContain('Ben');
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
    const rows = buildRows([old, msg(1), msg(2)], [{ clientId: 'c1', communityId: 'c', body: 'waiting', replyToMessageId: null, createdAt: now - 1000, attempts: 0, state: 'waiting', lastError: null, media: null }], now);
    expect(rows.map((r) => (r.type === 'day' ? `day:${r.label}` : r.type === 'message' ? r.message.id : r.type))).toEqual(['pending', 'm2', 'm1', 'day:Today', 'm0', expect.stringMatching(/^day:/)]);
  });
  it('has the "new messages" line just above the first unread message', () => {
    const rows = buildRows([msg(1), msg(2), msg(3)], [], Date.parse(at(30)), { id: 'm2', count: 2 });
    expect(rows.map((r) => (r.type === 'message' ? r.message.id : r.type))).toEqual(['m3', 'm2', 'new', 'm1', 'day']);
  });
  it('day names, initials', () => {
    const now = Date.parse(at(30));
    expect(dayLabel(now, now)).toBe('Today');
    expect(dayLabel(now - 24 * 3600 * 1000, now)).toBe('Yesterday');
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
    expect(parseFromWeb({ type: 'gn-open-chat', communityId: 'c1', lang: 'fr' })).toEqual({ type: 'gn-open-chat', communityId: 'c1', lang: 'fr' });
    expect(parseFromWeb({ type: 'gn-open-chat', communityId: 'c1', lang: 'xx' })).toEqual({ type: 'gn-open-chat', communityId: 'c1' });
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
    expect(paths('g1')).toMatchObject({ messages: '/api/communities/g1/conversation/messages', read: '/api/communities/g1/conversation/read', web: '/member/chats/group/g1', authorize: '/api/communities/g1/attachments/authorize' });
    expect(paths('g1').download('m1', 'a1')).toBe('/api/communities/g1/conversation/messages/m1/attachments/a1/download-url');
    expect(paths('p:c1')).toMatchObject({ messages: '/api/private-messages/conversations/c1/messages', read: '/api/private-messages/conversations/c1/read', web: '/member/chats/private/c1', authorize: '/api/private-messages/conversations/c1/attachments/authorize' });
    expect(paths('p:c1').download('m1', 'a1')).toBe('/api/private-messages/conversations/c1/messages/m1/attachments/a1/download-url');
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


describe('voice messages and photos waiting to be sent', () => {
  const voice = { kind: 'voice' as const, uri: 'file:///cache/v.m4a', mimeType: 'audio/mp4', name: 'voice-1.m4a', size: 4200, durationMs: 7300 };
  function sync(fetchFn: any, uploadFile: any) {
    const store = new ChatStore(memoryDb());
    return { store, sync: new ChatSync({ store, origin: 'https://x.example', fetchFn, accessToken: async () => 'T'.repeat(43), uploadFile }) };
  }

  it('an older file (version 1) gets the new columns when the app is updated, and keeps its waiting messages', () => {
    const db = memoryDb();
    db.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO meta VALUES ('schema', '1');");
    db.exec('CREATE TABLE messages (id TEXT PRIMARY KEY, community_id TEXT NOT NULL, created_at INTEGER NOT NULL, json TEXT NOT NULL);');
    db.exec("CREATE TABLE outbox (client_id TEXT PRIMARY KEY, community_id TEXT NOT NULL, body TEXT NOT NULL, reply_to TEXT, created_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'waiting', last_error TEXT);");
    db.run("INSERT INTO outbox (client_id, community_id, body, created_at) VALUES ('old1', 'c1', 'kept', 5)");
    const s = new ChatStore(db);
    expect(s.outbox()[0]).toMatchObject({ clientId: 'old1', body: 'kept', media: null });
    s.enqueueMedia('c1', '', voice, null, 'newAAAAAA', 9);
    expect(s.outbox().find((o) => o.clientId === 'newAAAAAA')!.media).toEqual({ ...voice, storageKey: null });
  });

  it('uploads the file first, then sends the message naming it (with the length of a voice message), once', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(ok({ storageKey: 'k1', uploadUrl: 'https://storage.example/put' }))
      .mockResolvedValueOnce(ok({ id: 'srv' }));
    const upload = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    const { sync: s, store } = sync(fetchFn, upload);
    store.enqueueMedia('c1', '', voice, 'm0001', 'idVoice01', 1);
    expect(await s.flush()).toEqual({ sent: 1, failed: 0, offline: false });
    expect(fetchFn.mock.calls[0][0]).toBe('https://x.example/api/communities/c1/attachments/authorize');
    expect(JSON.parse(fetchFn.mock.calls[0][1].body)).toEqual({ originalFilename: 'voice-1.m4a', mimeType: 'audio/mp4', byteSize: 4200 });
    expect(upload).toHaveBeenCalledWith('file:///cache/v.m4a', 'https://storage.example/put', 'audio/mp4');
    expect(JSON.parse(fetchFn.mock.calls[1][1].body)).toEqual({
      attachments: [{ storageKey: 'k1', originalFilename: 'voice-1.m4a', mimeType: 'audio/mp4', byteSize: 4200, durationMs: 7300 }],
      clientId: 'idVoice01',
      replyToMessageId: 'm0001',
    });
    expect(store.outbox()).toEqual([]);
  });

  it('a photo goes with its caption and no duration; a failed send of the message does not upload the file again', async () => {
    const photo = { kind: 'photo' as const, uri: 'file:///cache/p.jpg', mimeType: 'image/jpeg', name: 'photo-1.jpg', size: 90000, durationMs: null };
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(ok({ storageKey: 'k2', uploadUrl: 'https://storage.example/p' }))
      .mockResolvedValueOnce(no(503))
      .mockResolvedValueOnce(ok({ id: 'srv' }));
    const upload = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    const { sync: s, store } = sync(fetchFn, upload);
    store.enqueueMedia('p:c1', 'Look', photo, null, 'idPhoto01', 1);
    await s.flush(); // the message is refused with a server error: the file is already up
    expect(store.outbox()[0]).toMatchObject({ state: 'waiting', attempts: 1, media: { storageKey: 'k2' } });
    await s.flush();
    expect(upload).toHaveBeenCalledTimes(1);
    expect(fetchFn.mock.calls[0][0]).toBe('https://x.example/api/private-messages/conversations/c1/attachments/authorize');
    expect(JSON.parse(fetchFn.mock.calls[2][1].body)).toEqual({ body: 'Look', attachments: [{ storageKey: 'k2', originalFilename: 'photo-1.jpg', mimeType: 'image/jpeg', byteSize: 90000 }], clientId: 'idPhoto01' });
    expect(store.outbox()).toEqual([]);
  });

  it('no network while uploading keeps it waiting; a file that is gone, or a refusal, stops it as failed with the reason', async () => {
    const auth = ok({ storageKey: 'k3', uploadUrl: 'https://storage.example/x' });
    const a = sync(vi.fn().mockResolvedValue(auth), vi.fn().mockRejectedValue(new Error('offline')));
    a.store.enqueueMedia('c1', '', voice, null, 'idOffline1', 1);
    expect(await a.sync.flush()).toEqual({ sent: 0, failed: 0, offline: true });
    expect(a.store.outbox()[0].state).toBe('waiting');

    const b = sync(vi.fn().mockResolvedValue(auth), vi.fn().mockResolvedValue({ ok: false, status: 0, missing: true }));
    b.store.enqueueMedia('c1', '', voice, null, 'idMissing1', 1);
    await b.sync.flush();
    expect(b.store.outbox()[0]).toMatchObject({ state: 'failed', lastError: 'The file is no longer on this phone.' });

    const c = sync(vi.fn().mockResolvedValue(no(400, { error: 'Attachment is too large.' })), vi.fn());
    c.store.enqueueMedia('c1', '', voice, null, 'idTooBig01', 1);
    await c.sync.flush();
    expect(c.store.outbox()[0]).toMatchObject({ state: 'failed', lastError: 'Attachment is too large.' });

    const d = sync(vi.fn().mockResolvedValue(auth), vi.fn().mockResolvedValue({ ok: false, status: 403 }));
    d.store.enqueueMedia('c1', '', voice, null, 'idExpired1', 1);
    await d.sync.flush();
    expect(d.store.outbox()[0]).toMatchObject({ state: 'waiting', attempts: 1 }); // the link ran out: a new one next time
  });

  it('gives the address to listen or look, and null when it cannot be had', async () => {
    const f = vi.fn().mockResolvedValueOnce(ok({ url: 'https://storage.example/get' })).mockRejectedValueOnce(new Error('offline'));
    const { sync: s } = sync(f, vi.fn());
    expect(await s.mediaUrl('g1', 'm1', 'a1')).toBe('https://storage.example/get');
    expect(await s.mediaUrl('g1', 'm1', 'a1')).toBeNull();
  });
});

it('shows a voice length as minutes and seconds', () => {
  expect([clock(0), clock(7300), clock(65000), clock(null), clock(3_599_000)]).toEqual(['0:00', '0:07', '1:05', '0:00', '59:59']);
});
