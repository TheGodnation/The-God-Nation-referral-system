import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Avatar } from '../Avatar';

// The pieces the Chats page's cards share (group cards and private-message cards), so both look and read the same way:
// a speech bubble for the latest message, "N new messages" in words, and a clear "Open chat" button.

export interface Face {
  personId: string;
  name: string;
  photoUrl: string;
}

/** A few overlapping faces of people in the group (only people with a photo), with the member count beside them. */
export function FacesRow({ faces, count }: { faces: Face[]; count?: number }) {
  const { t } = useTranslation();
  if (!faces.length && !count) return null;
  const more = count && count > faces.length ? count - faces.length : 0;
  return (
    <div className="mt-3 flex items-center" data-testid="group-faces">
      <span className="flex items-center">
        {faces.map((f, i) => (
          <span key={f.personId} className={`rounded-full ring-[2.5px] ring-white shadow-sm ${i > 0 ? '-ml-2.5' : ''}`}>
            <Avatar name={f.name} photoUrl={f.photoUrl} size={34} />
          </span>
        ))}
        {more > 0 && (
          <span className="-ml-2.5 flex h-[34px] min-w-[34px] items-center justify-center rounded-full bg-slate-200 px-1 text-[11px] font-extrabold text-slate-700 ring-[2.5px] ring-white">
            +{more > 999 ? `${Math.round(more / 100) / 10}K` : more}
          </span>
        )}
      </span>
      {count ? (
        <span className="ml-3 text-[13px] font-semibold leading-tight text-slate-600">
          <b className="text-brand-900">{t('chatsPage.members_count', { n: count.toLocaleString() })}</b>
          <br />
          {t('chatsPage.faces_hint')}
        </span>
      ) : null}
    </div>
  );
}

/** The latest message as a speech bubble: who said it, and what. Your own message is a green bubble marked "You". */
export function MessageBubble({ label, name, own, children, showName = true }: { label: string; name: string; own: boolean; children: ReactNode; showName?: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <p className="mb-1 mt-3 px-1 text-[11px] font-bold uppercase tracking-wider text-slate-400">{label}</p>
      <div className={`flex items-end gap-2 ${own ? 'flex-row-reverse' : ''}`}>
        {!own && showName && <Avatar name={name} size={28} />}
        <div
          className={`min-w-0 flex-1 px-3 py-2 text-[14.5px] leading-snug text-slate-800 ${own ? 'rounded-2xl rounded-br bg-emerald-100' : 'rounded-2xl rounded-bl bg-brand-50'}`}
          data-testid="chat-bubble"
        >
          {(own || showName) && <b className={`block text-[12.5px] ${own ? 'text-emerald-700' : 'text-brand-600'}`}>{own ? t('chatsPage.you') : name}</b>}
          <span className="block truncate" data-testid="bubble-text">{children}</span>
        </div>
      </div>
    </>
  );
}

/** "3 new messages" (or "No new messages") on the left, the "Open chat" button on the right. */
export function CardAction({ unread, label, tone = 'blue' }: { unread: number; label: string; tone?: 'blue' | 'green' }) {
  const { t } = useTranslation();
  return (
    <div className="mt-3 flex items-center justify-between gap-2">
      {unread > 0 ? (
        <span className="rounded-full bg-emerald-600 px-3 py-1 text-[13px] font-extrabold text-white" data-testid="card-unread" aria-label={t('groupChat.unread', { count: unread }) ?? ''}>
          {t('chatsPage.new_messages', { count: unread })}
        </span>
      ) : (
        <span className="text-[13px] font-semibold text-slate-400">{t('chatsPage.no_new')}</span>
      )}
      <span
        className={`rounded-full px-[18px] py-2 text-[14.5px] font-extrabold text-white shadow-md ${tone === 'green' ? 'bg-gradient-to-b from-emerald-500 to-emerald-600' : 'bg-gradient-to-b from-brand-500 to-brand-600'}`}
      >
        {label}
      </span>
    </div>
  );
}

/** The card itself: raised, rounded, easy to see and to tap. Headquarters gets a gold edge. */
export const cardClass = (gold = false) =>
  `block rounded-3xl border border-slate-200/70 bg-white p-4 shadow-[0_10px_26px_rgba(15,34,96,0.10),0_2px_4px_rgba(15,34,96,0.05)] transition active:scale-[0.99] hover:shadow-lg ${gold ? 'border-l-[5px] border-l-gold-400' : ''}`;

export function TagPill({ children, tone }: { children: ReactNode; tone: 'group' | 'private' | 'member' | 'warn' | 'star' }) {
  const cls = {
    group: 'bg-brand-100 text-brand-600',
    private: 'bg-slate-100 text-slate-600',
    member: 'bg-emerald-100 text-emerald-800',
    warn: 'bg-amber-100 text-amber-800',
    star: 'bg-amber-100 text-amber-800',
  }[tone];
  return <span className={`mt-1 inline-block rounded-full px-2.5 py-0.5 text-[11px] font-extrabold tracking-wide ${cls}`}>{children}</span>;
}
