import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Avatar } from '../Avatar';
import { PhotoLightbox } from '../PhotoLightbox';

// The top of a profile wall, Facebook-style: a wide cover picture, a big
// round profile picture overlapping it, the name and a short line about
// the person. On your own wall, small camera buttons let you change the
// cover and the profile picture.
export function WallHeader({
  name,
  personId,
  photoUrl,
  coverUrl,
  bio,
  subtitle,
  roleLine,
  meta,
  chips,
  stats,
  editable = false,
  busy = null,
  onPickCover,
  onPickPhoto,
  children,
}: {
  name: string;
  /** Whose wall: without a photo, their brother / sister avatar shows. */
  personId?: string | null;
  photoUrl?: string | null;
  coverUrl?: string | null;
  bio?: string | null;
  subtitle?: ReactNode;
  /** The small gold line under the name, e.g. "MEMBER · GENERATION 3". */
  roleLine?: ReactNode;
  /** A quiet grey line, e.g. "With us since November 2026". */
  meta?: ReactNode;
  /** Tap-to-open pills (the assembly). */
  chips?: ReactNode;
  /** A row of numbers under the description. */
  stats?: ReactNode;
  editable?: boolean;
  busy?: 'cover' | 'photo' | null;
  onPickCover?: (file: File) => void;
  onPickPhoto?: (file: File) => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const coverInput = useRef<HTMLInputElement>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const [coverFailed, setCoverFailed] = useState(false);
  const [zoom, setZoom] = useState<'cover' | 'photo' | null>(null);

  const showCover = coverUrl && !coverFailed;

  return (
    <div className="overflow-hidden rounded-b-2xl bg-white shadow-sm sm:rounded-2xl">
      <div
        className="relative aspect-[1640/624] w-full bg-brand-900 bg-cover bg-center"
        style={showCover ? undefined : { backgroundImage: "linear-gradient(180deg, rgba(15,34,96,0.45), rgba(15,34,96,0.9)), url('/site/revival-worship.jpg')" }}
        data-testid="wall-cover"
        data-default-cover={showCover ? undefined : 'true'}
      >
        {showCover && (
          <button type="button" onClick={() => setZoom('cover')} aria-label={t('wall.cover_alt', { name }) ?? ''} className="block h-full w-full">
            <img
              src={coverUrl!}
              alt={t('wall.cover_alt', { name }) ?? ''}
              className="h-full w-full object-cover"
              onError={() => setCoverFailed(true)}
            />
          </button>
        )}
        {editable && (
          <>
            <button
              type="button"
              onClick={() => coverInput.current?.click()}
              disabled={busy !== null}
              className="absolute bottom-3 right-3 rounded-full border border-white/40 bg-black/60 px-3 py-1.5 text-sm font-medium text-white shadow backdrop-blur"
            >
              {busy === 'cover' ? t('wall.uploading') : `📷 ${t('wall.change_cover')}`}
            </button>
            <input
              ref={coverInput}
              type="file"
              accept="image/*"
              className="hidden"
              data-testid="cover-input"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) onPickCover?.(f);
              }}
            />
          </>
        )}
      </div>

      <div className="px-4 pb-4">
        <div className="-mt-14 flex items-end justify-between gap-3">
          <div className="relative">
            {photoUrl ? (
              <button
                type="button"
                onClick={() => setZoom('photo')}
                aria-label={t('wall.profile_photo_alt', { name }) ?? ''}
                className="block rounded-full bg-white p-1 shadow"
              >
                <Avatar name={name} photoUrl={photoUrl} size={112} />
              </button>
            ) : (
              <span className="block rounded-full bg-white p-1 shadow">
                <Avatar name={name} photoUrl={photoUrl} size={112} personId={personId} noLink />
              </span>
            )}
            {editable && (
              <>
                <button
                  type="button"
                  onClick={() => photoInput.current?.click()}
                  disabled={busy !== null}
                  aria-label={(photoUrl ? t('wall.change_photo') : t('wall.add_photo')) ?? ''}
                  className="absolute bottom-1 right-1 flex h-9 w-9 items-center justify-center rounded-full border-2 border-white bg-slate-200 text-base shadow"
                >
                  {busy === 'photo' ? '…' : '📷'}
                </button>
                <input
                  ref={photoInput}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  data-testid="photo-input"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) onPickPhoto?.(f);
                  }}
                />
              </>
            )}
          </div>
        </div>

        <h1 className="mt-3 font-display text-[30px] font-bold leading-[1.1] tracking-[-0.2px] text-brand-900">{name}</h1>
        {roleLine && (
          <p className="mt-1.5 text-[11.5px] font-extrabold uppercase tracking-[0.2em] text-amber-700" data-testid="wall-role">
            {roleLine}
          </p>
        )}
        {bio && (
          <p className="mt-3.5 whitespace-pre-wrap border-l-[3px] border-gold-400 pl-3.5 font-quote text-[17px] italic leading-[1.55] text-slate-700" data-testid="wall-bio">
            <span aria-hidden="true" className="mr-1 align-[-10px] font-display text-[34px] not-italic leading-none text-gold-400">
              “
            </span>
            {bio}
          </p>
        )}
        {meta && <p className="mt-3 text-[13px] text-slate-500" data-testid="wall-meta">{meta}</p>}
        {chips && <div className="mt-3 flex flex-wrap gap-1.5">{chips}</div>}
        {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
        {stats}
        {children && <div className="mt-3">{children}</div>}
      </div>

      {zoom === 'cover' && coverUrl && (
        <PhotoLightbox url={coverUrl} alt={t('wall.cover_alt', { name }) ?? ''} onClose={() => setZoom(null)} />
      )}
      {zoom === 'photo' && photoUrl && (
        <PhotoLightbox url={photoUrl} alt={t('wall.profile_photo_alt', { name }) ?? ''} onClose={() => setZoom(null)} />
      )}
    </div>
  );
}
