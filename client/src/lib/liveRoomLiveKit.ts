import { Room, RoomEvent, Track, type LocalAudioTrack, type RemoteTrack } from 'livekit-client';
import type { AdapterHooks, PassInfo, RoomAdapter } from './liveRoomAdapters';
import { since, totalsOf, type Totals } from './liveSoundReport';

export function liveKitAdapter(hooks: AdapterHooks): RoomAdapter {
  let room: Room | null = null;
  let elements: HTMLMediaElement[] = [];
  let quiet = false;
  const remote = new Set<RemoteTrack>();
  /** Every voice plays, whatever paused it (another sound, a headphone pulled out, the phone itself). */
  const playAll = () => {
    for (const el of elements) if (el.paused) void el.play()?.catch(() => hooks.onSoundBlocked?.(true));
  };
  const seenAgain = () => {
    if (document.visibilityState === 'visible') playAll();
  };
  // For the sound report: whose each voice is, where it plays, and the totals at the last report.
  const owner = new Map<RemoteTrack, string>();
  const player = new Map<RemoteTrack, HTMLMediaElement>();
  const last = new Map<unknown, Totals>();
  const measure = async (track: { getRTCStatsReport(): Promise<RTCStatsReport | undefined> }) => {
    const now = totalsOf(await track.getRTCStatsReport().catch(() => undefined));
    const got = since(last.get(track), now);
    last.set(track, now);
    return got;
  };
  return {
    async connect(pass: PassInfo) {
      // A microphone switched off is let go of, and taken afresh when switched on: one the phone had taken away (a call, a voice
      // message, the screen) would otherwise stay silent however often it was switched on.
      const r = new Room({ adaptiveStream: false, dynacast: false, publishDefaults: { stopMicTrackOnMute: true } });
      room = r;
      r.on(RoomEvent.TrackSubscribed, (track, _publication, participant) => {
        if (track.kind !== Track.Kind.Audio) return;
        remote.add(track);
        const el = document.createElement('audio');
        el.dataset.live = '1'; // left out of the "one sound at a time" rule (oneAtATime.ts)
        track.attach(el);
        el.style.display = 'none';
        el.muted = quiet;
        document.body.appendChild(el);
        elements.push(el);
        el.addEventListener('pause', () => {
          if (room === r && elements.includes(el)) void el.play()?.catch(() => hooks.onSoundBlocked?.(true));
        });
        owner.set(track, participant?.identity ?? '');
        player.set(track, el);
      });
      r.on(RoomEvent.TrackUnsubscribed, (track) => {
        const gone = player.get(track);
        elements = elements.filter((el) => el !== gone);
        remote.delete(track);
        owner.delete(track);
        player.delete(track);
        last.delete(track);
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
      document.addEventListener('visibilitychange', seenAgain);
    },
    async report(hostId) {
      const r = room;
      if (!r) return null;
      const mine = r.localParticipant.getTrackPublication(Track.Source.Microphone)?.track;
      const micOn = r.localParticipant.isMicrophoneEnabled;
      const sent = mine ? await measure(mine) : { kb: 0, level: 0 };
      let voices = 0;
      let playing = 0;
      let noisy = 0;
      let host = { kb: 0, level: -1 };
      for (const track of [...remote]) {
        voices += 1;
        const el = player.get(track);
        if (el && !el.paused && !el.muted) playing += 1;
        const got = await measure(track);
        if (got.level > 0.02) noisy += 1;
        if (owner.get(track) === hostId) host = got;
      }
      const dead = Boolean(micOn && mine && (mine.mediaStreamTrack.muted || mine.mediaStreamTrack.readyState !== 'live'));
      // The phone took the microphone away: taken back without anybody having to do anything.
      if (dead) void (mine as LocalAudioTrack).restartTrack().catch(() => {});
      return {
        mic: micOn,
        dead,
        sentKB: sent.kb,
        level: sent.level,
        voices,
        playing,
        noisy,
        hostKB: host.kb,
        hostLevel: host.level,
        blocked: !r.canPlaybackAudio,
        net: String(r.localParticipant.connectionQuality ?? ''),
      };
    },
    async playSound() {
      await room?.startAudio();
      playAll();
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
      document.removeEventListener('visibilitychange', seenAgain);
      elements.forEach((el) => el.remove());
      elements = [];
      remote.clear();
      owner.clear();
      player.clear();
      last.clear();
      if (r) await r.disconnect().catch(() => {});
    },
  };
}
