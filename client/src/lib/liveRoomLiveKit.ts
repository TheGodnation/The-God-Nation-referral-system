import { Room, RoomEvent, Track, type RemoteTrack } from 'livekit-client';
import type { AdapterHooks, PassInfo, RoomAdapter } from './liveRoomAdapters';

export function liveKitAdapter(hooks: AdapterHooks): RoomAdapter {
  let room: Room | null = null;
  let elements: HTMLMediaElement[] = [];
  let quiet = false;
  const remote = new Set<RemoteTrack>();
  return {
    async connect(pass: PassInfo) {
      const r = new Room({ adaptiveStream: false, dynacast: false });
      room = r;
      r.on(RoomEvent.TrackSubscribed, (track) => {
        if (track.kind !== Track.Kind.Audio) return;
        remote.add(track);
        const el = track.attach();
        el.style.display = 'none';
        el.muted = quiet;
        document.body.appendChild(el);
        elements.push(el);
      });
      r.on(RoomEvent.TrackUnsubscribed, (track) => {
        remote.delete(track);
        track.detach().forEach((el) => el.remove());
      });
      r.on(RoomEvent.AudioPlaybackStatusChanged, () => hooks.onSoundBlocked?.(!r.canPlaybackAudio));
      r.on(RoomEvent.ActiveSpeakersChanged, (speakers) => hooks.onTalking(new Set(speakers.map((s) => s.identity))));
      // The host muted this phone or gave it back the word.
      r.on(RoomEvent.ParticipantPermissionsChanged, (before, participant) => {
        const may = participant.permissions?.canPublish;
        if (participant === r.localParticipant && before && may !== undefined && before.canPublish !== may) hooks.onMayPublish?.(may);
      });
      r.on(RoomEvent.Disconnected, () => {
        if (room === r) hooks.onDisconnected();
      });
      await r.connect(pass.url, pass.token);
      await r.startAudio().catch(() => {});
    },
    async playSound() {
      await room?.startAudio();
    },
    async setMic(on) {
      if (!room) throw new Error('not connected');
      await room.localParticipant.setMicrophoneEnabled(on);
    },
    setQuiet(on) {
      quiet = on;
      elements.forEach((el) => {
        el.muted = on;
      });
    },
    micOn: () => Boolean(room?.localParticipant.isMicrophoneEnabled),
    localTrack: () => room?.localParticipant.getTrackPublication(Track.Source.Microphone)?.track?.mediaStreamTrack ?? null,
    remoteTracks: () => [...remote].map((t) => t.mediaStreamTrack),
    async disconnect() {
      const r = room;
      room = null;
      elements.forEach((el) => el.remove());
      elements = [];
      remote.clear();
      if (r) await r.disconnect().catch(() => {});
    },
  };
}
