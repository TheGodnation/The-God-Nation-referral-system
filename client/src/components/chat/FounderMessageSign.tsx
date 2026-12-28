import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Avatar } from '../Avatar';
import type { FounderMessage } from '../../lib/founderMessage';
import type { UnreadSign } from '../../lib/unreadSign';

// A 3D gold envelope with the red number of messages.
function Envelope({ count }: { count: number }) {
  return (
    <span className="relative inline-flex" aria-hidden="true">
      <svg width="26" height="26" viewBox="0 0 48 48">
        <defs>
          <linearGradient id="fm-e1" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#fff7d6" />
            <stop offset="1" stopColor="#f5b82e" />
          </linearGradient>
          <linearGradient id="fm-e2" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ffe28a" />
            <stop offset="1" stopColor="#d98a0b" />
          </linearGradient>
        </defs>
        <rect x="4" y="10" width="40" height="29" rx="6" fill="url(#fm-e1)" stroke="#b7791f" strokeWidth="1.5" />
        <path d="M5 14 L24 28 L43 14" fill="none" stroke="#b7791f" strokeWidth="2.4" strokeLinejoin="round" />
        <path d="M5 14 L24 28 L43 14 L43 11 Q43 10 42 10 L6 10 Q5 10 5 11 Z" fill="url(#fm-e2)" opacity=".9" />
        <ellipse cx="14" cy="18" rx="8" ry="2.6" fill="#fff" opacity=".45" />
      </svg>
      <span className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full border-[1.5px] border-white bg-rose-600 text-[10px] font-black text-white">{count > 9 ? '9+' : count}</span>
    </span>
  );
}

/**
 * In the Chats banner, in the free space beside "N online now": a gold envelope that pulses and wiggles whenever any private message
 * waits, with a bouncing "Tap to read" bubble for the first seconds. One chat waiting: it opens it. Several: it goes down to the
 * private messages, where each is listed. It takes no height. Gone once read.
 */
export function MessageSign({ sign, onSeveral }: { sign: UnreadSign; onSeveral: () => void }) {
  const { t } = useTranslation();
  const [tip, setTip] = useState(true);
  useEffect(() => {
    const timer = window.setTimeout(() => setTip(false), 8000);
    return () => window.clearTimeout(timer);
  }, []);
  const label =
    sign.chats === 1 ? t('messageSign.from', { name: sign.name || t('privateChat.headquarters'), count: sign.count }) : t('messageSign.several', { count: sign.count });
  const pill = 'fm-pill inline-flex items-center gap-1.5 rounded-full bg-gradient-to-br from-amber-200 to-amber-400 py-1 pl-1 pr-2.5 text-[12px] font-black text-amber-900';
  const inside = (
    <>
      <Envelope count={sign.count} />
      {t('messageSign.new', { count: sign.count })}
      <span className="fm-nudge inline-block" aria-hidden="true">{sign.chats === 1 ? '›' : '↓'}</span>
    </>
  );
  return (
    <span className="relative ml-auto shrink-0" data-testid="message-sign">
      {tip && (
        <span className="fm-tip pointer-events-none absolute bottom-full right-0 mb-1 whitespace-nowrap rounded-xl bg-white px-2.5 py-1 text-[12px] font-black text-brand-900 shadow-lg" data-testid="message-sign-tip">
          👇 {t('founderMessage.tap_to_read')}
          <span className="absolute -bottom-1 right-8 h-2.5 w-2.5 rotate-45 rounded-sm bg-white" aria-hidden="true" />
        </span>
      )}
      {sign.chats === 1 ? (
        <Link to={`/member/chats/private/${sign.id}`} aria-label={label} className={pill} data-testid="message-sign-link">
          {inside}
        </Link>
      ) : (
        <button type="button" onClick={onSeveral} aria-label={label} className={pill} data-testid="message-sign-link">
          {inside}
        </button>
      )}
    </span>
  );
}

/** Inside the assembly chat: a thin gold line saying there is a private message from the National Coordinator. Gone once read. */
export function FounderMessageBar({ message }: { message: FounderMessage }) {
  const { t } = useTranslation();
  const who = message.name || t('privateChat.headquarters');
  return (
    <Link
      to={`/member/chats/private/${message.id}`}
      className="flex items-center gap-2.5 border-b-2 border-gold-400 bg-gradient-to-r from-amber-50 to-amber-100 px-3 py-1.5"
      data-testid="founder-bar"
    >
      <Avatar name={who} photoUrl={message.photoUrl} size={30} noLink />
      <span className="min-w-0 flex-1 text-[13px] leading-tight text-slate-800">
        <b className="block truncate">{t('founderMessage.bar_title', { name: who })}</b>
        <span className="block truncate text-slate-600">{t('founderMessage.bar_sub', { count: message.unreadCount })}</span>
      </span>
      <span className="shrink-0 rounded-full bg-brand-700 px-3 py-1 text-[13px] font-extrabold text-white">{t('founderMessage.read')} ›</span>
    </Link>
  );
}
