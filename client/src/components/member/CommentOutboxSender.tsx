import { useEffect } from 'react';
import { useMemberAuth } from '../../lib/MemberAuthContext';
import { sendWaitingComments } from '../../lib/commentOutbox';

/** On every member page: sends the comments that waited for the network (when it returns, and every 20 seconds while some wait). */
export function CommentOutboxSender() {
  const { member } = useMemberAuth();
  const personId = member?.personId;
  useEffect(() => {
    if (!personId) return undefined;
    const go = () => {
      if (navigator.onLine !== false) void sendWaitingComments(personId);
    };
    go();
    window.addEventListener('online', go);
    const timer = window.setInterval(go, 20_000);
    return () => {
      window.removeEventListener('online', go);
      window.clearInterval(timer);
    };
  }, [personId]);
  return null;
}
