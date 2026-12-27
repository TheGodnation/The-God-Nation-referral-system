import type { ServerMessage } from './chatStore';
import { describe } from './chatView';
import type { MessageActions } from './messageActions';
import { getLang, t } from './texts';

// Several messages chosen together: what can be done with all of them, as on the website.

/** The server forwards at most this many together. */
export const MAX_FORWARD = 20;

export interface SelectionActions { copy: string | null; forward: boolean; hide: boolean; everyone: boolean; pin: boolean }

/** `chosen`: oldest first, whatever order they were touched in. */
export function selectionActions(chosen: ServerMessage[], actionsOf: (m: ServerMessage) => MessageActions): SelectionActions {
  const each = chosen.map((m) => actionsOf(m));
  const all = (f: (a: MessageActions) => boolean) => each.length > 0 && each.every(f);
  const words = copyText(chosen);
  return { copy: words || null, forward: all((a) => a.forward) && chosen.length <= MAX_FORWARD, hide: all((a) => a.hide), everyone: all((a) => a.unsend || a.remove), pin: all((a) => a.pin !== null) };
}

/** "[10:45, 27/12/2026] Ada: words", one line for each message that has words. */
export function copyText(chosen: ServerMessage[]): string {
  const locale = getLang() === 'fr' ? 'fr-FR' : 'en-GB';
  return chosen
    .map((m) => {
      const x = m as Record<string, any>;
      const shown = describe(m);
      const body = shown.kind === 'text' || shown.kind === 'media' ? (typeof x.translation?.translatedBody === 'string' && x.translation.translatedBody) || shown.text : '';
      if (!body) return '';
      const d = new Date(m.createdAt);
      return `[${d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}, ${d.toLocaleDateString(locale)}] ${x.isOwn ? t('you') : String(x.senderName ?? '')}: ${body}`;
    })
    .filter(Boolean)
    .join('\n');
}
