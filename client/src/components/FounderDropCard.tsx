import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Avatar } from './Avatar';
import { mediaKind } from './chat/types';
import { api } from '../lib/api';
import { useMemberAuth } from '../lib/MemberAuthContext';
import { plainPreview } from '../lib/richText';

// When the National Coordinator writes to someone (by hand, not an automatic message), a card drops down from the top of whatever
// page they are on. Closing it keeps it closed for that message; the envelope on the Chats page stays until it is read.

interface Card {
  conversationId: string;
  messageId: string;
  body: string;
  attachmentMimeType: string | null;
  name: string | null;
  photoUrl: string | null;
}

const EVERY_MS = 60_000;
const NOT_SOONER_MS = 15_000;
/** Pages where a card would be in the way: signing in, and a meeting that is on. */
const QUIET = /^\/(admin|login|member\/(login|join|hello|password-help|complete-profile|live|room)|join|welcome)(\/|$)/;

const closedKey = (ownerId: string) => `gn-card-closed:${ownerId}`;
const readClosed = (ownerId: string): string | null => {
  try {
    return localStorage.getItem(closedKey(ownerId));
  } catch {
    return null;
  }
};

export function FounderDropCard() {
  const { t } = useTranslation();
  const { member } = useMemberAuth();
  const ownerId = member?.personId;
  const { pathname } = useLocation();
  const [card, setCard] = useState<Card | null>(null);
  const [closed, setClosed] = useState<string | null>(null);
  const askedAt = useRef(0);

  const ask = useCallback(
    (now = false) => {
      if (!ownerId || document.visibilityState === 'hidden') return;
      if (!now && Date.now() - askedAt.current < NOT_SOONER_MS) return;
      askedAt.current = Date.now();
      api
        .get<{ card?: Card | null }>('/api/private-messages/coordinator-card')
        .then((r) => setCard(r?.card && typeof r.card.conversationId === 'string' ? r.card : null))
        .catch(() => {});
    },
    [ownerId],
  );

  useEffect(() => {
    setCard(null);
    askedAt.current = 0;
    if (!ownerId) return;
    setClosed(readClosed(ownerId));
    const timer = window.setInterval(() => ask(), EVERY_MS);
    const onVisible = () => ask();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [ownerId, ask]);
  // Opening the app, and moving to another page (which may just have read it).
  useEffect(() => {
    ask();
  }, [pathname, ask]);

  const here = card ? pathname === `/member/chats/private/${card.conversationId}` : false;
  const shown = Boolean(ownerId && card && card.messageId !== closed && !here && !QUIET.test(pathname));

  const close = () => {
    if (!card || !ownerId) return;
    try {
      localStorage.setItem(closedKey(ownerId), card.messageId);
    } catch {
      // closed for this visit only
    }
    setClosed(card.messageId);
  };
  // Reading it by opening the chat also counts as seen.
  useEffect(() => {
    if (here) close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [here]);
  const shownId = shown ? card!.messageId : null;
  useEffect(() => {
    if (shownId) navigator.vibrate?.([120, 80, 120]);
  }, [shownId]);

  if (!shown || !card) return null;
  const who = card.name || t('privateChat.headquarters');
  const kind = mediaKind(card.attachmentMimeType);
  const media =
    kind === 'photo' ? `📷 ${t('groupChat.photo')}` : kind === 'video' ? `🎥 ${t('groupChat.video')}` : kind === 'voice' ? `🎤 ${t('groupChat.voice')}` : kind === 'document' ? `📄 ${t('groupChat.document_label')}` : '';
  return (
    <div className="fixed inset-0 z-[75] flex items-start justify-center bg-slate-900/45 px-3 pt-3" onClick={(e) => e.target === e.currentTarget && close()} role="dialog" aria-modal="true" aria-label={t('founderCard.kicker') ?? ''} data-testid="founder-card">
      <div className="fm-drop w-full max-w-md rounded-[22px] border-[3px] border-gold-400 bg-white p-3.5 shadow-2xl">
        <div className="flex items-center justify-between">
          <span className="text-[13px] font-black uppercase tracking-wide text-amber-700">✉️ {t('founderCard.kicker')}</span>
          <button type="button" onClick={close} aria-label={t('founderCard.close') ?? ''} className="-mr-1 h-9 w-9 rounded-full text-xl text-slate-500 hover:bg-slate-100" data-testid="founder-card-close">
            ✕
          </button>
        </div>
        <div className="mt-1 flex items-center gap-3">
          <span className="shrink-0 rounded-full ring-[3px] ring-gold-400">
            <Avatar name={who} photoUrl={card.photoUrl} size={52} noLink />
          </span>
          <span className="min-w-0">
            <b className="block truncate text-[17px] text-slate-900">{who}</b>
            {card.name && <span className="block text-[13.5px] text-slate-500">{t('founderCard.coordinator')}</span>}
          </span>
        </div>
        <p className="mt-3 line-clamp-5 whitespace-pre-line rounded-2xl bg-brand-50 px-3 py-2.5 text-[15.5px] leading-relaxed text-slate-900" data-testid="founder-card-words">
          {plainPreview(card.body) || media}
        </p>
        <Link to={`/member/chats/private/${card.conversationId}`} onClick={close} className="mt-3 block rounded-2xl bg-gold-400 py-3 text-center text-[17px] font-black text-brand-950" data-testid="founder-card-read">
          {t('founderCard.read_reply')}
        </Link>
      </div>
    </div>
  );
}
