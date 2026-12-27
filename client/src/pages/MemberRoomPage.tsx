import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { useMemberAuth } from '../lib/MemberAuthContext';
import { GatheringRoom } from '../components/chat/GatheringRoom';
import type { GatheringInfo } from '../components/chat/GatheringCard';

// The Meditation and Prayer Room by its own address (/member/room/:eventId): the phone app's chat opens it from the gathering's card.
// It is the same room as behind the card in the website's chat; closing it goes back to where the person came from.
export function MemberRoomPage() {
  const { t } = useTranslation();
  const { eventId = '' } = useParams();
  const navigate = useNavigate();
  const { member } = useMemberAuth();
  const [info, setInfo] = useState<GatheringInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    try {
      setInfo(await api.get<GatheringInfo>(`/api/gatherings/${eventId}`));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [eventId]);
  useEffect(() => {
    void load();
  }, [load]);
  const close = () => (window.history.length > 1 ? navigate(-1) : navigate('/member/chats', { replace: true }));
  // What is already on the screen stays when one of the room's quick looks fails.
  if (info) return <GatheringRoom info={info} onInfo={setInfo} onRefresh={load} onClose={close} canRemoveAll={Boolean(member?.isCentralAdmin)} />;
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-white px-6 text-center" data-testid="room-waiting">
      <p className="text-slate-600">{failed ? t('room.not_open') : t('common.loading')}</p>
      {failed && (
        <div className="flex gap-2">
          <button type="button" className="btn-primary" onClick={() => void load()}>{t('room.try_again')}</button>
          <button type="button" className="btn-secondary" onClick={close}>{t('room.go_back')}</button>
        </div>
      )}
    </div>
  );
}
