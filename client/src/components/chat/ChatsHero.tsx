import { useTranslation } from 'react-i18next';
import { NotificationBell } from '../NotificationBell';
import { Avatar } from '../Avatar';
import type { Face } from './ChatCards';
import type { UnreadSign } from '../../lib/unreadSign';
import { MessageSign } from './FounderMessageSign';

// The welcome banner at the top of the Chats page: the founder's worship photograph under a deep blue shade, the logo, a
// greeting by name, and one line saying the member belongs to a family. Compact on purpose, so the assemblies stay in view.
export function ChatsHero({
  firstName,
  familyCount,
  isNew,
  faces = [],
  onlineCount = null,
  message = null,
  onSeveralMessages,
}: {
  firstName: string;
  familyCount: number | null;
  isNew: boolean;
  faces?: Face[];
  onlineCount?: number | null;
  /** Unread private messages: a moving envelope in the faces row (no extra height). */
  message?: UnreadSign | null;
  /** Several private chats wait: go down to them. */
  onSeveralMessages?: () => void;
}) {
  const { t } = useTranslation();
  const hour = new Date().getHours();
  const greeting = isNew
    ? t('chatsPage.welcome', { name: firstName })
    : t(hour < 12 ? 'chatsPage.greet_morning' : hour < 18 ? 'chatsPage.greet_afternoon' : 'chatsPage.greet_evening', { name: firstName });
  const line = familyCount ? t(isNew ? 'chatsPage.family_line_new' : 'chatsPage.family_line', { n: familyCount.toLocaleString() }) : t('chatsPage.family_line_plain');
  return (
    <header
      className="relative -mx-4 mb-3 overflow-hidden rounded-b-[30px] bg-brand-900 bg-cover text-white"
      style={{ backgroundImage: "url('/site/revival-worship.jpg')", backgroundPosition: '30% 40%' }}
      data-testid="chats-hero"
    >
      <div className="absolute inset-0 bg-gradient-to-b from-brand-950/60 via-brand-950/80 to-brand-950/95" aria-hidden="true" />
      <div className="relative px-5 pb-3.5 pt-3">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-2 text-[11.5px] font-bold uppercase tracking-[0.22em] text-gold-400">
            <img src="/icons/icon-192.png" alt="" className="h-[28px] w-[28px] rounded-lg ring-[1.5px] ring-gold-400/70" />
            The God Nation
          </span>
          <NotificationBell />
        </div>
        <div className="mb-1.5 mt-3 h-0.5 w-11 rounded bg-gold-400" aria-hidden="true" />
        <h1 className="font-serif text-[25px] font-bold leading-[1.1]" data-testid="chats-greeting">
          {greeting}
        </h1>
        <p className="mt-1 text-[13px] leading-snug text-brand-100">{line}</p>
        {(faces.length > 0 || onlineCount !== null || message) && (
          <div className="mt-2 flex items-center" data-testid="hero-people">
            <span className="flex items-center">
              {faces.slice(0, message ? 4 : 5).map((f, i) => (
                <span key={f.personId} className={`rounded-full ring-[2.5px] ring-brand-800 ${i > 0 ? '-ml-2.5' : ''}`}>
                  <Avatar name={f.name} photoUrl={f.photoUrl} size={28} />
                </span>
              ))}
            </span>
            {onlineCount !== null && onlineCount > 0 && (
              <span className={`flex items-center gap-1.5 text-[12.5px] font-bold ${faces.length ? 'ml-3' : ''}`} data-testid="online-now">
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 ring-[3px] ring-emerald-400/30" aria-hidden="true" />
                {t('chatsPage.online_now', { count: onlineCount })}
              </span>
            )}
            {message && <MessageSign sign={message} onSeveral={() => onSeveralMessages?.()} />}
          </div>
        )}
      </div>
    </header>
  );
}
