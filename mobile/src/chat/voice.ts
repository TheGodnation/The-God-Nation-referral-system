import { useSyncExternalStore } from 'react';
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { t } from '../core/texts';

// The one player of all voice messages. It belongs to no bubble, so a message goes on playing while its bubble is scrolled away, while
// another app is in front, and with the screen locked (with its buttons on the locked screen). Only one plays at a time.

export interface Playing { id: string | null; playing: boolean; loading: boolean; failed: boolean; at: number; length: number; speed: number }

const SPEEDS = [1, 1.5, 2];
let now: Playing = { id: null, playing: false, loading: false, failed: false, at: 0, length: 0, speed: 1 };
const watchers = new Set<() => void>();
const set = (change: Partial<Playing>) => {
  now = { ...now, ...change };
  watchers.forEach((w) => w());
};

/** The voice messages played to the end since the app was opened. */
const ended = new Set<string>();
export const wasHeard = (id: string | null): boolean => id !== null && ended.has(id);

let player: AudioPlayer | null = null;
const release = () => {
  try {
    player?.clearLockScreenControls();
  } catch {
    /* there were none */
  }
};
function thePlayer(): AudioPlayer {
  if (player) return player;
  player = createAudioPlayer(null, { updateInterval: 250 });
  player.addListener('playbackStatusUpdate', (s) => {
    if (now.loading) return;
    if (s.didJustFinish) {
      if (now.id) ended.add(now.id);
      void player?.seekTo(0);
      player?.pause();
      release();
      return set({ playing: false, at: 0 });
    }
    set({ playing: s.playing, at: s.currentTime, length: s.duration || now.length });
  });
  return player;
}

export async function playVoice(id: string, who: string, urlFor: () => Promise<string | null>): Promise<void> {
  const p = thePlayer();
  if (now.id === id && !now.failed && now.length > 0) {
    if (now.playing) return p.pause();
    p.play();
  } else {
    p.pause();
    set({ id, playing: false, loading: true, failed: false, at: 0, length: 0 });
    const url = await urlFor();
    if (now.id !== id) return; // another one was touched meanwhile
    if (!url) return set({ loading: false, failed: true });
    await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false, shouldPlayInBackground: true, interruptionMode: 'doNotMix' }).catch(() => {});
    p.replace(url);
    set({ loading: false });
    p.play();
  }
  p.setPlaybackRate(now.speed);
  try {
    p.setActiveForLockScreen(true, { title: t('voice_message'), artist: who || 'The God Nation', albumTitle: 'The God Nation' });
  } catch {
    /* this phone has no such buttons: it plays all the same */
  }
}

export function pauseVoice(): void {
  if (now.playing) player?.pause();
}
/** The chat was left: nothing goes on talking without a button to stop it. */
export function stopVoice(): void {
  if (now.id === null) return;
  player?.pause();
  release();
  set({ id: null, playing: false, loading: false, failed: false, at: 0, length: 0 });
}
export function seekVoice(id: string, part: number): void {
  if (now.id === id && now.length > 0) void player?.seekTo(Math.max(0, Math.min(1, part)) * now.length);
}
export function fasterVoice(): void {
  const speed = SPEEDS[(SPEEDS.indexOf(now.speed) + 1) % SPEEDS.length]!;
  set({ speed });
  if (now.id) player?.setPlaybackRate(speed);
}

const watch = (w: () => void) => {
  watchers.add(w);
  return () => watchers.delete(w);
};
const quiet: Playing = { id: null, playing: false, loading: false, failed: false, at: 0, length: 0, speed: 1 };
/** What the player does with this message; a bubble that is not the one playing is not drawn again. */
export const useVoice = (id: string): Playing => useSyncExternalStore(watch, () => (now.id === id ? now : quiet));
