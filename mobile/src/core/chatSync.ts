import { previewOf, type LinkPreview } from './linkPreview';
import { wallpaperOf, type Wallpaper } from './wallpaper';
import { coordinatorMessageOf, peopleSummary, teachingNowOf, teachingTodayOf, type CoordinatorMessage, type PeopleSummary, type TeachingNow, type TeachingToday } from './chatTop';
import type { ChatStore, ServerMessage } from './chatStore';
import { applyChange, type RecentChange } from './chatView';
import { idOf, kindOf, paths } from './chatKey';
import type { Level, MyTurn } from './cards';
import { turnOf } from './cards';
import { journeyOf, type Journey } from './journey';
import { plainText } from './richText';
import { forwardBody, targetsFrom, type ForwardTarget } from './forward';
import { messagePath, reactionsOf, reportBody, type ReportKind } from './messageActions';
import { getLang, t } from './texts';

// Talks to the assembly chat routes with the phone's token (no cookie, no CSRF token) and keeps ChatStore in step:
// "refresh" loads what is new, "flush" sends the outbox in order and stops at the first network failure.

type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json: () => Promise<any> }>;

export interface ChatSyncDeps {
  store: ChatStore;
  origin: string;
  fetchFn: FetchLike;
  /** The phone's current access token (null when signed out). */
  accessToken: () => Promise<string | null>;
  /** Puts a file of the phone on the upload address the server gave (a plain PUT). Throws when the network fails; says `missing` when the file is gone. */
  uploadFile?: (uri: string, uploadUrl: string, mimeType: string) => Promise<{ ok: boolean; status: number; missing?: boolean }>;
  /** Called when the server says the token is no longer good (the app then asks the web view / refresh flow to sign in again). */
  onUnauthorized?: () => void;
}

export interface RefreshResult {
  ok: boolean;
  added: number;
  canPost?: boolean;
  agreementRequired?: boolean;
  muted?: boolean;
  /** Too much came in between: what was kept (and shown) before is no longer next to the newest page. */
  restarted?: boolean;
  /** How many messages of others wait to be read, as the server counts them. */
  unreadCount?: number;
  administrator?: boolean;
  /** Who is writing or recording in the assembly right now, and how many people it has. */
  typing?: string[];
  recording?: { name: string }[];
  members?: number;
  online?: number;
}
export interface Pin { messageId: string; words: string; sender: string; unseen: boolean }
/** An assembly's name, picture and pinned messages, kept on the phone for the next time. */
export interface GroupInfo { name: string; photoUrl: string | null; canPin: boolean; pins: Pin[]; /** May record teachings here (the website's tools). */ canPostTeaching?: boolean }
export interface Found { id: string; sender: string; words: string; createdAt: string; own: boolean }
export interface PrivateHeader {
  title: string;
  /** The other side, when it is a person (needed to report or block them). */
  personId?: string | null;
  photoUrl: string | null;
  /** "NATIONAL_COORDINATOR" when the other side is the central admin. */
  badge: string | null;
  /** The language the other side reads (shown only to the organisation side), so the writer knows which to use. */
  language: 'en' | 'fr' | null;
  online: boolean;
  lastSeenAt: string | null;
  typing: boolean;
  recording: boolean;
}
export interface FlushResult { sent: number; failed: number; offline: boolean }

/** The live event of a group, and whether this person may start one there. */
export interface GroupLive {
  event: { id: string; title: string; hostName: string; doorOpen: boolean } | null;
  canStart: boolean;
}

/** The names in a list of people (each one a name, or something with a name). */
const names = (v: unknown): string[] =>
  Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : typeof x?.name === 'string' ? x.name : '')).filter(Boolean) : [];

/** My message with new words: its old translation no longer matches. */
export const editedMessage = (m: ServerMessage, body: string): ServerMessage => ({ ...m, body, edited: true, translation: null });

export class ChatSync {
  private flushing = false;
  constructor(private readonly d: ChatSyncDeps) {}

