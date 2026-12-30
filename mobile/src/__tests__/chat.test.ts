import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
import { ChatStore, newClientId, KEEP_PER_CHAT, MAX_ATTEMPTS, type SqlDb } from '../core/chatStore';
import { ChatSync } from '../core/chatSync';
import { setLang } from '../core/texts';

// node:sqlite is loaded through require: the test runner's loader drops the "node:" of this newer built-in.
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');

function memoryDb(): SqlDb {
  const db = new DatabaseSync(':memory:');
  return {
    exec: (sql) => db.exec(sql),
    run: (sql, params = []) => void db.prepare(sql).run(...params),
    all: <T,>(sql: string, params: (string | number | null)[] = []) => db.prepare(sql).all(...params) as T[],
  };
}
const msg = (n: number, extra: object = {}) => ({ id: `m${String(n).padStart(4, '0')}`, createdAt: new Date(1_700_000_000_000 + n * 1000).toISOString(), body: `hello ${n}`, ...extra });
const ok = (json: object) => ({ ok: true, status: 200, json: async () => json });
const no = (s: number, json: object = {}) => ({ ok: false, status: s, json: async () => json });

describe('the phone chat store', () => {
  it('keeps the messages of a chat in order, as the server sent them, and refreshes one that changed', () => {
    const s = new ChatStore(memoryDb());
    s.saveMessages('c1', [msg(2), msg(1), msg(3)]);
    expect(s.messages('c1').map((m) => m.id)).toEqual(['m0001', 'm0002', 'm0003']);
    s.saveMessages('c1', [msg(2, { status: 'READ', reactions: [{ emoji: '🙏' }] })]);
    const two = s.messages('c1').find((m) => m.id === 'm0002')!;
    expect(two.status).toBe('READ');
    expect(two.reactions).toEqual([{ emoji: '🙏' }]);
    expect(s.messages('c1')).toHaveLength(3);
    expect(s.newestId('c1')).toBe('m0003');
    expect(s.messages('other')).toEqual([]);
    expect(s.newestId('other')).toBeNull();
  });

  it('trims a chat to its newest messages and gives the newest ones when asked for fewer', () => {
    const s = new ChatStore(memoryDb());
    s.saveMessages('c1', Array.from({ length: KEEP_PER_CHAT + 25 }, (_, i) => msg(i + 1)));
    expect(s.messages('c1', 1000)).toHaveLength(KEEP_PER_CHAT);
    expect(s.messages('c1', 3).map((m) => m.id)).toEqual(['m0224', 'm0225', 'm0223'].sort());
    expect(s.messages('c1', 1000)[0].id).toBe('m0026');
  });

  it('ignores a message without an id or a real time, and a removed message disappears', () => {
    const s = new ChatStore(memoryDb());
    s.saveMessages('c1', [{ id: '', createdAt: new Date().toISOString() }, { id: 'x', createdAt: 'nonsense' }, msg(1)]);
    expect(s.messages('c1')).toHaveLength(1);
    s.removeMessage('m0001');
    expect(s.messages('c1')).toHaveLength(0);
  });

  it('keeps unsent messages in order, one per clientId, and survives opening the same file again', () => {
    const db = memoryDb();
    const s = new ChatStore(db);
    s.enqueue('c1', 'second', null, 'idB', 2000);
    s.enqueue('c1', 'first', 'm0001', 'idA', 1000);
    s.enqueue('c1', 'first again', null, 'idA', 3000);
    expect(s.outbox().map((o) => [o.clientId, o.body, o.replyToMessageId])).toEqual([['idA', 'first', 'm0001'], ['idB', 'second', null]]);
    expect(s.outbox('c2')).toEqual([]);
    const reopened = new ChatStore(db); // the migration runs again on an existing file
    expect(reopened.outbox()).toHaveLength(2);
  });

  it('a network failure retries, a refusal or too many tries stops as "failed", and Try again / Delete work', () => {
    const s = new ChatStore(memoryDb());
    s.enqueue('c1', 'a', null, 'idA');
    s.markAttempt('idA', 'offline', false);
    expect(s.outbox()[0]).toMatchObject({ state: 'waiting', attempts: 1, lastError: 'offline' });
    s.enqueue('c1', 'b', null, 'idB');
    s.markAttempt('idB', 'Only voice notes for now.', true);
    expect(s.outbox().find((o) => o.clientId === 'idB')!.state).toBe('failed');
    for (let i = 0; i < MAX_ATTEMPTS; i += 1) s.markAttempt('idA', 'offline', false);
    expect(s.outbox().find((o) => o.clientId === 'idA')!.state).toBe('failed');
    s.retry('idA');
    expect(s.outbox().find((o) => o.clientId === 'idA')).toMatchObject({ state: 'waiting', attempts: 0, lastError: null });
    s.discard('idB');
    expect(s.outbox().map((o) => o.clientId)).toEqual(['idA']);
  });

  it('signing out wipes everything, the names of chats and people included; only the language stays', () => {
    const gone: string[] = [];
    const s = new ChatStore(memoryDb(), (uris) => gone.push(...uris));
    s.saveMessages('c1', [msg(1)]);
    s.enqueue('c1', 'a', null, 'idA');
    s.enqueueMedia('c1', '', { kind: 'voice', uri: 'file:///cache/Audio/r1.m4a', mimeType: 'audio/mp4', name: 'v', size: 1, durationMs: 1000 }, null, 'idV');
    for (const k of ['title:c1', 'header:p:c2', 'web:p:c3']) s.setMeta(k, 'Mary');
    s.setMeta('lang', 'fr');
    s.wipe();
    expect(s.messages('c1')).toEqual([]);
    expect(s.outbox()).toEqual([]);
    expect(['title:c1', 'header:p:c2', 'web:p:c3'].map((k) => s.getMeta(k))).toEqual([null, null, null]);
    expect(s.getMeta('lang')).toBe('fr');
    expect(gone).toEqual(['file:///cache/Audio/r1.m4a']);
    s.saveMessages('c1', [msg(2)]); // and it still works for the next member
    expect(s.messages('c1')).toHaveLength(1);
  });

  it('lets a recording or photo copy go once it was sent or thrown away, never while it waits', () => {
    const gone: string[] = [];
    const s = new ChatStore(memoryDb(), (uris) => gone.push(...uris));
    const media = (n: number) => ({ kind: 'photo' as const, uri: `file:///cache/ImagePicker/${n}.jpg`, mimeType: 'image/jpeg', name: 'p', size: 1, durationMs: null });
    s.enqueueMedia('c1', '', media(1), null, 'id1');
    s.enqueueMedia('c1', '', media(2), null, 'id2');
    s.markAttempt('id1', 'network', false);
    expect(gone).toEqual([]);
    s.markSent('id1', 'c1', msg(5));
    s.discard('id2');
    expect(gone).toEqual(['file:///cache/ImagePicker/1.jpg', 'file:///cache/ImagePicker/2.jpg']);
  });

  it('makes client ids the server accepts', () => {
    const ids = new Set(Array.from({ length: 200 }, () => newClientId()));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });
});

