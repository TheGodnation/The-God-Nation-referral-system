import type { ChatStore, ServerMessage } from './chatStore';
import { applyChange, type RecentChange } from './chatView';

// Talks to the assembly chat routes with the phone's token (no cookie, no CSRF token) and keeps ChatStore in step:
// "refresh" loads what is new, "flush" sends the outbox in order and stops at the first network failure.

type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json: () => Promise<any> }>;

export interface ChatSyncDeps {
  store: ChatStore;
  origin: string;
  fetchFn: FetchLike;
  /** The phone's current access token (null when signed out). */
  accessToken: () => Promise<string | null>;
  /** Called when the server says the token is no longer good (the app then asks the web view / refresh flow to sign in again). */
  onUnauthorized?: () => void;
}

export interface RefreshResult { ok: boolean; added: number; canPost?: boolean; hasMore?: boolean; agreementRequired?: boolean; muted?: boolean }
export interface FlushResult { sent: number; failed: number; offline: boolean }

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
    let r = await this.call('GET', `/api/communities/${encodeURIComponent(communityId)}/conversation/messages${q}`);
    // The kept message is gone on the server (deleted): start again from the latest page.
    if (r.kind === 'answer' && r.status === 400 && after) r = await this.call('GET', `/api/communities/${encodeURIComponent(communityId)}/conversation/messages?limit=${limit}`);
    if (r.kind !== 'answer' || !r.ok || !Array.isArray(r.json?.items)) return { ok: false, added: 0 };
    const items = r.json.items as ServerMessage[];
    // Too many new ones for a single page: the server only says so; the latest page replaces the gap.
    if (r.json.newerOverflow) {
      const latest = await this.call('GET', `/api/communities/${encodeURIComponent(communityId)}/conversation/messages?limit=${limit}`);
      if (latest.kind === 'answer' && latest.ok && Array.isArray(latest.json?.items)) {
        this.d.store.saveMessages(communityId, latest.json.items);
        return { ok: true, added: latest.json.items.length, canPost: latest.json.canPost, hasMore: latest.json.hasMore };
      }
    }
    this.d.store.saveMessages(communityId, items);
    // What changed on the latest messages meanwhile (ticks, reactions, edits, removals).
    if (Array.isArray(r.json.recent)) for (const c of r.json.recent as RecentChange[]) if (c?.id) this.d.store.patchMessage(c.id, (m) => applyChange(m, c));
    return { ok: true, added: items.length, canPost: r.json.canPost, hasMore: r.json.hasMore, agreementRequired: Boolean(r.json.agreementRequired), muted: Boolean(r.json.mute) };
  }

  /** Tells the server this member has read up to this message (the senders' ticks turn blue). Best effort. */
  async markRead(communityId: string, messageId: string): Promise<void> {
    await this.call('POST', `/api/communities/${encodeURIComponent(communityId)}/conversation/read`, { messageId });
  }

  /** The chat's name for its title (kept on the phone for next time); null when unknown. */
  async title(communityId: string): Promise<string | null> {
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
        const r = await this.call('POST', `/api/communities/${encodeURIComponent(item.communityId)}/conversation/messages`, {
          body: item.body,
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
