import { afterEach, describe, expect, it, vi } from 'vitest';
import { actionsFor, EDIT_WINDOW_MS, messagePath, reactionsOf, reportBody, UNSEND_WINDOW_MS } from '../core/messageActions';
import { dayLabel, describe as show, presenceLabel } from '../core/chatView';
import { ChatSync } from '../core/chatSync';
import { setLang, t, TEXTS } from '../core/texts';
import type { ServerMessage } from '../core/chatStore';

const msg = (over: Record<string, unknown> = {}): ServerMessage => ({ id: 'm1', createdAt: '2026-12-26T10:00:00Z', senderPersonId: 'p9', senderName: 'Paul', body: 'Hello', isOwn: false, ...over });
const other = { id: null, name: '' };
afterEach(() => setLang('en'));

describe('holding a finger on a message', () => {
  it('someone else’s message can be answered, copied, reported and its writer blocked; my own only answered and copied', () => {
    expect(actionsFor(msg(), 'c1', other, true)).toEqual({ react: true, reply: true, forward: true, copy: 'Hello', person: { id: 'p9', name: 'Paul' }, edit: false, hide: false, unsend: false, remove: false, pin: null });
    expect(actionsFor(msg({ isOwn: true }), 'c1', other, true)).toMatchObject({ reply: true, person: null });
    expect(actionsFor(msg({ body: null }), 'c1', other, false)).toMatchObject({ reply: false, copy: null });
    expect(actionsFor(msg({ deleted: true }), 'c1', other, true)).toEqual({ react: false, reply: false, forward: false, copy: null, person: null, edit: false, hide: false, unsend: false, remove: false, pin: null });
    // A reader who may not write here can still forward elsewhere; the special cards cannot be forwarded.
    expect(actionsFor(msg(), 'c1', other, false).forward).toBe(true);
    expect(actionsFor(msg({ kind: 'GATHERING' }), 'c1', other, true).forward).toBe(false);
    expect(actionsFor(msg({ attachments: [{ id: 'a', mimeType: 'video/mp4' }] }), 'c1', other, true).forward).toBe(true);
  });

  it('my own message: words changed for 15 minutes, removed for everybody for two days, removed for me always', () => {
    const sent = Date.parse(msg().createdAt);
    const mine = (after: number, over: object = {}, canWrite = true) => {
      const { edit, unsend, hide } = actionsFor(msg({ isOwn: true, ...over }), 'c1', other, canWrite, undefined, sent + after);
      return { edit, unsend, hide };
    };
    expect(mine(EDIT_WINDOW_MS)).toEqual({ edit: true, unsend: true, hide: true });
    expect(mine(EDIT_WINDOW_MS + 1)).toEqual({ edit: false, unsend: true, hide: true });
    expect(mine(UNSEND_WINDOW_MS + 1)).toEqual({ edit: false, unsend: false, hide: true });
    expect(mine(0, { body: null }).edit).toBe(false);
    expect(mine(0, {}, false).edit).toBe(false);
  });

  it('those who look after an assembly remove any message there and pin; never in a private chat', () => {
    const powers = { administrator: true, canPin: true };
    expect(actionsFor(msg(), 'c1', other, true, powers)).toMatchObject({ remove: true, pin: true });
    expect(actionsFor(msg({ pinned: true }), 'c1', other, true, powers)).toMatchObject({ pin: false });
    expect(actionsFor(msg(), 'p:c1', other, true, powers)).toMatchObject({ remove: false, pin: null });
    expect(actionsFor(msg(), 'c1', other, true)).toMatchObject({ remove: false, pin: null });
  });

  it('in a private chat the person is the other side; a chat with Headquarters has nobody to report', () => {
    const m = msg({ senderPersonId: undefined, senderName: undefined });
    expect(actionsFor(m, 'p:c1', { id: 'p5', name: 'Mary' }, true).person).toEqual({ id: 'p5', name: 'Mary' });
    expect(actionsFor(m, 'p:c1', other, true).person).toBeNull();
  });

  it('tells the server which message, who and why, in the words the reviewer reads', () => {
    expect(reportBody(msg(), 'c1', 'p9', 'SCAM', ' asked for money ')).toEqual({ personId: 'p9', targetType: 'GROUP_MESSAGE', targetId: 'm1', reason: 'Scam, lies or deception: asked for money' });
    expect(reportBody(msg(), 'p:c1', 'p9', 'IMMORAL', '')).toMatchObject({ targetType: 'PRIVATE_MESSAGE', reason: 'Immoral or indecent' });
    expect(messagePath('p:c1', 'm1', 'reaction')).toBe('/api/private-messages/conversations/c1/messages/m1/reaction');
    expect(messagePath('c1', 'm1', 'reaction')).toBe('/api/communities/c1/conversation/messages/m1/reaction');
  });
});

describe('what the server answers', () => {
  const answer = (ok: boolean, json: unknown) => ({ ok, status: ok ? 200 : 403, json: async () => json });
  function make(fetchFn: any) {
    let kept: ServerMessage = msg();
    const store = { patchMessage: (_id: string, f: (m: ServerMessage) => ServerMessage) => { kept = f(kept); } };
    return { sync: new ChatSync({ store: store as never, origin: 'https://x.example', fetchFn, accessToken: async () => 'T' }), message: () => kept };
  }

  it('a reaction is put on, and taken off when it is touched again', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(answer(true, { reactions: [{ emoji: '🙏', count: 2, mine: true }] })).mockResolvedValueOnce(answer(true, { reactions: [] }));
    const { sync, message } = make(fetchFn);
    expect(await sync.react('c1', message(), '🙏')).toBe(true);
    expect(reactionsOf(message())).toEqual([{ emoji: '🙏', count: 2, mine: true }]);
    expect(await sync.react('c1', message(), '🙏')).toBe(true);
    expect(fetchFn.mock.calls.map((c: any) => c[1].method)).toEqual(['PUT', 'DELETE']);
    expect(reactionsOf(message())).toEqual([]);
  });

  it('says why somebody cannot be blocked, and says so when the network failed', async () => {
    const { sync } = make(vi.fn().mockResolvedValueOnce(answer(true, {})).mockResolvedValueOnce(answer(false, { error: 'This person looks after your community, so they cannot be blocked.' })).mockRejectedValueOnce(new Error('offline')));
    expect(await sync.block('p9')).toBeNull();
    expect(await sync.block('p9')).toMatch(/cannot be blocked/);
    expect(await sync.report('c1', msg(), 'p9', 'OTHER', '')).toBe(t('failed_network'));
  });
});

describe('the app’s own words', () => {
  it('has every text in both languages, with the same places for names', () => {
    for (const key of Object.keys(TEXTS.en) as (keyof typeof TEXTS.en)[]) {
      expect(TEXTS.fr[key], key).toBeTruthy();
      const places = (s: string) => (s.match(/\{\{\w+\}\}/g) ?? []).sort();
      expect(places(TEXTS.fr[key]), key).toEqual(places(TEXTS.en[key]));
    }
  });

  it('shows the chat in French to a French reader', () => {
    setLang('fr');
    const now = new Date('2026-12-26T12:00:00').getTime();
    expect(dayLabel(now, now)).toBe('Aujourd’hui');
    expect(show(msg({ deleted: true, deletedBySender: true }))).toEqual({ kind: 'deleted', text: 'Ce message a été supprimé' });
    expect(presenceLabel({ online: false, typing: false, recording: false, lastSeenAt: '2026-12-25T10:45:00' }, now)).toBe('vu(e) hier à 10:45');
    expect(t('block', { name: 'Paul' })).toBe('Bloquer Paul');
  });
});