function sync(fetchFn: any, token: string | null = 'T'.repeat(43)) {
  const store = new ChatStore(memoryDb());
  const onUnauthorized = vi.fn();
  return { store, onUnauthorized, sync: new ChatSync({ store, origin: 'https://x.example', fetchFn, accessToken: async () => token, onUnauthorized }) };
}

describe('the live event of a group', () => {
  it('says what is live and whether this person may start one; an unreachable server changes nothing', async () => {
    const event = { id: 'e1', title: 'Evening prayer', hostName: 'Host', doorOpen: true, startedAt: 'x' };
    const fetchFn = vi.fn().mockResolvedValueOnce(ok({ event, canStart: false })).mockResolvedValueOnce(ok({ event: null, canStart: true })).mockRejectedValueOnce(new Error('offline'));
    const { sync: s } = sync(fetchFn);
    expect(await s.liveNow('c1')).toEqual({ event: { id: 'e1', title: 'Evening prayer', hostName: 'Host', doorOpen: true }, canStart: false });
    expect(fetchFn.mock.calls[0][0]).toBe('https://x.example/api/live-events/current?communityId=c1');
    expect(await s.liveNow('c1')).toEqual({ event: null, canStart: true });
    expect(await s.liveNow('c1')).toBeNull();
  });
});

