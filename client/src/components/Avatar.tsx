import { useState } from 'react';
import { Link, useInRouterContext, useLocation } from 'react-router-dom';
import { Avatar3D, initialsOf } from './avatar3d';
import { usePersonSex } from '../lib/personSex';

// A person's round profile picture; without one (or when it fails to load), their 3D avatar as a brother or sister with their
// initials on a gold badge, or just their initials when we do not know. Used everywhere a person's name appears.
// With `personId`, tapping the picture opens that person's profile (only where the picture is not already inside a link
// or a button).
export function Avatar({ name, photoUrl, size = 40, personId, noLink = false }: { name: string; photoUrl?: string | null; size?: number; personId?: string | null; noLink?: boolean }) {
  const inRouter = useInRouterContext();
  // Profiles are member pages: on the admin dashboard (or outside the app's router) the picture stays a picture.
  if (personId && inRouter && !noLink) return <LinkedAvatar name={name} photoUrl={photoUrl} size={size} personId={personId} />;
  return <AvatarPicture name={name} photoUrl={photoUrl} size={size} personId={personId} />;
}

function LinkedAvatar({ name, photoUrl, size, personId }: { name: string; photoUrl?: string | null; size: number; personId: string }) {
  const { pathname } = useLocation();
  if (!pathname.startsWith('/member')) return <AvatarPicture name={name} photoUrl={photoUrl} size={size} personId={personId} />;
  return (
    <Link to={`/member/people/${personId}`} className="shrink-0 rounded-full" aria-label={name} data-testid="avatar-link">
      <AvatarPicture name={name} photoUrl={photoUrl} size={size} personId={personId} />
    </Link>
  );
}

function AvatarPicture({ name, photoUrl, size = 40, personId }: { name: string; photoUrl?: string | null; size?: number; personId?: string | null }) {
  const [failed, setFailed] = useState(false);
  const initials = initialsOf(name);
  const showPhoto = Boolean(photoUrl) && !failed;
  // Only asked for people without a photo, and only in the member app (the website's admin pages keep the initials).
  const sex = usePersonSex(personId, !showPhoto && typeof window !== 'undefined' && window.location.pathname.startsWith('/member'));

  const style = { width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.38)) };

  if (showPhoto) {
    return (
      <img
        src={photoUrl ?? undefined}
        alt={name}
        style={style}
        className="shrink-0 rounded-full object-cover"
        loading="lazy"
        onError={() => setFailed(true)}
      />
    );
  }
  if (sex && personId) return <Avatar3D sex={sex} seed={personId} size={size} initials={initials} label={name} />;
  return (
    <span
      role="img"
      aria-label={name}
      style={style}
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-brand-100 font-semibold text-brand-800"
    >
      {initials}
    </span>
  );
}
