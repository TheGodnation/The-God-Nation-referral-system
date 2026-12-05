import { useState } from 'react';
import { Link, useInRouterContext, useLocation } from 'react-router-dom';

// A person's round profile picture, or their initials when they have no
// picture (or it fails to load). Used everywhere a person's name appears.
// With `personId`, tapping the picture opens that person's profile (only where the picture is not already inside a link
// or a button).
export function Avatar({ name, photoUrl, size = 40, personId }: { name: string; photoUrl?: string | null; size?: number; personId?: string | null }) {
  const inRouter = useInRouterContext();
  // Profiles are member pages: on the admin dashboard (or outside the app's router) the picture stays a picture.
  if (personId && inRouter) return <LinkedAvatar name={name} photoUrl={photoUrl} size={size} personId={personId} />;
  return <AvatarPicture name={name} photoUrl={photoUrl} size={size} />;
}

function LinkedAvatar({ name, photoUrl, size, personId }: { name: string; photoUrl?: string | null; size: number; personId: string }) {
  const { pathname } = useLocation();
  if (!pathname.startsWith('/member')) return <AvatarPicture name={name} photoUrl={photoUrl} size={size} />;
  return (
    <Link to={`/member/people/${personId}`} className="shrink-0 rounded-full" aria-label={name} data-testid="avatar-link">
      <AvatarPicture name={name} photoUrl={photoUrl} size={size} />
    </Link>
  );
}

function AvatarPicture({ name, photoUrl, size = 40 }: { name: string; photoUrl?: string | null; size?: number }) {
  const [failed, setFailed] = useState(false);
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]!.toUpperCase())
      .join('') || '?';

  const style = { width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.38)) };

  if (photoUrl && !failed) {
    return (
      <img
        src={photoUrl}
        alt={name}
        style={style}
        className="shrink-0 rounded-full object-cover"
        loading="lazy"
        onError={() => setFailed(true)}
      />
    );
  }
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