describe('refreshing a chat', () => {
  it('loads the latest page the first time, then only what is after the newest kept message, with the token and no cookie', async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(ok({ items: [msg(1), msg(2)], canPost: true, hasMore: false }))
      .mockResolvedValueOnce(ok({ items: [msg(3)], canPost: true }));
    const { sync: s, store } = sync(fetchFn);
    expect(await s.refresh('c1')).toMatchObject({ ok: true, added: 2, canPost: true });
    expect(await s.refresh('c1')).toMatchObject({ ok: true, added: 1 });
    expect(fetchFn.mock.calls[0][0]).toBe('https://x.example/api/communities/c1/conversation/messages?limit=50');
    expect(fetchFn.mock.calls[1][0]).toBe('https://x.example/api/communities/c1/conversation/messages?after=m0002&limit=50');
    expect(fetchFn.mock.calls[0][1].headers.authorization).toBe(`Bearer ${'T'.repeat(43)}`);
    expect(store.messages('c1').map((m) => m.id)).toEqual(['m0001', 'm0002', 'm0003']);
  });

  it('starts again from the latest page when the kept message no longer exists on the server, or when too many came', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(no(400)).mockResolvedValueOnce(ok({ items: [msg(9)] }));
    const { sync: s, store } = sync(fetchFn);
    store.saveMessages('c1', [msg(1)]);
    expect((await s.refresh('c1')).ok).toBe(true);
    expect(store.messages('c1').map((m) => m.id)).toContain('m0009');
    const f2 = vi.fn().mockResolvedValueOnce(ok({ items: [msg(2)], newerOverflow: true })).mockResolvedValueOnce(ok({ items: [msg(8), msg(9)] }));
    const b = sync(f2);
    b.store.saveMessages('c1', [msg(1)]);
    expect((await b.sync.refresh('c1')).added).toBe(2);
    expect(b.store.messages('c1').map((m) => m.id)).toContain('m0009');
  });

  it('says "not ok" and keeps what it has when offline, signed out, refused, or the token is rejected', async () => {
    const off = sync(vi.fn().mockRejectedValue(new Error('offline')));
    off.store.saveMessages('c1', [msg(1)]);
    expect(await off.sync.refresh('c1')).toEqual({ ok: false, added: 0 });
    expect(off.store.messages('c1')).toHaveLength(1);
    expect((await sync(vi.fn(), null).sync.refresh('c1')).ok).toBe(false);
    expect((await sync(vi.fn().mockResolvedValue(no(403))).sync.refresh('c1')).ok).toBe(false);
    const bad = sync(vi.fn().mockResolvedValue(no(401)));
    expect((await bad.sync.refresh('c1')).ok).toBe(false);
    expect(bad.onUnauthorized).toHaveBeenCalledTimes(1);
  });
});

