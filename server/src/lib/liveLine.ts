import { forgetSharedReads } from './roomShare';
import { noteArrival } from './healthCounters';
import { personFromBearerHeader } from './mobileBearer';
import type { IncomingMessage, Server } from 'http';
import type { Duplex } from 'stream';
import { WebSocketServer, WebSocket } from 'ws';
import { prisma } from './prisma';
import { hashToken } from './auth';
import { MEMBER_SESSION_COOKIE_NAME } from './memberAuth';
import { isCentralAdminPerson } from './centralAdmin';
import { CLIENT_URL } from './env';

// The live line: a WebSocket each signed-in phone keeps open, so a new message is known at once instead of at the next
// "anything new?" check (every 5 to 30 seconds). The line carries only a tiny signal ("something changed in this chat");
// the phone then fetches the change the same safe way it always did. If the line is off or broken, the phone goes back to
// asking every few seconds, so nothing depends on it.
//
// One server process holds the connections. With more than one server the signals would also need Redis (see the plan).

export type Poke = { t: 'poke'; k: 'g' | 'p' | 'e'; id: string };

interface Conn {
  ws: WebSocket;
  personId: string;
  communityIds: Set<string>;
  everything: boolean;
  alive: boolean;
  refreshedAt: number;
  openedAt: number;
}

const conns = new Set<Conn>();
const byPerson = new Map<string, Set<Conn>>();

const MAX_CONNECTIONS = Number(process.env.LIVE_LINE_MAX ?? 4000);
const MAX_PER_PERSON = 6;
const PING_MS = 25_000;
const MEMBERSHIP_REFRESH_MS = 3 * 60_000;

export const liveLineEnabled = () => String(process.env.LIVE_LINE ?? 'on').toLowerCase() !== 'off';
export const liveLineStats = () => ({ connections: conns.size, people: byPerson.size });

/**
 * Measures how fast messages arrive (for the morning health note): called when a phone fetched what is new. Counts only a phone that was
 * already on the live line when the message was written; one that comes back after an hour says nothing about speed.
 */
export function noteFetched(personId: string, newest: { createdAt: Date; senderPersonId?: string | null } | undefined, now = Date.now()): void {
  if (!newest || newest.senderPersonId === personId) return;
  const written = newest.createdAt.getTime();
  for (const c of byPerson.get(personId) ?? []) if (c.openedAt < written) return noteArrival(now - written);
}

function send(conn: Conn, message: unknown): void {
  if (conn.ws.readyState !== WebSocket.OPEN) return;
  try {
    conn.ws.send(JSON.stringify(message));
  } catch {
    // a broken line is cleaned up by its own close handler
  }
}

async function loadMemberships(conn: Conn): Promise<void> {
  const [memberships, roles, central] = await Promise.all([
    prisma.communityMembership.findMany({ where: { personId: conn.personId, status: 'ACTIVE' }, select: { communityId: true } }),
    prisma.roleAssignment.findMany({ where: { personId: conn.personId, status: 'ACTIVE', communityId: { not: null } }, select: { communityId: true } }),
    isCentralAdminPerson(conn.personId),
  ]);
  conn.communityIds = new Set([...memberships.map((m) => m.communityId), ...roles.map((r) => r.communityId as string)]);
  conn.everything = central;
  conn.refreshedAt = Date.now();
}

/** Tells everyone on the line who belongs to this group's chat. */
export function pokeCommunity(communityId: string): void {
  // Everyone asks for the chat now: with what has just been written in it.
  forgetSharedReads(communityId);
  const message: Poke = { t: 'poke', k: 'g', id: communityId };
  for (const c of conns) if (c.everything || c.communityIds.has(communityId)) send(c, message);
}

/** Tells everyone in this group that its live event changed (started, door, line, turn, ended). The id is the group's id. */
export function pokeLiveEvent(communityId: string): void {
  const message: Poke = { t: 'poke', k: 'e', id: communityId };
  for (const c of conns) if (c.everything || c.communityIds.has(communityId)) send(c, message);
}

/** Tells these people (all their phones) about a private chat. */
export function pokePersons(personIds: string[], conversationId: string): void {
  const message: Poke = { t: 'poke', k: 'p', id: conversationId };
  for (const id of personIds) for (const c of byPerson.get(id) ?? []) send(c, message);
}

// ---- Finding out who a change is for (cached: a conversation never changes group or people) ----

const communityOfConversation = new Map<string, string>();
const peopleOfPrivate = new Map<string, string[]>();

function remember<K, V>(map: Map<K, V>, key: K, value: V): V {
  if (map.size > 5000) map.delete(map.keys().next().value as K);
  map.set(key, value);
  return value;
}

