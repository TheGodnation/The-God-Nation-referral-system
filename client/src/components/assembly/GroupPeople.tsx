import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Avatar } from '../Avatar';
import { api } from '../../lib/api';
import { cachedFirst } from '../../lib/cachedGet';
import { useMemberAuth } from '../../lib/MemberAuthContext';

// Who is in an assembly: the leaders (the founder first) and the members, with who is online now. Shown inside the assembly chat
// (a line of faces under the group's name) and on the assembly's own page (asked by the central admin on 12 December 2026).

export interface GroupPerson {
  personId: string;
  name: string;
  photoUrl: string | null;
  isLeader: boolean;
  /** The central admin: "★ National Coordinator". */
  isFounder?: boolean;
  isYou: boolean;
  online: boolean;
}

/** The assembly's people, kept on the phone so the faces still show without internet. `reload` asks again (after changes). */
export function useGroupPeople(communityId: string): { people: GroupPerson[] | null; reload: () => void } {
  const { member } = useMemberAuth();
  const ownerId = member?.personId;
  const [people, setPeople] = useState<GroupPerson[] | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    const path = `/api/communities/${communityId}/conversation/members`;
    const show = (r: { members: GroupPerson[] }) => {
      if (alive) setPeople(Array.isArray(r?.members) ? r.members : []);
    };
    (ownerId ? cachedFirst<{ members: GroupPerson[] }>(path, `godnation:grouppeople:${ownerId}:${communityId}`, show, tick > 0) : api.get<{ members: GroupPerson[] }>(path).then(show))
      .catch(() => alive && setPeople((p) => p ?? []));
    return () => {
      alive = false;
    };
  }, [communityId, ownerId, tick]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { people, reload };
}

/** A face in a gold ring (leaders). */
export function GoldRing({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <span className={`inline-block shrink-0 rounded-full bg-gradient-to-br from-amber-200 to-amber-500 p-[2px] ${className}`}><span className="block rounded-full ring-2 ring-white">{children}</span></span>;
}

/** "★ National Coordinator" (the central admin, as beside their name in the chat) / "★ Leader" in gold. */
export function LeaderBadge({ founder = false, className = '' }: { founder?: boolean; className?: string }) {
  const { t } = useTranslation();
  return (
    <span className={`inline-block ${founder ? "leading-tight" : "whitespace-nowrap"} rounded-full bg-gradient-to-br from-amber-200 to-amber-400 px-2 py-px align-middle text-[10px] font-extrabold text-amber-900 ${className}`} data-testid="leader-badge">
      ★ {founder ? t('badges.national_coordinator') : t('groupInfo.leader')}
    </span>
  );
}

const LEADER_FACES = 3;
const MEMBER_FACES = 3;

/** Under the group's name in the chat: the leaders' faces in gold rings, some members' faces, "+N" and "Everyone ›". All of it opens the assembly's page. */
export function GroupPeopleStrip({ communityId, people }: { communityId: string; people: GroupPerson[] | null }) {
  const { t } = useTranslation();
  if (!people || people.length < 2) return null;
  const leaders = people.filter((p) => p.isLeader).slice(0, LEADER_FACES);
  const others = people.filter((p) => !p.isLeader && !p.isYou);
  // Faces with a photo or online first, so the line looks alive.
  const faces = [...others].sort((a, b) => Number(b.online) - Number(a.online) || Number(Boolean(b.photoUrl)) - Number(Boolean(a.photoUrl))).slice(0, MEMBER_FACES);
  const more = people.length - leaders.length - faces.length;
  return (
    <Link
      to={`/member/chats/group/${communityId}/info`}
      className="flex items-center gap-2 border-b border-slate-200 bg-white px-3 py-1.5 hover:bg-slate-50"
      data-testid="group-people-strip"
      aria-label={t('groupInfo.everyone_label', { count: people.length }) ?? ''}
    >
      {leaders.length > 0 && (
        <span className="flex items-center" data-testid="strip-leaders">
          {leaders.map((p, i) => (
            <span key={p.personId} className={i > 0 ? '-ml-2' : ''}>
              <GoldRing>
                <Avatar name={p.name} photoUrl={p.photoUrl} size={28} personId={p.personId} noLink />
              </GoldRing>
            </span>
          ))}
        </span>
      )}
      {leaders.length > 0 && faces.length > 0 && <span className="mx-0.5 h-6 w-px bg-slate-200" aria-hidden="true" />}
      <span className="flex items-center" data-testid="strip-members">
        {faces.map((p, i) => (
          <span key={p.personId} className={`relative rounded-full ring-2 ring-white ${i > 0 ? '-ml-2' : ''}`}>
            <Avatar name={p.name} photoUrl={p.photoUrl} size={28} personId={p.personId} noLink />
            {p.online && <span className="absolute -right-px -top-px h-2.5 w-2.5 rounded-full border-2 border-white bg-emerald-500" aria-hidden="true" />}
          </span>
        ))}
        {more > 0 && (
          <span className="-ml-2 flex h-7 min-w-[28px] items-center justify-center rounded-full bg-brand-700 px-1 text-[10.5px] font-extrabold text-white ring-2 ring-white">
            +{more > 999 ? `${Math.round(more / 100) / 10}K` : more}
          </span>
        )}
      </span>
      <span className="ml-auto shrink-0 rounded-full bg-brand-50 px-3 py-1 text-[12.5px] font-extrabold text-brand-700">{t('groupInfo.everyone')} ›</span>
    </Link>
  );
}
