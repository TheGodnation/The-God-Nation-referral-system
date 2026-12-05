import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { FriendButton, type PersonCardData } from './PersonCard';

// The pieces of the People page: photo cards (people near you, people you may know), request cards and the round faces
// of friends. Someone without a photo gets their initials on a colour that is always the same for them.

const GRADIENTS = [
  'from-brand-500 to-brand-900',
  'from-emerald-500 to-emerald-800',
  'from-amber-500 to-amber-700',
  'from-rose-500 to-rose-800',
  'from-violet-500 to-violet-800',
  'from-sky-500 to-sky-800',
];

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?';
}

export function gradientOf(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return GRADIENTS[h % GRADIENTS.length];
}

/** A picture of the person: their photo, or their initials on their colour. */
export function PersonPicture({ name, photoUrl, className, textClass = 'text-4xl' }: { name: string; photoUrl: string | null; className: string; textClass?: string }) {
  const [failed, setFailed] = useState(false);
  if (photoUrl && !failed) return <img src={photoUrl} alt="" className={`object-cover ${className}`} onError={() => setFailed(true)} />;
  return (
    <span aria-hidden="true" className={`flex items-center justify-center bg-gradient-to-br font-extrabold text-white ${gradientOf(name)} ${textClass} ${className}`}>
      {initialsOf(name)}
    </span>
  );
}

function metaLine(p: PersonCardData, t: (k: string, o?: Record<string, unknown>) => string) {
  return p.mutualFriends ? t('people.mutual_friends', { count: p.mutualFriends }) : null;
}

/** A photo card: big picture, name, place, mutual friends and the friend button. */
export function PersonTile({ person, className = '' }: { person: PersonCardData; className?: string }) {
  const { t } = useTranslation();
  const [current, setCurrent] = useState(person);
  const mutual = metaLine(current, t);
  return (
    <li className={`flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_2px_10px_rgba(15,34,96,0.06)] ${className}`} data-testid="person-tile">
      <Link to={`/member/people/${current.personId}`} className="block no-underline">
        <PersonPicture name={current.name} photoUrl={current.photoUrl} className="block h-36 w-full" />
        <span className="block px-3 pt-2.5">
          <span className="block truncate text-[15px] font-extrabold text-slate-900">{current.name}</span>
          {current.area && <span className="mt-0.5 block truncate text-[12.5px] text-slate-500">📍 {current.area}</span>}
          {mutual && <span className="mt-1 block truncate text-[12px] text-slate-500">{mutual}</span>}
        </span>
      </Link>
      <span className="mt-auto block px-3 pb-3 pt-2.5">
        <FriendButton block person={current} onChange={(friendStatus, requestId) => setCurrent({ ...current, friendStatus, requestId })} />
      </span>
    </li>
  );
}

/** A friend request: a large photo, name, place, mutual friends, then Accept / Decline side by side. */
export function RequestCard({ person }: { person: PersonCardData }) {
  const { t } = useTranslation();
  const [current, setCurrent] = useState(person);
  const meta = [current.area, metaLine(current, t)].filter(Boolean).join(' · ');
  return (
    <li className="flex gap-3 px-4 py-2" data-testid="request-card">
      <Link to={`/member/people/${current.personId}`} className="shrink-0">
        <PersonPicture name={current.name} photoUrl={current.photoUrl} className="h-16 w-16 rounded-full" textClass="text-xl" />
      </Link>
      <span className="min-w-0 flex-1">
        <Link to={`/member/people/${current.personId}`} className="block truncate text-[15.5px] font-bold text-slate-900 no-underline">
          {current.name}
        </Link>
        {meta && <span className="block truncate text-[12.5px] text-slate-500">{meta}</span>}
        <span className="mt-2 block">
          <FriendButton block person={current} onChange={(friendStatus, requestId) => setCurrent({ ...current, friendStatus, requestId })} />
        </span>
      </span>
    </li>
  );
}

/** A round face with the first name under it (my friends). */
export function FriendFace({ person }: { person: PersonCardData }) {
  const first = person.name.trim().split(/\s+/)[0] || person.name;
  return (
    <li className="w-[68px] shrink-0">
      <Link to={`/member/people/${person.personId}`} className="block text-center no-underline" title={person.name}>
        <PersonPicture name={person.name} photoUrl={person.photoUrl} className="mx-auto block h-[62px] w-[62px] rounded-full ring-2 ring-white" textClass="text-lg" />
        <span className="mt-1 block truncate text-[12px] font-semibold text-slate-700">{first}</span>
      </Link>
    </li>
  );
}