describe('the rest of what the website chat does', () => {
  const bodyOf = (c: any) => JSON.parse(c[1].body);
  it('asks in the reader\'s language, and brings the latest page again (nothing older left) when the language changed', async () => {
    const fetchFn = vi.fn().mockResolvedValue(ok({ items: [msg(9)], unreadCount: 4, isAdministrator: true, typing: ['Ada'], recording: [{ name: 'Ben' }], memberCount: 30, onlineCount: 5 }));
    const { sync: s, store } = sync(fetchFn);
    store.saveMessages('c1', [msg(1)]);
    expect(await s.refresh('c1')).toMatchObject({ restarted: false, unreadCount: 4, administrator: true, typing: ['Ada'], recording: [{ name: 'Ben' }], members: 30, online: 5 });
    expect(fetchFn.mock.calls[0][1].headers['x-app-language']).toBe('en');
    setLang('fr');
    expect(await s.refresh('c1')).toMatchObject({ restarted: true });
    setLang('en');
    expect(fetchFn.mock.calls[1][0]).toMatch(/messages\?limit=50$/);
    expect(fetchFn.mock.calls[1][1].headers['x-app-language']).toBe('fr');
    expect(store.messages('c1').map((m) => m.id)).toEqual(['m0009']);
  });

  it('brings older messages without keeping them, and says when it could not', async () => {
    const { sync: s, store } = sync(vi.fn().mockResolvedValueOnce(ok({ items: [msg(1)], hasMore: true })).mockRejectedValueOnce(new Error('offline')));
    expect(await s.older('c1', 'm0002')).toMatchObject({ items: [{ id: 'm0001' }], hasMore: true });
    expect(store.messages('c1')).toEqual([]);
    expect(await s.older('c1', 'm0002')).toBeNull();
  });

  it('searches, and gives the words to show when it cannot', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(ok({ items: [{ id: 'm1', senderName: 'Ada', body: 'grace', createdAt: 'x', isOwn: false }] })).mockResolvedValueOnce(no(429, { error: 'Too many searches.' }));
    const { sync: s } = sync(fetchFn);
    expect(await s.search('p:c1', 'grace & peace')).toEqual([{ id: 'm1', sender: 'Ada', words: 'grace', createdAt: 'x', own: false }]);
    expect(fetchFn.mock.calls[0][0]).toBe('https://x.example/api/private-messages/conversations/c1/search?q=grace%20%26%20peace');
    expect(await s.search('p:c1', 'a')).toBe('Too many searches.');
  });

  it('edits, hides, removes and pins: the kept copy follows only when the server agreed', async () => {
    const fetchFn = vi.fn().mockResolvedValue(ok({}));
    const { sync: s, store } = sync(fetchFn);
    store.saveMessages('c1', [msg(1, { translation: { sourceLanguage: 'en', translatedBody: 'x' } }), msg(2), msg(3), msg(4)]);
    expect(await s.edit('c1', 'm0001', 'new words')).toBeNull();
    expect(await s.hide('c1', 'm0002')).toBeNull();
    expect(await s.remove('c1', 'm0003', true)).toBeNull();
    expect(await s.pin('c1', 'm0004', true)).toBeNull();
    expect(await s.remove('c1', 'm0004', false)).toBeNull();
    expect(fetchFn.mock.calls.map((c) => [c[1].method, String(c[0]).split('/messages/')[1]])).toEqual([['PATCH', 'm0001'], ['POST', 'm0002/hide'], ['POST', 'm0003/unsend'], ['PUT', 'm0004/pin'], ['DELETE', 'm0004']]);
    expect(store.messages('c1')).toMatchObject([{ id: 'm0001', body: 'new words', edited: true, translation: null }, { id: 'm0003', deleted: true, deletedBySender: true }, { id: 'm0004', deleted: true, deletedBySender: false }]);
    const refused = sync(vi.fn().mockResolvedValue(no(400, { error: 'Too late to edit.' })));
    refused.store.saveMessages('c1', [msg(1)]);
    expect(await refused.sync.edit('c1', 'm0001', 'x')).toBe('Too late to edit.');
    expect(refused.store.messages('c1')[0].body).toBe('hello 1');
  });

  it('tells the others I write or record, and never fails for it', async () => {
    const fetchFn = vi.fn().mockResolvedValue(ok({}));
    const { sync: s } = sync(fetchFn);
    for (const w of ['typing', 'recording', 'stopped'] as const) await s.signal('c1', w);
    expect(fetchFn.mock.calls.map(bodyOf)).toEqual([{ typing: true }, { recording: true }, { typing: false }]);
    await sync(vi.fn().mockRejectedValue(new Error('offline'))).sync.signal('c1', 'typing');
  });

  it('keeps an assembly\'s name, picture and pins for the next time', async () => {
    const { sync: s } = sync(vi.fn().mockResolvedValue(ok({ name: 'Headquarters', photoUrl: '/api/group-photos/c1?v=1', canPin: false, pins: [{ messageId: 'm1', body: '*Read* this', senderName: 'Ada', unseen: true }] })));
    const info = { name: 'Headquarters', photoUrl: '/api/group-photos/c1?v=1', canPin: false, canPostTeaching: false, pins: [{ messageId: 'm1', words: 'Read this', sender: 'Ada', unseen: true }] };
    expect(s.keptInfo('c1')).toBeNull();
    expect(await s.info('c1')).toEqual(info);
    expect(s.keptInfo('c1')).toEqual(info);
  });
});

