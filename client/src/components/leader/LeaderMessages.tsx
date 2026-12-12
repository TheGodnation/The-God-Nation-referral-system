import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Announcements } from '../Announcements';
import { HeadquartersPosts } from '../HeadquartersPosts';
import { PrivateMessages } from '../PrivateMessages';
import { LeaderUpdates } from '../updates/LeaderUpdates';
import { LeaderInstructions } from './LeaderInstructions';
import { StartPrivateMessage } from './StartPrivateMessage';

// "Messages" (the founder, 12 December 2026): one place for everything that comes from above (instructions, each with its "Done",
// announcements, headquarters posts and updates for leaders), and the private messages a tap away.
export function LeaderMessages({ onInstructionsChanged }: { onInstructionsChanged?: () => void }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<'leadership' | 'private'>('leadership');
  const chip = (key: 'leadership' | 'private', label: string) => (
    <button
      type="button"
      onClick={() => setTab(key)}
      aria-pressed={tab === key}
      className={`rounded-full border-2 px-3.5 py-1.5 text-[13px] font-extrabold ${tab === key ? 'border-brand-900 bg-brand-900 text-white' : 'border-slate-200 bg-white text-slate-600'}`}
      data-testid={`messages-tab-${key}`}
    >
      {label}
    </button>
  );
  return (
    <div className="space-y-3" data-testid="leader-messages">
      <div className="flex gap-2">
        {chip('leadership', t('leaderMessages.from_leadership'))}
        {chip('private', t('leaderMessages.private'))}
      </div>
      {tab === 'leadership' ? (
        <div className="space-y-4" data-testid="messages-leadership">
          <LeaderInstructions onChanged={onInstructionsChanged} />
          <Announcements />
          <HeadquartersPosts />
          <LeaderUpdates />
        </div>
      ) : (
        <div data-testid="messages-private">
          <StartPrivateMessage />
          <PrivateMessages />
        </div>
      )}
    </div>
  );
}
