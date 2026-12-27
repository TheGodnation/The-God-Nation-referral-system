import type { ChatStore } from './chatStore';
import type { GroupMeta, Membership, Metas, PrivateChat } from './chatList';
import { getLang } from './texts';

// Brings what the Chats page shows, and keeps the last answers on the phone, so the page opens at once and without internet.

type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json: () => Promise<any> }>;
export interface ListSyncDeps { store: Pick<ChatStore, 'getMeta' | 'setMeta'>; origin: string; fetchFn: FetchLike; accessToken: () => Promise<string | null> }
export interface PrivatePage { items: PrivateChat[]; total: number }

const PAGE = 100;
/** This many assemblies are asked about at the same moment (the National Coordinator looks after many). */
const TOGETHER = 4;

export class ListSync {
  constructor(private readonly d: ListSyncDeps) {}

  private async ask(path: string, method = 'GET'): Promise<any | null> {
    const token = await this.d.accessToken();
    if (!token) return null;
    try {
      const r = await this.d.fetchFn(`${this.d.origin}${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-app-language': getLang() }, body: method === 'POST' ? '{}' : undefined });
      return r.ok ? ((await r.json().catch(() => null)) ?? {}) : null;
    } catch {
      return null;
    }
  }
  private kept<T>(key: string): T | null {
    try {
      const raw = this.d.store.getMeta(key);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  }

  keptGroups = () => this.kept<Membership[]>('list:groups');
  keptMetas = () => this.kept<Metas>('list:metas') ?? {};
  keptChats = () => this.kept<PrivatePage>('list:private');

  async groups(): Promise<Membership[] | null> {
    const r = await this.ask('/api/member/me/community-memberships');
    if (!Array.isArray(r?.items)) return null;
    this.d.store.setMeta('list:groups', JSON.stringify(r.items));
    return r.items;
  }

  /** What each of these assemblies' cards shows; `each` is called as the answers come. */
  async metas(ids: string[], each: (id: string, meta: GroupMeta) => void): Promise<void> {
    const queue = [...ids];
    const got: Metas = {};
    const worker = async () => {
      for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
        const r = await this.ask(`/api/communities/${encodeURIComponent(id)}/conversation`);
        if (typeof r?.unreadCount !== 'number') continue;
        // Only what the card shows is kept (the answer also has the pinned messages in full).
        const { name, photoUrl, unreadCount, memberCount, onlineCount, faces, agreementRequired, lastMessage } = r;
        got[id] = { name, photoUrl, unreadCount, memberCount, onlineCount, faces: Array.isArray(faces) ? faces.slice(0, 5) : [], agreementRequired, lastMessage: lastMessage ? { ...lastMessage, body: lastMessage.body ? String(lastMessage.body).slice(0, 300) : null } : null };
        each(id, got[id]!);
      }
    };
    await Promise.all(Array.from({ length: Math.min(TOGETHER, ids.length) }, worker));
    if (Object.keys(got).length) this.d.store.setMeta('list:metas', JSON.stringify({ ...this.keptMetas(), ...got }));
  }

  async chats(page = 1): Promise<PrivatePage | null> {
    const r = await this.ask(`/api/private-messages/conversations?pageSize=${PAGE}${page > 1 ? `&page=${page}` : ''}`);
    if (!Array.isArray(r?.items)) return null;
    const found: PrivatePage = { items: r.items, total: Number(r.pagination?.total ?? r.items.length) };
    if (page === 1) this.d.store.setMeta('list:private', JSON.stringify(found));
    return found;
  }

  /** "Mark all as read". */
  async readAll(): Promise<boolean> {
    return (await this.ask('/api/private-messages/read-all', 'POST')) !== null;
  }
}