describe('sending the outbox', () => {
  it('sends in order with the clientId and the reply, and empties the outbox', async () => {
    const fetchFn = vi.fn().mockResolvedValue(ok({ id: 'srv' }));
    const { sync: s, store } = sync(fetchFn);
    store.enqueue('c1', 'one', null, 'idAAAAAAA', 1);
    store.enqueue('c1', 'two', 'm0001', 'idBBBBBBB', 2);
    expect(await s.flush()).toEqual({ sent: 2, failed: 0, offline: false });
    expect(fetchFn.mock.calls.map((c) => JSON.parse(c[1].body))).toEqual([
      { body: 'one', clientId: 'idAAAAAAA' },
      { body: 'two', clientId: 'idBBBBBBB', replyToMessageId: 'm0001' },
    ]);
    expect(fetchFn.mock.calls[0][0]).toBe('https://x.example/api/communities/c1/conversation/messages');
    expect(store.outbox()).toEqual([]);
  });

  it('stops at the first network failure and keeps everything waiting, in order', async () => {
    const fetchFn = vi.fn().mockRejectedValue(new Error('offline'));
    const { sync: s, store } = sync(fetchFn);
    store.enqueue('c1', 'one', null, 'idAAAAAAA', 1);
    store.enqueue('c1', 'two', null, 'idBBBBBBB', 2);
    expect(await s.flush()).toEqual({ sent: 0, failed: 0, offline: true });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(store.outbox().every((o) => o.state === 'waiting' && o.attempts === 0)).toBe(true);
  });

  it('a refused message is marked failed with the server\'s words and the next one still goes', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(no(403, { error: 'Only voice notes for now.' })).mockResolvedValueOnce(ok({ id: 'srv' }));
    const { sync: s, store } = sync(fetchFn);
    store.enqueue('c1', 'one', null, 'idAAAAAAA', 1);
    store.enqueue('c1', 'two', null, 'idBBBBBBB', 2);
    expect(await s.flush()).toEqual({ sent: 1, failed: 1, offline: false });
    expect(store.outbox()).toHaveLength(1);
    expect(store.outbox()[0]).toMatchObject({ clientId: 'idAAAAAAA', state: 'failed', lastError: 'Only voice notes for now.' });
  });

  it('a server error is tried again later and holds the later messages back (order kept); a failed one is not sent again by itself', async () => {
    const fetchFn = vi.fn().mockResolvedValue(no(503));
    const { sync: s, store } = sync(fetchFn);
    store.enqueue('c1', 'one', null, 'idAAAAAAA', 1);
    store.enqueue('c1', 'two', null, 'idBBBBBBB', 2);
    expect(await s.flush()).toEqual({ sent: 0, failed: 1, offline: false });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(store.outbox()[0]).toMatchObject({ state: 'waiting', attempts: 1 });
    store.markAttempt('idBBBBBBB', 'x', true);
    fetchFn.mockResolvedValue(ok({}));
    await s.flush();
    expect(store.outbox().map((o) => o.clientId)).toEqual(['idBBBBBBB']);
  });

  it('two flushes at once do not send twice', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const fetchFn = vi.fn().mockImplementation(async () => { await gate; return ok({}); });
    const { sync: s, store } = sync(fetchFn);
    store.enqueue('c1', 'one', null, 'idAAAAAAA', 1);
    const a = s.flush();
    const b = await s.flush();
    expect(b).toEqual({ sent: 0, failed: 0, offline: false });
    release();
    expect((await a).sent).toBe(1);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});
