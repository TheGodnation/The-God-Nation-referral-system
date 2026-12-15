import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { ProfileImageError, uploadAdminImage } from '../../lib/profileImages';
import { Avatar } from '../Avatar';

// The National Coordinator changes a group's picture right on the group's page: tap the photo, choose one, see it, "Use this photo".
// Everyone else just sees the picture (this component is only used for him).
export function GroupPhotoChanger({ communityId, name, photoUrl, onChanged }: { communityId: string; name: string; photoUrl?: string | null; onChanged: (url: string | null) => void }) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const base = `/api/member/communities/${communityId}/photo`;

  useEffect(() => {
    if (!file) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  async function save() {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      await uploadAdminImage(base, file, 512);
      // The new picture's address comes with the group's details.
      const meta = await api.get<{ photoUrl?: string | null }>(`/api/communities/${communityId}/conversation`);
      onChanged(meta.photoUrl ?? null);
      setFile(null);
    } catch (err) {
      const reason = err instanceof ProfileImageError ? err.reason : 'failed';
      setError(reason === 'storage' ? t('wall.storage_off') : reason === 'type' ? t('wall.wrong_type') : reason === 'size' ? t('wall.too_big') : t('wall.upload_failed'));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm(t('groupPhoto.confirm_remove') ?? '')) return;
    setBusy(true);
    setError(null);
    try {
      await api.delete(base);
      onChanged(null);
    } catch {
      setError(t('wall.upload_failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-center" data-testid="group-photo-changer">
      <button type="button" onClick={() => input.current?.click()} disabled={busy} className="relative rounded-full bg-white/90 p-1 shadow-lg" aria-label={t('groupPhoto.change') ?? ''} data-testid="group-photo-tap">
        {preview ? <img src={preview} alt="" className="rounded-full object-cover" style={{ width: 92, height: 92 }} data-testid="group-photo-preview" /> : <Avatar name={name} photoUrl={photoUrl} size={92} />}
        <span aria-hidden="true" className="absolute -bottom-0.5 -right-0.5 flex h-8 w-8 items-center justify-center rounded-full border-2 border-white bg-amber-400 text-base shadow">
          📷
        </span>
      </button>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" data-testid="group-photo-input" onChange={(e) => { setFile(e.target.files?.[0] ?? null); e.target.value = ''; }} />
      {file ? (
        <div className="mt-2 flex gap-2">
          <button type="button" onClick={() => void save()} disabled={busy} className="rounded-full bg-white px-4 py-1.5 text-[13px] font-extrabold text-brand-700 shadow" data-testid="group-photo-use">
            {busy ? t('groupPhoto.saving') : t('groupPhoto.use')}
          </button>
          <button type="button" onClick={() => setFile(null)} disabled={busy} className="rounded-full bg-white/20 px-4 py-1.5 text-[13px] font-bold text-white">
            {t('groupPhoto.cancel')}
          </button>
        </div>
      ) : (
        <div className="mt-1.5 flex items-center gap-3 text-[12.5px] font-bold text-indigo-100">
          <button type="button" onClick={() => input.current?.click()} disabled={busy} className="underline" data-testid="group-photo-change-link">
            {t('groupPhoto.change')}
          </button>
          {photoUrl && (
            <button type="button" onClick={() => void remove()} disabled={busy} className="underline" data-testid="group-photo-remove">
              {t('groupPhoto.remove')}
            </button>
          )}
        </div>
      )}
      {error && <p role="alert" className="mt-1 rounded bg-red-100 px-2 py-1 text-[12.5px] font-semibold text-red-800">{error}</p>}
    </div>
  );
}