async function communityFor(conversationId: string): Promise<string | null> {
  const known = communityOfConversation.get(conversationId);
  if (known) return known;
  const row = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { communityId: true } });
  return row ? remember(communityOfConversation, conversationId, row.communityId) : null;
}

async function peopleFor(conversationId: string): Promise<string[]> {
  const known = peopleOfPrivate.get(conversationId);
  if (known) return known;
  const row = await prisma.privateConversation.findUnique({
    where: { id: conversationId },
    select: { memberPersonId: true, initiatorPersonId: true, initiatorUser: { select: { personId: true } } },
  });
  if (!row) return [];
  const people = [row.memberPersonId, row.initiatorPersonId, row.initiatorUser?.personId].filter((x): x is string => Boolean(x));
  return remember(peopleOfPrivate, conversationId, [...new Set(people)]);
}

/** Tells both people of a private chat that something changed there (for example "is recording…"). */
export async function pokePrivateConversation(conversationId: string): Promise<void> {
  const people = await peopleFor(conversationId);
  if (people.length) pokePersons(people, conversationId);
}

// ---- Sending a signal when a message or what belongs to it is written (every writer is covered at once) ----

const pending = new Map<string, ReturnType<typeof setTimeout>>();

function later(key: string, delayMs: number, run: () => void): void {
  if (pending.has(key)) return;
  pending.set(
    key,
    setTimeout(() => {
      pending.delete(key);
      try {
        run();
      } catch {
        // best effort
      }
    }, delayMs),
  );
}

/** Who has read something since the last signal about it, by group. */
const readers = new Map<string, Set<string>>();

/**
 * A "read" mark changes only the ticks of those whose messages are on the screen, and the unread number on the reader's own other phones:
 * they alone are told, not everybody in the chat.
 */
