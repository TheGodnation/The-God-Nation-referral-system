// A chat on the phone is named by one text: the assembly's id for an assembly chat, "p:" and the conversation's id for a private chat.
// This file turns that name into the server's addresses (the same routes the website uses) and the website page of the same chat.

export type ChatKind = 'group' | 'private';
export const KEY_PATTERN = /^(p:)?[A-Za-z0-9-]{1,64}$/;

export function kindOf(key: string): ChatKind {
  return key.startsWith('p:') ? 'private' : 'group';
}
export function idOf(key: string): string {
  return key.startsWith('p:') ? key.slice(2) : key;
}
/** The chat a page of the website is about ("/member/chats/group/<id>" or ".../private/<id>", nothing after it); null for any other page. */
export function chatOfPath(path: string): string | null {
  const m = /^\/member\/chats\/(group|private)\/([A-Za-z0-9-]{1,64})\/?$/.exec(path);
  return m ? (m[1] === 'private' ? privateKey(m[2]) : m[2]) : null;
}
export function privateKey(conversationId: string): string {
  return `p:${conversationId}`;
}

/** The server's address for this chat's messages (list and send), its read mark, and the website page of the same chat. */
export function paths(key: string): { messages: string; read: string; typing: string; search: string; web: string; about: string; authorize: string; download: (messageId: string, attachmentId: string) => string } {
  const id = encodeURIComponent(idOf(key));
  return kindOf(key) === 'private'
    ? {
        messages: `/api/private-messages/conversations/${id}/messages`,
        read: `/api/private-messages/conversations/${id}/read`,
        typing: `/api/private-messages/conversations/${id}/typing`,
        search: `/api/private-messages/conversations/${id}/search`,
        web: `/member/chats/private/${id}`,
        about: `/member/chats/private/${id}`,
        authorize: `/api/private-messages/conversations/${id}/attachments/authorize`,
        download: (m, a) => `/api/private-messages/conversations/${id}/messages/${encodeURIComponent(m)}/attachments/${encodeURIComponent(a)}/download-url`,
      }
    : {
        messages: `/api/communities/${id}/conversation/messages`,
        read: `/api/communities/${id}/conversation/read`,
        typing: `/api/communities/${id}/conversation/typing`,
        search: `/api/communities/${id}/conversation/search`,
        web: `/member/chats/group/${id}`,
        about: `/member/chats/group/${id}/info`,
        authorize: `/api/communities/${id}/attachments/authorize`,
        download: (m, a) => `/api/communities/${id}/conversation/messages/${encodeURIComponent(m)}/attachments/${encodeURIComponent(a)}/download-url`,
      };
}