  private async call(method: string, path: string, body?: object) {
    const token = await this.d.accessToken();
    if (!token) return { kind: 'signed-out' as const };
    try {
      const res = await this.d.fetchFn(`${this.d.origin}${path}`, {
        method,
        // The language the member reads: the server sends translations into it, as it does for the website.
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-app-language': getLang() },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (res.status === 401) {
        this.d.onUnauthorized?.();
        return { kind: 'signed-out' as const };
      }
      const json = await res.json().catch(() => null);
      return { kind: 'answer' as const, ok: res.ok, status: res.status, json };
    } catch {
      return { kind: 'offline' as const };
    }
  }

  /** Brings the newest messages of one chat onto the phone: everything after the newest kept one, or the latest page the first time. */
  async refresh(communityId: string, limit = 50): Promise<RefreshResult> {
    // Another language than last time: the latest page again, with the translations into this one.
    const spoken = this.d.store.getMeta(`lang:${communityId}`);
    const switched = spoken !== null && spoken !== getLang();
    const after = switched ? null : this.d.store.newestId(communityId);
    const q = after ? `?after=${encodeURIComponent(after)}&limit=${limit}` : `?limit=${limit}`;
    const base = paths(communityId).messages;
    let r = await this.call('GET', `${base}${q}`);
    // The kept message is gone on the server (deleted): start again from the latest page.
    if (r.kind === 'answer' && r.status === 400 && after) r = await this.call('GET', `${base}?limit=${limit}`);
    if (r.kind !== 'answer' || !r.ok || !Array.isArray(r.json?.items)) return { ok: false, added: 0 };
    let items = r.json.items as ServerMessage[];
    let restarted = switched;
    // Too many new ones for a single page: the server only says so; the latest page replaces the gap.
    if (r.json.newerOverflow) {
      const latest = await this.call('GET', `${base}?limit=${limit}`);
      if (latest.kind !== 'answer' || !latest.ok || !Array.isArray(latest.json?.items)) return { ok: false, added: 0 };
      r = latest;
      items = latest.json.items;
      restarted = true;
    }
    if (restarted) this.d.store.replaceMessages(communityId, items);
    else this.d.store.saveMessages(communityId, items);
    this.d.store.setMeta(`lang:${communityId}`, getLang());
    if (kindOf(communityId) === 'private') this.keepHeader(communityId, r.json);
    // What changed on the latest messages meanwhile (ticks, reactions, edits, removals).
    if (Array.isArray(r.json.recent)) for (const c of r.json.recent as RecentChange[]) if (c?.id) this.d.store.patchMessage(c.id, (m) => applyChange(m, c));
    return {
      ok: true,
      added: items.length,
      canPost: r.json.canPost,
      agreementRequired: Boolean(r.json.agreementRequired),
      muted: Boolean(r.json.mute),
      restarted,
      unreadCount: typeof r.json.unreadCount === 'number' ? r.json.unreadCount : undefined,
      administrator: r.json.isAdministrator === true,
      typing: names(r.json.typing),
      recording: names(r.json.recording).map((name) => ({ name })),
      members: typeof r.json.memberCount === 'number' ? r.json.memberCount : undefined,
      online: typeof r.json.onlineCount === 'number' ? r.json.onlineCount : undefined,
    };
  }

  /** The page of messages before this one (scrolling back); null when the server could not be asked. Not kept on the phone. */
  async older(key: string, beforeId: string, limit = 50): Promise<{ items: ServerMessage[]; hasMore: boolean } | null> {
    const r = await this.call('GET', `${paths(key).messages}?before=${encodeURIComponent(beforeId)}&limit=${limit}`);
    return r.kind === 'answer' && r.ok && Array.isArray(r.json?.items) ? { items: r.json.items, hasMore: r.json.hasMore === true } : null;
  }

  /** The messages with these words in them, newest first; or the words to show when it could not be done. */
  async search(key: string, words: string): Promise<Found[] | string> {
    const r = await this.call('GET', `${paths(key).search}?q=${encodeURIComponent(words)}`);
    if (r.kind !== 'answer' || !r.ok || !Array.isArray(r.json?.items)) return this.outcome(r) ?? t('failed_network');
    return (r.json.items as Record<string, unknown>[]).map((m) => ({ id: String(m.id), sender: String(m.senderName ?? ''), words: String(m.body ?? ''), createdAt: String(m.createdAt ?? ''), own: m.isOwn === true }));
  }

  /** Tells the others I am writing or recording (or have stopped). Best effort. */
  async signal(key: string, what: 'typing' | 'recording' | 'stopped'): Promise<void> {
    await this.call('POST', paths(key).typing, what === 'recording' ? { recording: true } : { typing: what === 'typing' });
  }

  // The acts on my own message (and the ones of those who look after the assembly): null when done, or the words to show.
  async edit(key: string, id: string, body: string): Promise<string | null> {
    const r = await this.call('PATCH', messagePath(key, id), { body });
    if (r.kind === 'answer' && r.ok) this.d.store.patchMessage(id, (m) => editedMessage(m, body));
    return this.outcome(r);
  }
  async hide(key: string, id: string): Promise<string | null> {
    const r = await this.call('POST', messagePath(key, id, 'hide'), {});
    if (r.kind === 'answer' && r.ok) this.d.store.removeMessage(id);
    return this.outcome(r);
  }
  /** `mine`: "delete for everyone" on my own message; otherwise a leader removes somebody's. */
  async remove(key: string, id: string, mine: boolean): Promise<string | null> {
    const r = await (mine ? this.call('POST', messagePath(key, id, 'unsend'), {}) : this.call('DELETE', messagePath(key, id)));
    if (r.kind === 'answer' && r.ok) this.d.store.patchMessage(id, (m) => applyChange(m, { id, deleted: true, deletedBySender: mine }));
    return this.outcome(r);
  }
  async pin(key: string, id: string, on: boolean): Promise<string | null> {
    const r = await this.call(on ? 'PUT' : 'DELETE', messagePath(key, id, 'pin'), on ? {} : undefined);
    if (r.kind === 'answer' && r.ok) this.d.store.patchMessage(id, (m) => ({ ...m, pinned: on }));
    return this.outcome(r);
  }

  /** What is kept of an assembly's name, picture and pins; null the first time. */
  keptInfo(key: string): GroupInfo | null {
    try {
      const raw = this.d.store.getMeta(`info:${key}`);
      return raw ? (JSON.parse(raw) as GroupInfo) : null;
    } catch {
      return null;
    }
  }
  async info(key: string): Promise<GroupInfo | null> {
    const r = await this.call('GET', paths(key).messages.replace(/\/messages$/, ''));
    if (r.kind !== 'answer' || !r.ok || typeof r.json?.name !== 'string') return null;
    const info: GroupInfo = {
      name: r.json.name,
      photoUrl: typeof r.json.photoUrl === 'string' ? r.json.photoUrl : null,
      canPin: r.json.canPin === true,
      canPostTeaching: r.json.canPostTeaching === true,
      pins: (Array.isArray(r.json.pins) ? r.json.pins : [])
        .filter((p: any) => typeof p?.messageId === 'string')
        .map((p: any) => ({
          messageId: p.messageId,
          words: plainText(String(p.translation?.translatedBody ?? p.body ?? p.teachingTitle ?? '')).slice(0, 200) || t('attachment'),
          sender: String(p.senderName ?? ''),
          unseen: p.unseen === true,
        })),
    };
    this.d.store.setMeta(`info:${key}`, JSON.stringify(info));
    this.d.store.setMeta(`title:${key}`, info.name);
    return info;
  }

  /** A private chat's header (who it is with, their picture, whether they are online), kept from the last answer. */
  header(key: string): PrivateHeader | null {
    try {
      const raw = this.d.store.getMeta(`header:${key}`);
      return raw ? (JSON.parse(raw) as PrivateHeader) : null;
    } catch {
      return null;
    }
  }

  private keepHeader(key: string, json: any): void {
    if (typeof json?.otherPartyType !== 'string') return;
    const central = json.otherPartyType === 'CENTRAL_AUTHORITY';
    const header: PrivateHeader = {
      title: central ? 'Headquarters' : String(json.otherPartyName ?? 'Someone'),
      personId: typeof json.otherPartyPersonId === 'string' ? json.otherPartyPersonId : null,
      photoUrl: typeof json.otherPartyPhotoUrl === 'string' ? json.otherPartyPhotoUrl : null,
      badge: typeof json.otherPartyBadge === 'string' ? json.otherPartyBadge : null,
      language: json.otherPartyLanguage === 'fr' || json.otherPartyLanguage === 'en' ? json.otherPartyLanguage : null,
      online: Boolean(json.otherPartyPresence?.online),
      lastSeenAt: typeof json.otherPartyPresence?.lastSeenAt === 'string' ? json.otherPartyPresence.lastSeenAt : null,
      typing: Boolean(json.typing),
      recording: Boolean(json.recording),
    };
    this.d.store.setMeta(`header:${key}`, JSON.stringify(header));
  }

  /** A short-lived address to see or hear one attachment of a message; null when it cannot be had (offline, not allowed). */
  async mediaUrl(key: string, messageId: string, attachmentId: string): Promise<string | null> {
    const r = await this.call('GET', paths(key).download(messageId, attachmentId));
    return r.kind === 'answer' && r.ok && typeof r.json?.url === 'string' ? r.json.url : null;
  }

  /** Tells the server this member has read up to this message (the senders' ticks turn blue). Best effort. */
  async markRead(communityId: string, messageId: string): Promise<void> {
    await this.call('POST', paths(communityId).read, { messageId });
  }

  /** Puts my reaction on a message, or takes it off when it is the one I already gave. True when the server accepted it. */
  async react(key: string, message: ServerMessage, emoji: string): Promise<boolean> {
    const off = reactionsOf(message).some((r) => r.mine && r.emoji === emoji);
    const r = await this.call(off ? 'DELETE' : 'PUT', messagePath(key, message.id, 'reaction'), off ? undefined : { emoji });
    if (r.kind !== 'answer' || !r.ok || !Array.isArray(r.json?.reactions)) return false;
    this.d.store.patchMessage(message.id, (m) => ({ ...m, reactions: r.json.reactions }));
    return true;
  }

  /** Reports a message to the leaders and the National Coordinator; null when it was sent, or the words to show. */
  async report(key: string, message: ServerMessage, personId: string, kind: ReportKind, note: string): Promise<string | null> {
    return this.outcome(await this.call('POST', '/api/member/reports', reportBody(message, key, personId, kind, note)));
  }

  /** Blocks a person (the server refuses for the people who look after the community); null when done, or the words to show. */
  async block(personId: string): Promise<string | null> {
    return this.outcome(await this.call('POST', '/api/member/blocks', { personId }));
  }

  /** The chats a message can be forwarded to, and whether this person may leave the "Forwarded" label off; null when offline. */
  async forwardChoices(): Promise<{ targets: ForwardTarget[]; canHideLabel: boolean } | null> {
    const [groups, privates, activity, options] = await Promise.all([
      this.call('GET', '/api/member/me/community-memberships'),
      this.call('GET', '/api/private-messages/conversations?pageSize=100'),
      this.call('GET', '/api/chat/forward/activity'),
      this.call('GET', '/api/chat/forward/options'),
    ]);
    const json = (r: { kind: string; ok?: boolean; json?: any }) => (r.kind === 'answer' && r.ok ? r.json : null);
    if (!json(groups) && !json(privates)) return null;
    return { targets: targetsFrom(json(groups), json(privates), json(activity)), canHideLabel: json(options)?.canHideLabel === true };
  }

  /**
   * Sends a copy of a message to other chats; null when done, or the words to show. It is never tried again by itself: when the answer
   * was lost the copies may already be there, and a second try would send them twice.
   */
  async forward(key: string, messageId: string | string[], picked: string[], markForwarded?: boolean): Promise<string | null> {
    const r = await this.call('POST', '/api/chat/forward', forwardBody(key, messageId, picked, markForwarded));
    return r.kind === 'answer' ? this.outcome(r) : t('forward_unsure');
  }

  private outcome(r: { kind: string; ok?: boolean; json?: any }): string | null {
    if (r.kind === 'answer' && r.ok) return null;
    return r.kind === 'answer' && typeof r.json?.error === 'string' ? r.json.error : t('failed_network');
  }

  // ----- the special cards, and a student's chat with the National Coordinator -----

  /** The gathering of a card, as the server tells it (read by gatheringOf); null when it could not be asked. */
  async gathering(eventId: string): Promise<unknown | null> {
    const r = await this.call('GET', `/api/gatherings/${encodeURIComponent(eventId)}`);
    return r.kind === 'answer' && r.ok ? r.json : null;
  }

  /** Rates a teaching (null takes the rating back): the card as it is now, or null when it could not be saved. */
  async rate(messageId: string, level: Level | null): Promise<unknown | null> {
    const r = await this.call('POST', '/api/member/teaching-rota/rate', { messageId, level });
    if (r.kind !== 'answer' || !r.ok || !r.json?.card) return null;
    this.d.store.patchMessage(messageId, (m) => ({ ...m, ratingCard: r.json.card }));
    return r.json.card;
  }

  /** My own next scripture teaching in this group; undefined when it could not be asked. */
  async myTurn(communityId: string): Promise<MyTurn | null | undefined> {
    const r = await this.call('GET', `/api/scripture-turns/mine?communityId=${encodeURIComponent(communityId)}`);
    return r.kind === 'answer' && r.ok ? turnOf(r.json) : undefined;
  }
  /** Gives my recorded teaching: kept for its time, or posted when it is the time. The words of the problem when it did not go. */
  async giveTeaching(turnId: string, communityId: string, v: { uri: string; mimeType: string; name: string; size: number; durationMs: number; storageKey?: string }): Promise<{ posted: boolean } | { problem: string }> {
    if (!v.storageKey) {
      const auth = await this.call('POST', paths(communityId).authorize, { originalFilename: v.name, mimeType: v.mimeType, byteSize: v.size });
      if (auth.kind !== 'answer' || !auth.ok || !this.d.uploadFile) return { problem: this.outcome(auth) ?? t('failed_network') };
      const up = await this.d.uploadFile(v.uri, String(auth.json?.uploadUrl), v.mimeType).catch(() => null);
      if (!up?.ok) return { problem: t('failed_network') };
      // Sent again after a cut: the file already up is not sent a second time.
      v.storageKey = String(auth.json?.storageKey);
    }
    const r = await this.call('POST', `/api/scripture-turns/${encodeURIComponent(turnId)}/voice`, { storageKey: v.storageKey, mimeType: v.mimeType, byteSize: v.size, durationMs: Math.round(v.durationMs) });
    const problem = this.outcome(r);
    return problem === null && r.kind === 'answer' ? { posted: r.json?.posted === true } : { problem: problem ?? t('failed_network') };
  }
  async dropTeaching(turnId: string): Promise<string | null> {
    return this.outcome(await this.call('DELETE', `/api/scripture-turns/${encodeURIComponent(turnId)}/voice`));
  }
  async keptTeachingUrl(turnId: string): Promise<string | null> {
    const r = await this.call('GET', `/api/scripture-turns/${encodeURIComponent(turnId)}/voice-url`);
    return r.kind === 'answer' && r.ok && typeof r.json?.url === 'string' ? r.json.url : null;
  }

  /** Does the member still have to answer the conditions of the Leadership Academy, in this private chat? */
  async agreementPending(key: string): Promise<boolean> {
    const r = await this.call('GET', '/api/member/training/agreement');
    return r.kind === 'answer' && r.ok && r.json?.pending === true && r.json?.conversationId === idOf(key);
  }
  /** "Yes, I agree". The app asks for the founder's approval, as the Play Store app always did. */
  async agree(): Promise<boolean> {
    const r = await this.call('POST', '/api/member/training/agree', { approval: true });
    return r.kind === 'answer' && r.ok;
  }
  async journey(): Promise<Journey | null> {
    const r = await this.call('GET', '/api/member/exam-world');
    return r.kind === 'answer' && r.ok ? journeyOf(r.json) : null;
  }

  /** The live event going on in this group; null when the server could not be asked (what is shown then stays). */
  async liveNow(communityId: string): Promise<GroupLive | null> {
    const r = await this.call('GET', `/api/live-events/current?communityId=${encodeURIComponent(communityId)}`);
    if (r.kind !== 'answer' || !r.ok) return null;
    const e = r.json?.event;
    const event = e && typeof e.id === 'string' ? { id: e.id, title: String(e.title ?? ''), hostName: String(e.hostName ?? ''), doorOpen: e.doorOpen === true } : null;
    return { event, canStart: r.json?.canStart === true };
  }

  /** The card under a link; undefined when the server could not be asked (it is asked again later). */
  async linkPreview(url: string): Promise<LinkPreview | null | undefined> {
    const r = await this.call('GET', `/api/member/link-preview?url=${encodeURIComponent(url)}`);
    return r.kind === 'answer' && r.ok ? previewOf(r.json) : undefined;
  }

  /** The member's own invite code, for the link of a shared gathering; null when it cannot be had. */
  async referralCode(): Promise<string | null> {
    const r = await this.call('GET', '/api/member/referrals/links');
    return r.kind === 'answer' && r.ok && typeof r.json?.referralCode === 'string' ? r.json.referralCode : null;
  }

  /** The background of the chats, as the organisation chose it on the website. */
  keptWallpaper(): Wallpaper {
    return wallpaperOf(this.d.store.getMeta('wallpaper'));
  }

  async wallpaper(): Promise<Wallpaper | undefined> {
    const r = await this.call('GET', '/api/settings/public');
    if (r.kind !== 'answer' || !r.ok || !r.json?.chatWallpaper) return undefined;
    const kept = JSON.stringify(r.json.chatWallpaper);
    this.d.store.setMeta('wallpaper', kept);
    return wallpaperOf(kept);
  }

  /** The faces at the top of a group chat, as last seen (kept on the phone). */
  keptPeople(communityId: string): PeopleSummary | null {
    try {
      return JSON.parse(this.d.store.getMeta(`people:${communityId}`) ?? 'null') as PeopleSummary | null;
    } catch {
      return null;
    }
  }

  /** The assembly's people, cut down to the faces that are drawn; undefined when the server could not be asked. */
  async people(communityId: string): Promise<PeopleSummary | null | undefined> {
    const r = await this.call('GET', `/api/communities/${communityId}/conversation/members`);
    if (r.kind !== 'answer' || !r.ok || !Array.isArray(r.json?.members)) return undefined;
    const summary = peopleSummary(r.json.members);
    this.d.store.setMeta(`people:${communityId}`, JSON.stringify(summary));
    return summary;
  }

  async teachingNow(communityId: string): Promise<TeachingNow[] | undefined> {
    const r = await this.call('GET', `/api/communities/${communityId}/conversation/teaching-now`);
    return r.kind === 'answer' && r.ok ? teachingNowOf(r.json?.items, getLang() === 'fr') : undefined;
  }

  async teachingToday(communityId: string): Promise<TeachingToday[] | undefined> {
    const r = await this.call('GET', `/api/communities/${communityId}/conversation/teaching-today`);
    return r.kind === 'answer' && r.ok ? teachingTodayOf(r.json?.items) : undefined;
  }

  /** The unread private message from the National Coordinator, if any; undefined when the server could not be asked. */
  async coordinatorMessage(): Promise<CoordinatorMessage | null | undefined> {
    const r = await this.call('GET', '/api/private-messages/conversations?pageSize=100');
    return r.kind === 'answer' && r.ok && Array.isArray(r.json?.items) ? coordinatorMessageOf(r.json.items) : undefined;
  }

  /** The chat's name for its title (kept on the phone for next time); null when unknown. */
  async title(communityId: string): Promise<string | null> {
    if (kindOf(communityId) === 'private') return this.header(communityId)?.title ?? null;
    const kept = this.d.store.getMeta(`title:${communityId}`);
    const r = await this.call('GET', '/api/member/me/community-memberships');
    if (r.kind === 'answer' && r.ok && Array.isArray(r.json?.items)) {
      const hit = (r.json.items as { communityId?: string; communityName?: string }[]).find((i) => i.communityId === communityId);
      if (hit?.communityName) {
        this.d.store.setMeta(`title:${communityId}`, hit.communityName);
        return hit.communityName;
      }
    }
    return kept;
  }

  /** Sends the waiting messages one by one, oldest first. A message sent twice by mistake is still one (same clientId on the server). */
  async flush(): Promise<FlushResult> {
    if (this.flushing) return { sent: 0, failed: 0, offline: false };
    this.flushing = true;
    let sent = 0;
    let failed = 0;
    try {
      for (const item of this.d.store.outbox().filter((o) => o.state === 'waiting')) {
        // A voice message, photo, video or document: its file goes up first (once: the key is kept), then the message names it.
        let attachments: object[] | undefined;
        if (item.media) {
          const media = item.media;
          let storageKey = media.storageKey;
          if (!storageKey) {
            if (!this.d.uploadFile) return { sent, failed, offline: false };
            const auth = await this.call('POST', paths(item.communityId).authorize, { originalFilename: media.name, mimeType: media.mimeType, byteSize: media.size });
            if (auth.kind === 'offline' || auth.kind === 'signed-out') return { sent, failed, offline: true };
            if (!auth.ok) {
              const permanent = auth.status >= 400 && auth.status < 500 && auth.status !== 429 && auth.status !== 408;
              this.d.store.markAttempt(item.clientId, String(auth.json?.error ?? `Error ${auth.status}`), permanent);
              failed += 1;
              if (!permanent) return { sent, failed, offline: false };
              continue;
            }
            let up: { ok: boolean; status: number; missing?: boolean };
            try {
              up = await this.d.uploadFile(media.uri, String(auth.json?.uploadUrl), media.mimeType);
            } catch {
              return { sent, failed, offline: true };
            }
            if (up.missing) {
              this.d.store.markAttempt(item.clientId, 'The file is no longer on this phone.', true);
              failed += 1;
              continue;
            }
            if (!up.ok) {
              // The upload link may have run out: a new one is asked for at the next try.
              this.d.store.markAttempt(item.clientId, `The upload did not finish (${up.status}).`, false);
              failed += 1;
              return { sent, failed, offline: false };
            }
            storageKey = String(auth.json?.storageKey);
            this.d.store.setMediaKey(item.clientId, storageKey);
          }
          attachments = [{ storageKey, originalFilename: media.name, mimeType: media.mimeType, byteSize: media.size, ...(media.durationMs !== null && (media.kind === 'voice' || media.kind === 'video') ? { durationMs: media.durationMs } : {}) }];
        }
        const r = await this.call('POST', paths(item.communityId).messages, {
          ...(item.body ? { body: item.body } : {}),
          ...(attachments ? { attachments } : {}),
          clientId: item.clientId,
          ...(item.replyToMessageId ? { replyToMessageId: item.replyToMessageId } : {}),
        });
        if (r.kind === 'offline' || r.kind === 'signed-out') return { sent, failed, offline: true };
        if (r.ok) {
          this.d.store.markSent(item.clientId, item.communityId);
          sent += 1;
          continue;
        }
        // The server answered "no": 4xx (except "too many, wait") will never succeed by waiting; 5xx and 429 are tried again later.
        const permanent = r.status >= 400 && r.status < 500 && r.status !== 429 && r.status !== 408;
        this.d.store.markAttempt(item.clientId, String(r.json?.error ?? `Error ${r.status}`), permanent);
        failed += 1;
        // Keep the order of a chat: do not jump over a message that is still waiting to be retried.
        if (!permanent) return { sent, failed, offline: false };
      }
      return { sent, failed, offline: false };
    } finally {
      this.flushing = false;
    }
  }
}