async function pokeAboutReading(communityId: string, conversationId: string, who: Set<string>): Promise<void> {
  const recent = await prisma.message.findMany({ where: { conversationId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 60, select: { senderPersonId: true } });
  forgetSharedReads(communityId);
  const message: Poke = { t: 'poke', k: 'g', id: communityId };
  for (const id of new Set([...who, ...recent.map((m) => m.senderPersonId)])) for (const c of byPerson.get(id) ?? []) send(c, message);
}

const READ_MARKS_MS = 3000;
const lastReadPoke = new Map<string, number>();
const GROUP_MODELS = new Set(['Message', 'MessageReaction', 'MessagePin', 'MessageAttachment', 'CommunityConversationRead']);
const PRIVATE_MODELS = new Set(['PrivateMessage', 'PrivateMessageReaction', 'PrivateMessageAttachment', 'PrivateConversationRead']);
const ACTIONS = new Set(['create', 'createMany', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany']);

function conversationIdsOf(params: any, result: any): string[] {
  const ids = new Set<string>();
  const add = (v: unknown) => {
    if (typeof v === 'string') ids.add(v);
  };
  add(result?.conversationId);
  const data = params.args?.data;
  if (Array.isArray(data)) data.forEach((d: any) => add(d?.conversationId));
  else add(data?.conversationId);
  add(params.args?.where?.conversationId);
  add(params.args?.create?.conversationId);
  return [...ids];
}

async function conversationIdViaMessage(model: string, params: any, result: any): Promise<string | null> {
  const messageId = result?.messageId ?? params.args?.where?.messageId ?? params.args?.data?.messageId;
  if (typeof messageId !== 'string') return null;
  if (model.startsWith('Private')) return (await prisma.privateMessage.findUnique({ where: { id: messageId }, select: { conversationId: true } }))?.conversationId ?? null;
  return (await prisma.message.findUnique({ where: { id: messageId }, select: { conversationId: true } }))?.conversationId ?? null;
}

async function signal(params: any, result: any): Promise<void> {
  const model = params.model as string;
  const isPrivate = PRIVATE_MODELS.has(model);
  let ids = conversationIdsOf(params, result);
  if (ids.length === 0) {
    const viaMessage = await conversationIdViaMessage(model, params, result);
    if (viaMessage) ids = [viaMessage];
  }
  // Written inside a transaction: the change is not visible yet, so the signal waits a moment for it to be saved.
  const delay = params.runInTransaction ? 500 : 60;
  for (const conversationId of ids) {
    if (isPrivate) {
      const people = await peopleFor(conversationId);
      if (people.length) later(`p:${conversationId}`, delay, () => pokePersons(people, conversationId));
    } else {
      const community = await communityFor(conversationId);
      // "Read" marks come from every reader of a message. The first one is signalled at once (the ticks change); those that follow are
      // gathered for a few seconds, or a full chat would ask again for each of them.
      if (community && model === 'CommunityConversationRead') {
        const reader = result?.personId ?? params.args?.where?.personId ?? params.args?.create?.personId;
        if (typeof reader === 'string') readers.set(community, (readers.get(community) ?? new Set<string>()).add(reader));
        const wait = Math.max(delay, (lastReadPoke.get(community) ?? 0) + READ_MARKS_MS - Date.now());
        later(`gr:${community}`, wait, () => {
          lastReadPoke.set(community, Date.now());
          const people = readers.get(community) ?? new Set<string>();
          readers.delete(community);
          void pokeAboutReading(community, conversationId, people).catch(() => pokeCommunity(community));
        });
      }
      else if (community) later(`g:${community}`, delay, () => pokeCommunity(community));
    }
  }
}

prisma.$use(async (params, next) => {
  const result = await next(params);
  if (conns.size > 0 && params.model && ACTIONS.has(params.action) && (GROUP_MODELS.has(params.model) || PRIVATE_MODELS.has(params.model))) {
    void signal(params, result).catch(() => {});
  }
  return result;
});

// ---- The line itself ----

function cookieValue(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

async function personFromCookie(header: string | undefined): Promise<string | null> {
  const token = cookieValue(header, MEMBER_SESSION_COOKIE_NAME);
  if (!token) return null;
  const session = await prisma.memberSession.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!session || session.expiresAt < new Date()) return null;
  const account = await prisma.memberAccount.findUnique({ where: { id: session.memberAccountId }, select: { personId: true } });
  return account?.personId ?? null;
}

/** The page that opens the line must be this site (a page on another site must not be able to open it with a member's cookie). */
function originAllowed(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // a native app or a tool: no page origin; the member cookie is still required
  try {
    const host = new URL(origin).host;
    if (host === req.headers.host) return true;
    return host === new URL(CLIENT_URL).host;
  } catch {
    return false;
  }
}

function refuse(socket: Duplex, status: number, text: string): void {
  socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

export function attachLiveLine(server: Server): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 2048 });

  server.on('upgrade', (req, socket, head) => {
    const path = (req.url ?? '').split('?')[0];
    if (path !== '/api/live') return refuse(socket, 404, 'Not Found');
    if (!liveLineEnabled()) return refuse(socket, 404, 'Not Found');
    if (!originAllowed(req)) return refuse(socket, 403, 'Forbidden');
    if (conns.size >= MAX_CONNECTIONS) return refuse(socket, 503, 'Service Unavailable');
    void (async () => {
      const personId = (await personFromCookie(req.headers.cookie).catch(() => null)) ?? (await personFromBearerHeader(req).catch(() => null));
      if (!personId) return refuse(socket, 401, 'Unauthorized');
      if ((byPerson.get(personId)?.size ?? 0) >= MAX_PER_PERSON) return refuse(socket, 429, 'Too Many Requests');
      wss.handleUpgrade(req, socket, head, (ws) => {
        const conn: Conn = { ws, personId, communityIds: new Set(), everything: false, alive: true, refreshedAt: 0, openedAt: Date.now() };
        conns.add(conn);
        const mine = byPerson.get(personId) ?? new Set<Conn>();
        mine.add(conn);
        byPerson.set(personId, mine);
        const drop = () => {
          conns.delete(conn);
          mine.delete(conn);
          if (mine.size === 0) byPerson.delete(personId);
        };
        ws.on('close', drop);
        ws.on('error', drop);
        ws.on('pong', () => {
          conn.alive = true;
        });
        ws.on('message', (raw) => {
          try {
            const m = JSON.parse(String(raw));
            if (m?.t === 'ping') send(conn, { t: 'pong' });
            if (m?.t === 'refresh') void loadMemberships(conn).catch(() => {});
          } catch {
            // ignore what we do not understand
          }
        });
        void loadMemberships(conn)
          .catch(() => {})
          .finally(() => send(conn, { t: 'hello', v: 1 }));
      });
    })();
  });

  // Keeps lines alive through the host's idle timeout and removes dead ones; refreshes who is in which group now and then.
  const timer = setInterval(() => {
    const now = Date.now();
    for (const c of conns) {
      if (!c.alive) {
        c.ws.terminate();
        continue;
      }
      c.alive = false;
      try {
        c.ws.ping();
      } catch {
        c.ws.terminate();
      }
      if (now - c.refreshedAt > MEMBERSHIP_REFRESH_MS) void loadMemberships(c).catch(() => {});
    }
  }, PING_MS);
  timer.unref();
  wss.on('close', () => clearInterval(timer));
  return wss;
}
