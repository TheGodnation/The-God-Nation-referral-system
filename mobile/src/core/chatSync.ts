import type { ChatStore, ServerMessage } from './chatStore';
import { applyChange, type RecentChange } from './chatView';
import { kindOf, paths } from './chatKey';
import { forwardBody, targetsFrom, type ForwardTarget } from './forward';
import { reactionPath, reactionsOf, reportBody, type ReportKind } from './messageActions';
import { t } from './texts';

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

export interface RefreshResult { ok: boolean; added: number; canPost?: boolean; hasMore?: boolean; agreementRequired?: boolean; muted?: boolean }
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

export class ChatSync {
  private flushing = false;
  constructor(private readonly d: ChatSyncDeps) {}

  private async call(method: string, path: string, body?: object) {
    const token = await this.d.accessToken();
    if (!token) return { kind: 'signed-out' as const };
    try {
      const res = await this.d.fetchFn(`${this.d.origin}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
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
    const after = this.d.store.newestId(communityId);
    const q = after ? `?after=${encodeURIComponent(after)}&limit=${limit}` : `?limit=${limit}`;
    const base = paths(communityId).messages;
    let r = await this.call('GET', `${base}${q}`);
    // The kept message is gone on the server (deleted): start again from the latest page.
    if (r.kind === 'answer' && r.status === 400 && after) r = await this.call('GET', `${base}?limit=${limit}`);
    if (r.kind !== 'answer' || !r.ok || !Array.isArray(r.json?.items)) return { ok: false, added: 0 };
    const items = r.json.items as ServerMessage[];
    // Too many new ones for a single page: the server only says so; the latest page replaces the gap.
    if (r.json.newerOverflow) {
      const latest = await this.call('GET', `${base}?limit=${limit}`);
      if (latest.kind === 'answer' && latest.ok && Array.isArray(latest.json?.items)) {
        this.d.store.saveMessages(communityId, latest.json.items);
        return { ok: true, added: latest.json.items.length, canPost: latest.json.canPost, hasMore: latest.json.hasMore };
      }
    }
    this.d.store.saveMessages(communityId, items);
    if (kindOf(communityId) === 'private') this.keepHeader(communityId, r.json);
    // What changed on the latest messages meanwhile (ticks, reactions, edits, removals).
    if (Array.isArray(r.json.recent)) for (const c of r.json.recent as RecentChange[]) if (c?.id) this.d.store.patchMessage(c.id, (m) => applyChange(m, c));
    return { ok: true, added: items.length, canPost: r.json.canPost, hasMore: r.json.hasMore, agreementRequired: Boolean(r.json.agreementRequired), muted: Boolean(r.json.mute) };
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
    const r = await this.call(off ? 'DELETE' : 'PUT', reactionPath(key, message.id), off ? undefined : { emoji });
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
  async forward(key: string, messageId: string, picked: string[], markForwarded?: boolean): Promise<string | null> {
    const r = await this.call('POST', '/api/chat/forward', forwardBody(key, messageId, picked, markForwarded));
    return r.kind === 'answer' ? this.outcome(r) : t('forward_unsure');
  }

  private outcome(r: { kind: string; ok?: boolean; json?: any }): string | null {
    if (r.kind === 'answer' && r.ok) return null;
    return r.kind === 'answer' && typeof r.json?.error === 'string' ? r.json.error : t('failed_network');
  }

  /** The live event going on in this group; null when the server could not be asked (what is shown then stays). */
  async liveNow(communityId: string): Promise<GroupLive | null> {
    const r = await this.call('GET', `/api/live-events/current?communityId=${encodeURIComponent(communityId)}`);
    if (r.kind !== 'answer' || !r.ok) return null;
    const e = r.json?.event;
    const event = e && typeof e.id === 'string' ? { id: e.id, title: String(e.title ?? ''), hostName: String(e.hostName ?? ''), doorOpen: e.doorOpen === true } : null;
    return { event, canStart: r.json?.canStart === true };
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
        // A voice message or photo: its file goes up first (once: the key is kept), then the message names it.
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
          attachments = [{ storageKey, originalFilename: media.name, mimeType: media.mimeType, byteSize: media.size, ...(media.durationMs !== null && media.kind === 'voice' ? { durationMs: media.durationMs } : {}) }];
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
