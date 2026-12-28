import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useMemberAuth } from '../../lib/MemberAuthContext';

// "You have been added to a new group": a green card at the top of Chats for each group added lately, until it is opened.

interface NewGroup {
  communityId: string;
  communityName: string;
  joinedAt?: string;
}

const keyFor = (ownerId: string | undefined) => `gn-opened-groups:${ownerId ?? ''}`;
// The time of joining is part of the mark, so being added again later shows the card again.
const markOf = (g: NewGroup) => `${g.communityId}:${g.joinedAt ?? ''}`;

function readMarks(ownerId: string | undefined): string[] {
  try {
    const found = JSON.parse(localStorage.getItem(keyFor(ownerId)) ?? '[]');
    return Array.isArray(found) ? found : [];
  } catch {
    return [];
  }
}

export function NewGroupCards({ groups, people }: { groups: NewGroup[]; people: Record<string, number> }) {
  const { t } = useTranslation();
  const { member } = useMemberAuth();
  const ownerId = member?.personId;
  const [, setOpened] = useState(0);
  const opened = readMarks(ownerId);
  const waiting = groups.filter((g) => !opened.includes(markOf(g)));
  if (waiting.length === 0) return null;
  const open = (g: NewGroup) => {
    try {
      localStorage.setItem(keyFor(ownerId), JSON.stringify([...readMarks(ownerId), markOf(g)].slice(-50)));
    } catch {
      // the card is then gone once the server sees the chat was opened
    }
    setOpened((n) => n + 1);
  };
  return (
    <ul className="mb-4 space-y-3">
      {waiting.map((g) => (
        <li key={g.communityId}>
          <Link to={`/member/chats/group/${g.communityId}`} onClick={() => open(g)} className="block rounded-3xl border-[3px] border-emerald-500 bg-emerald-50 p-4 shadow-md" data-testid="new-group-card">
            <span className="block text-[12.5px] font-black uppercase tracking-wide text-emerald-700">🎉 {t('newGroup.kicker')}</span>
            <span className="mt-1 block font-serif text-xl font-bold text-slate-900">{g.communityName}</span>
            <span className="mt-1 block text-[14px] leading-snug text-slate-700">
              {people[g.communityId] ? `${t('newGroup.people', { count: people[g.communityId] })} ` : ''}
              {t('newGroup.hello')}
            </span>
            <span className="mt-3 block rounded-2xl bg-gradient-to-b from-emerald-500 to-emerald-600 py-3 text-center text-base font-extrabold text-white shadow-md">👋 {t('newGroup.button')}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
