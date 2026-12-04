import { useTranslation } from 'react-i18next';
import { NotificationBell } from '../NotificationBell';

// The welcome banner at the top of the Chats page: the founder's worship photograph under a deep blue shade, the logo, a
// greeting by name, and one line saying the member belongs to a family. Compact on purpose, so the assemblies stay in view.
export function ChatsHero({ firstName, familyCount, isNew }: { firstName: string; familyCount: number | null; isNew: boolean }) {
  const { t } = useTranslation();
  const hour = new Date().getHours();
  const greeting = isNew
    ? t('chatsPage.welcome', { name: firstName })
    : t(hour < 12 ? 'chatsPage.greet_morning' : hour < 18 ? 'chatsPage.greet_afternoon' : 'chatsPage.greet_evening', { name: firstName });
  const line = familyCount ? t(isNew ? 'chatsPage.family_line_new' : 'chatsPage.family_line', { n: familyCount.toLocaleString() }) : t('chatsPage.family_line_plain');
  return (
    <header
      className="relative -mx-4 mb-4 overflow-hidden rounded-b-[30px] bg-brand-900 bg-cover text-white"
      style={{ backgroundImage: "url('/site/revival-worship.jpg')", backgroundPosition: '30% 40%' }}
      data-testid="chats-hero"
    >
      <div className="absolute inset-0 bg-gradient-to-b from-brand-950/60 via-brand-950/80 to-brand-950/95" aria-hidden="true" />
      <div className="relative px-5 pb-5 pt-4">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-2 text-[11.5px] font-bold uppercase tracking-[0.22em] text-gold-400">
            <img src="/icons/icon-192.png" alt="" className="h-[30px] w-[30px] rounded-lg ring-[1.5px] ring-gold-400/70" />
            The God Nation
          </span>
          <NotificationBell />
        </div>
        <div className="mb-3 mt-6 h-0.5 w-11 rounded bg-gold-400" aria-hidden="true" />
        <h1 className="font-serif text-[30px] font-bold leading-[1.1]" data-testid="chats-greeting">
          {greeting}
        </h1>
        <p className="mt-2 text-[14.5px] leading-snug text-brand-100">{line}</p>
      </div>
    </header>
  );
}
