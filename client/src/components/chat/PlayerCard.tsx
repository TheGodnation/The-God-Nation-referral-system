import { useTranslation } from 'react-i18next';
import { formatDuration } from '../../lib/chatMedia';
import { Avatar } from '../Avatar';
import type { PlayerView } from './usePlayer';

// The player of the prayer card (a joined prayer, an instruction, a topic): a navy and gold card with a big round button, bars that
// move while it plays, a progress line to drag, the time played and left, ten seconds back and forward and the speed. When a
// recording is still coming onto the phone it says so (with how far it has come) and starts by itself. Tapping again pauses it.

const BAR_HEIGHTS = [38, 72, 50, 88, 58, 96, 46, 80, 36, 68, 54, 84];

export function PlayerCard({
  view,
  title,
  meta,
  badge,
  faces,
  testId,
  onToggle,
  onSeek,
  onSkip,
  onRate,
  variant = 'full',
}: {
  view: PlayerView;
  title: string;
  meta?: string;
  badge?: string;
  faces?: { personId: string; name: string; photoUrl: string | null }[];
  testId: string;
  onToggle: () => void;
  onSeek: (seconds: number) => void;
  onSkip: (delta: number) => void;
  onRate: () => void;
  variant?: 'full' | 'mini';
}) {
  const { t } = useTranslation();
  const loading = view.status === 'loading';
  const playing = view.status === 'playing';
  const started = view.status === 'playing' || view.status === 'paused';
  const dur = Math.max(view.duration, 0.1);
  const pct = Math.min(100, (view.time / dur) * 100);
  const left = Math.max(0, dur - view.time);
  const label = loading ? t('player.getting_ready') : playing ? t('player.pause') : view.status === 'paused' ? t('player.continue') : t('player.play');
  const button = (
    <button
      type="button"
      onClick={onToggle}
      aria-label={label}
      aria-pressed={playing}
      className={`relative flex shrink-0 items-center justify-center rounded-full font-black active:scale-95 ${variant === 'mini' ? 'h-9 w-9 text-[14px]' : 'h-16 w-16 text-[26px]'} ${
        loading ? 'bg-white/15 text-gold-400' : 'bg-gradient-to-br from-[#ffd66b] to-gold-400 text-brand-900 shadow-[0_6px_16px_rgba(245,197,66,0.45)]'
      }`}
      data-testid={`${testId}-toggle`}
    >
      {loading ? (
        <>
          <span className="absolute -inset-[3px] animate-spin rounded-full border-4 border-transparent border-r-gold-400 border-t-gold-400" aria-hidden="true" />
          <span className={variant === 'mini' ? 'text-[10px]' : 'text-[14px]'} data-testid={`${testId}-percent`}>
            {view.loadPercent >= 0 ? `${view.loadPercent}%` : '…'}
          </span>
        </>
      ) : playing ? (
        '❚❚'
      ) : (
        '▶'
      )}
      {playing && <span className="pointer-events-none absolute -inset-[7px] rounded-full border-2 border-gold-400/55" aria-hidden="true" />}
    </button>
  );

  const progress = (
    <div className={variant === 'mini' ? 'min-w-0 flex-1' : 'mt-4'}>
      <input
        type="range"
        min={0}
        max={Math.round(dur * 10)}
        value={Math.round(Math.min(view.time, dur) * 10)}
        disabled={!started}
        onChange={(e) => onSeek(Number(e.target.value) / 10)}
        aria-label={t('player.position')}
        className="player-range block w-full"
        style={{ ['--pct' as string]: `${pct}%` }}
        data-testid={`${testId}-seek`}
      />
      <div className={`flex justify-between tabular-nums text-indigo-200 ${variant === 'mini' ? 'mt-0.5 text-[10.5px]' : 'mt-1 text-[11.5px]'}`} data-testid={`${testId}-times`}>
        <span>{formatDuration(view.time * 1000)}</span>
        <span>{started ? `−${formatDuration(left * 1000)}` : formatDuration(dur * 1000)}</span>
      </div>
    </div>
  );

  const styles = (
    <style>{`
      @keyframes pc-bar{0%,100%{transform:scaleY(.35)}50%{transform:scaleY(1)}}
      .player-range{-webkit-appearance:none;appearance:none;height:6px;border-radius:9px;outline:none;background:linear-gradient(to right,#f5c542 var(--pct,0%),rgba(255,255,255,.2) var(--pct,0%));}
      .player-range::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 0 0 3px rgba(245,197,66,.55);}
      .player-range::-moz-range-thumb{width:16px;height:16px;border:0;border-radius:50%;background:#fff;box-shadow:0 0 0 3px rgba(245,197,66,.55);}
      .player-range:disabled::-webkit-slider-thumb{opacity:.5}
    `}</style>
  );

  if (variant === 'mini') {
    return (
      <div className="flex items-center gap-2.5 rounded-2xl bg-gradient-to-br from-brand-900 to-brand-700 px-2.5 py-1.5 text-white" data-testid={testId} data-status={view.status}>
        {styles}
        {button}
        <div className="min-w-0 flex-1">
          {title && <p className="truncate text-[12px] font-bold text-indigo-100">{title}</p>}
          {loading ? <p className="text-[11.5px] text-indigo-200">{t('player.getting_ready')}</p> : progress}
        </div>
      </div>
    );
  }

  return (
    <div className="relative overflow-hidden rounded-[22px] bg-gradient-to-br from-brand-900 via-[#1a2f78] to-[#233b92] p-4 text-white shadow-[0_10px_26px_rgba(15,34,96,0.35)]" data-testid={testId} data-status={view.status}>
      {styles}
      <span className="pointer-events-none absolute -right-10 -top-10 h-36 w-36 rounded-full bg-[radial-gradient(circle,rgba(245,197,66,0.35),transparent_70%)]" aria-hidden="true" />
      <div className="relative flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.1em] text-gold-400">
        <span>{badge ?? t('player.badge')}</span>
        {playing && (
          <span className="ml-auto flex items-center gap-1.5 text-red-300" data-testid={`${testId}-live`}>
            <span className="h-[7px] w-[7px] animate-pulse rounded-full bg-red-500" /> {t('player.playing')}
          </span>
        )}
      </div>
      <p className="relative mt-1.5 text-[17px] font-extrabold leading-tight">{title}</p>
      {meta && <p className="relative text-[12px] text-indigo-200">{meta}</p>}
      {faces && faces.length > 0 && (
        <div className="relative mt-2 flex items-center">
          {faces.slice(0, 5).map((f, i) => (
            <span key={f.personId} className={i ? '-ml-1.5' : ''}>
              <Avatar name={f.name} photoUrl={f.photoUrl} size={24} />
            </span>
          ))}
        </div>
      )}
      <div className="relative mt-3.5 flex items-center gap-3.5">
        {button}
        <div className="flex h-[42px] flex-1 items-end gap-[3px]" aria-hidden="true" data-testid={`${testId}-bars`}>
          {BAR_HEIGHTS.map((h, i) => (
            <span
              key={i}
              className={`block flex-1 origin-bottom rounded-[3px] ${playing ? 'bg-gradient-to-b from-gold-400 to-amber-500' : 'bg-white/25'}`}
              style={{ height: `${h}%`, animation: playing ? `pc-bar ${0.7 + (i % 5) * 0.12}s ease-in-out ${i * 0.06}s infinite` : undefined }}
            />
          ))}
        </div>
      </div>
      {loading && (
        <p className="relative mt-3 text-center text-[12.5px] font-bold text-indigo-100" data-testid={`${testId}-getting`}>
          {t('player.getting_ready')}
          <span className="block text-[11.5px] font-medium text-indigo-200">{t('player.starts_by_itself')}</span>
        </p>
      )}
      <div className="relative">{progress}</div>
      {started && (
        <div className="relative mt-2.5 flex justify-center gap-5 text-[12px] font-bold text-indigo-50">
          <button type="button" className="rounded-full bg-white/10 px-3 py-1.5" onClick={() => onSkip(-10)} aria-label={t('player.back10')} data-testid={`${testId}-back`}>
            ⟲ 10
          </button>
          <button type="button" className="rounded-full bg-white/10 px-3 py-1.5" onClick={onRate} aria-label={t('player.speed')} data-testid={`${testId}-rate`}>
            {view.rate}×
          </button>
          <button type="button" className="rounded-full bg-white/10 px-3 py-1.5" onClick={() => onSkip(10)} aria-label={t('player.forward10')} data-testid={`${testId}-forward`}>
            10 ⟳
          </button>
        </div>
      )}
      {view.status === 'paused' && <p className="relative mt-2 text-center text-[12px] font-extrabold text-gold-400">{t('player.paused_hint')}</p>}
    </div>
  );
}
