import { z } from 'zod';

// One line in the server's log for each phone in a live, every few seconds: is its microphone sending, is the host's voice arriving, is it
// being played (client: lib/liveSoundReport.ts). Numbers only, no sound and no names. It is how "nobody could hear" is traced.

const count = z.number().min(0).max(100_000);
const level = z.number().min(-1).max(1);
const schema = z.object({
  mic: z.boolean(),
  dead: z.boolean(),
  sentKB: count,
  level,
  voices: count,
  playing: count,
  noisy: count,
  hostKB: count,
  hostLevel: level,
  blocked: z.boolean(),
  net: z.string().max(20),
});

export function soundLine(input: unknown, at: { eventId: string; personId: string; host: boolean; userAgent: string }): string | null {
  const r = schema.safeParse(input);
  if (!r.success) return null;
  const s = r.data;
  const android = /Android ([\d.]+)/.exec(at.userAgent)?.[1] ?? (/iPhone|iPad/.test(at.userAgent) ? 'ios' : '-');
  const chrome = /Chrome\/(\d+)/.exec(at.userAgent)?.[1] ?? '-';
  const mic = !s.mic ? 'off' : s.dead ? 'TAKEN' : `on level=${s.level} sent=${s.sentKB}KB`;
  // What this phone gets of the host's voice (the host's own line has nothing to receive).
  const fromHost = at.host ? '' : ` host=${s.hostLevel < 0 ? 'NOT-RECEIVED' : `${s.hostKB}KB level=${s.hostLevel}`}`;
  return `[live-sound] ev=${at.eventId.slice(0, 8)} who=${at.personId.slice(0, 8)} ${at.host ? 'HOST' : 'member'} mic=${mic}${fromHost} voices=${s.voices} playing=${s.playing} noisy=${s.noisy}${s.blocked ? ' BLOCKED' : ''} net=${s.net.replace(/[^a-z]/gi, '')} android=${android} chrome=${chrome}`;
}
