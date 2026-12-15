import { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { useMemberAuth } from '../../lib/MemberAuthContext';
import { useChatsUnread } from '../../lib/useChatsUnread';
import { Avatar3D, ChildFace, ClayIcon } from '../avatar3d';

// The member app's bottom bar, like WhatsApp: Chats · Home · Learn ·
// People · Me. Fixed to the bottom of the screen; the spacer keeps page
// content from hiding behind it.
// The bottom bar's icons are 3D pictures ("clay 3D", approved by the central admin on 12 December 2026); Me is the member's own
// photo, or their brother / sister avatar, or a little child's face.
const TABS = [
  { to: '/member/chats', key: 'chats' },
  { to: '/member/updates', key: 'home' },
  { to: '/member/learn', key: 'learn' },
  { to: '/member/people', key: 'people' },
  { to: '/member/me', key: 'me' },
] as const;

function MeIcon({ size }: { size: number }) {
  const { member } = useMemberAuth();
  const [failed, setFailed] = useState(false);
  if (member?.photoUrl && !failed) {
    return <img src={member.photoUrl} alt="" onError={() => setFailed(true)} className="rounded-full object-cover shadow ring-2 ring-white" style={{ width: size - 2, height: size - 2 }} data-testid="nav-me-photo" />;
  }
  if (member?.sex && member.personId) return <Avatar3D sex={member.sex} seed={member.personId} size={size - 2} />;
  return <ChildFace size={size} />;
}

// For online representatives only: how many payment orders are waiting, shown
// as a badge on the Chats tab. Everyone else gets nothing (and no badge).
function useWaitingPayments() {
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .get<{ isAgent?: boolean; waiting?: number }>('/api/member/pay/me')
        .then((r) => alive && setWaiting(r?.isAgent ? (r.waiting ?? 0) : 0))
        .catch(() => alive && setWaiting(0));
    void load();
    const timer = window.setInterval(() => document.visibilityState !== 'hidden' && void load(), 60000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);
  return waiting;
}

export function MemberNav() {
  const { t } = useTranslation();
  const waitingPayments = useWaitingPayments();
  const { pathname } = useLocation();
  const unread = useChatsUnread(pathname);
  return (
    <>
      <div aria-hidden="true" className="h-20" />
      <nav
        aria-label={t('memberNav.label') ?? ''}
        className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <ul className="mx-auto flex max-w-2xl">
          {TABS.map((tab) => (
            <li key={tab.key} className="min-w-0 flex-1">
              <NavLink
                to={tab.to}
                className={({ isActive }) =>
                  `flex w-full flex-col items-center gap-0.5 pb-1.5 pt-1.5 text-center text-[11px] leading-tight ${isActive ? 'font-extrabold text-brand-900' : 'font-medium text-slate-500'}`
                }
              >
                {({ isActive }) => (
                  <>
                    <span className={`relative flex h-9 w-14 items-end justify-center transition-transform ${isActive ? '-translate-y-0.5' : ''}`}>
                      {tab.key === 'chats' && unread > 0 && (
                        <span
                          className="absolute -top-1 right-1 z-10 min-w-[1.1rem] rounded-full border-2 border-white bg-red-600 px-1 text-center text-[10px] font-bold leading-4 text-white"
                          aria-label={t('groupChat.unread', { count: unread }) ?? ''}
                          data-testid="chats-unread"
                        >
                          {unread > 99 ? '99+' : unread}
                        </span>
                      )}
                      {tab.key === 'chats' && waitingPayments > 0 && (
                        <span
                          className="absolute -top-1 left-1 z-10 min-w-[1.1rem] rounded-full border-2 border-white bg-red-600 px-1 text-center text-[10px] font-bold leading-4 text-white"
                          aria-label={t('payAgents.desk_card_waiting', { count: waitingPayments }) ?? ''}
                          data-testid="chats-badge"
                        >
                          {waitingPayments}
                        </span>
                      )}
                      {tab.key === 'me' ? <MeIcon size={isActive ? 34 : 30} /> : <ClayIcon name={tab.key} size={isActive ? 34 : 30} />}
                    </span>
                    <span className="block max-w-[64px] break-words">{t(`memberNav.${tab.key}`)}</span>
                  </>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </>
  );
}
