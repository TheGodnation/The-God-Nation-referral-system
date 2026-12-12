import { ClayIcon } from '../avatar3d';
import { LineIcon } from './icons';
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
        <span className="ml-3 text-[14px] font-bold leading-tight text-brand-900">{t('chatsPage.members_count', { n: count.toLocaleString() })}</span>
      ) : null}
    </div>
  );
}

/** The latest message on ONE line: who said it, then what (cut with … when it is long). Your own message is green and starts with "You". */
export function MessageLine({ name, own, children, showName = true, dashed = false }: { name: string; own: boolean; children: ReactNode; showName?: boolean; dashed?: boolean }) {
  const { t } = useTranslation();
  const who = own ? t('chatsPage.you') : showName ? name : '';
  return (
    <div
      className={`min-w-0 flex-1 px-3 py-2 text-[14.5px] leading-snug text-slate-800 ${dashed ? 'rounded-2xl border-2 border-dashed border-brand-200 text-slate-600' : own ? 'rounded-2xl rounded-br bg-emerald-100' : 'rounded-2xl rounded-bl bg-brand-50'}`}
      data-testid="chat-bubble"
    >
      <span className="block truncate" data-testid="bubble-text">
        {who && <b className={own ? 'text-emerald-700' : 'text-brand-600'}>{who}: </b>}
        {children}
      </span>
    </div>
  );
}

/** The "Open chat" button. */
export function OpenPill({ label, tone = 'blue', small = false }: { label: string; tone?: 'blue' | 'green'; small?: boolean }) {
  return (
    <span
      className={`shrink-0 rounded-full font-extrabold text-white shadow-md ${small ? 'px-3 py-1 text-[12.5px]' : 'px-3.5 py-1.5 text-[13.5px]'} ${tone === 'green' ? 'bg-gradient-to-b from-emerald-500 to-emerald-600' : 'bg-gradient-to-b from-brand-500 to-brand-600'}`}
    >
      {/* A chat bubble before the words (asked by the central admin on 12 December 2026). */}
      <span className="inline-flex items-center gap-1">
        <LineIcon name="chat" className={small ? 'h-3.5 w-3.5' : 'h-4 w-4'} strokeWidth={2.2} />
        {label}
      </span>
    </span>
  );
}

/** The latest message and the "Open chat" button on the same line. */
export function MessageRow({ line, label, className = 'mt-3', small = false, iconOnly = false }: { line: ReactNode; label: string; className?: string; small?: boolean; /** Only the 3D chat bubble, no words (private chats). */ iconOnly?: boolean }) {
  return (
    <div className={`${className} flex items-center gap-2`}>
      {line}
      {iconOnly ? (
        <span role="img" aria-label={label} className="shrink-0" data-testid="open-icon">
          <ClayIcon name="chats" size={34} />
        </span>
      ) : (
        <OpenPill label={label} small={small} />
      )}
    </div>
  );
}

/** "3 new" in green (read aloud as "3 new messages"). */
export function UnreadPill({ count }: { count: number }) {
  const { t } = useTranslation();
  return (
    <span className="shrink-0 rounded-full bg-emerald-600 px-2.5 py-0.5 text-[12px] font-extrabold text-white" data-testid="card-unread" aria-label={t('groupChat.unread', { count }) ?? ''}>
      {t('chatsPage.new_short', { count })}
    </span>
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
