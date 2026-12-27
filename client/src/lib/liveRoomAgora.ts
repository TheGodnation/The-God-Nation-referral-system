import AgoraRTC, { type IAgoraRTCClient, type IMicrophoneAudioTrack } from 'agora-rtc-sdk-ng';
import type { AdapterHooks, PassInfo, RoomAdapter } from './liveRoomAdapters';

// Agora: everyone joins as audience (listening). To speak, the page asks the server for a fresh pass (which carries the right to send sound
// until the end of this person's turn), becomes a host and publishes the microphone; at the end it stops and goes back to audience.
// The pass's "url" is the App ID, and its "room" and "identity" are the channel and the account.

AgoraRTC.setLogLevel(3);

export function agoraAdapter(hooks: AdapterHooks): RoomAdapter {
  let client: IAgoraRTCClient | null = null;
  let mic: IMicrophoneAudioTrack | null = null;
  let me = '';
  let quiet = false;
  return {
    async connect(pass: PassInfo) {
      const c = AgoraRTC.createClient({ mode: 'live', codec: 'vp8' });
      client = c;
      me = pass.identity ?? '';
      c.on('user-published', async (user, mediaType) => {
        if (mediaType !== 'audio') return;
        await c.subscribe(user, 'audio');
        user.audioTrack?.setVolume(quiet ? 0 : 100);
        user.audioTrack?.play();
      });
      c.on('volume-indicator', (volumes) => {
        const talking = new Set<string>();
        for (const v of volumes) if (v.level > 5) talking.add(String(v.uid));
        hooks.onTalking(talking);
      });
      c.on('connection-state-change', (state) => {
        if (state === 'DISCONNECTED' && client === c) hooks.onDisconnected();
      });
      c.on('token-privilege-will-expire', async () => {
        try {
          await c.renewToken((await hooks.freshPass()).token);
        } catch {
          /* the next try comes with the next warning */
        }
      });
      c.enableAudioVolumeIndicator();
      await c.setClientRole('audience');
      await c.join(pass.url, pass.room ?? '', pass.token, pass.identity ?? null);
    },
    async setMic(on) {
      const c = client;
      if (!c) throw new Error('not connected');
      if (on) {
        if (mic) return;
        // A pass with the right to speak for this turn (the server gives it only to the person whose turn it is).
        await c.renewToken((await hooks.freshPass()).token);
        await c.setClientRole('host');
        mic = await AgoraRTC.createMicrophoneAudioTrack();
        await c.publish(mic);
        return;
      }
      const t = mic;
      mic = null;
      if (t) {
        await c.unpublish(t).catch(() => {});
        t.stop();
        t.close();
      }
      await c.setClientRole('audience').catch(() => {});
    },
    setQuiet(on) {
      quiet = on;
      client?.remoteUsers.forEach((u) => u.audioTrack?.setVolume(on ? 0 : 100));
    },
    micOn: () => mic !== null,
    localTrack: () => mic?.getMediaStreamTrack() ?? null,
    remoteTracks: () => (client?.remoteUsers ?? []).flatMap((u) => (u.audioTrack ? [u.audioTrack.getMediaStreamTrack()] : [])),
    async disconnect() {
      const c = client;
      client = null;
      const t = mic;
      mic = null;
      if (t) {
        t.stop();
        t.close();
      }
      if (c) await c.leave().catch(() => {});
      void me;
    },
  };
}
