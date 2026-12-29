// The sound of a live event, one adapter per sound service. Each is loaded only when an event uses it (so the page does not carry the
// others). An adapter joins with the pass the server gave, plays what others say, reports who is talking, and switches this person's
// microphone on or off. The server decides who may speak: LiveKit's room refuses a microphone it did not allow, and an Agora pass has the
// right to send sound only until the end of the person's turn.

import type { SoundReport } from './liveSoundReport';

export interface PassInfo { url: string; token: string; provider?: string; room?: string; identity?: string }
export interface RoomAdapter {
  connect(pass: PassInfo): Promise<void>;
  /** Switches the microphone on or off; throws when it cannot. */
  setMic(on: boolean): Promise<void>;
  /** Whether the microphone is on now. */
  micOn(): boolean;
  /** Silences what others say on this phone only (while this person records something), or lets it be heard again. */
  setQuiet(on: boolean): void;
  /** This person's own microphone sound, for the live captions (null when the microphone is off). */
  localTrack(): MediaStreamTrack | null;
  /** What the others say, as it arrives (for the recording of the live). */
  remoteTracks(): MediaStreamTrack[];
  disconnect(): Promise<void>;
  /** How the sound is on this phone since the last report (null when the service cannot say). */
  report?(hostId: string): Promise<SoundReport | null>;
  /** Lets the sound be heard after the phone held it back (from a tap). */
  playSound?(): Promise<void>;
}
export interface AdapterHooks {
  onTalking: (identities: Set<string>) => void;
  onDisconnected: () => void;
  /** The phone does not let the page play sound until a tap (or does again). */
  onSoundBlocked?: (blocked: boolean) => void;
  /** The sound service says this person may now send sound, or may no longer (the host's doing). */
  onMayPublish?: (may: boolean) => void;
  /** Asks the server for a fresh pass (for example one with the right to speak for this turn). */
  freshPass: () => Promise<PassInfo>;
}

export async function makeAdapter(provider: string, hooks: AdapterHooks): Promise<RoomAdapter | null> {
  if (provider === 'livekit') return (await import('./liveRoomLiveKit')).liveKitAdapter(hooks);
  if (provider === 'agora') return (await import('./liveRoomAgora')).agoraAdapter(hooks);
  return null;
}
