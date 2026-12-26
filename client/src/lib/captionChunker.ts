// Cutting a speaker's voice into short clips for the live captions: a clip ends at a natural pause (so a sentence is not cut in half),
// after at least a few seconds, and never later than a maximum. A clip with almost no speech in it is not sent at all.

export const MIN_CLIP_MS = 3500;
export const MAX_CLIP_MS = 9000;
export const PAUSE_MS = 600;
export const MIN_VOICED_MS = 700;
/** The loudness (0 to 1) above which something counts as speech. */
export const VOICE_LEVEL = 0.035;

export class ClipCutter {
  private elapsed = 0;
  private voiced = 0;
  private quiet = 0;

  /** Called every little while with the time since the last call and the current loudness. Returns true when the clip should end now. */
  feed(dtMs: number, level: number): boolean {
    this.elapsed += dtMs;
    if (level >= VOICE_LEVEL) {
      this.voiced += dtMs;
      this.quiet = 0;
    } else {
      this.quiet += dtMs;
    }
    return this.elapsed >= MAX_CLIP_MS || (this.elapsed >= MIN_CLIP_MS && this.quiet >= PAUSE_MS);
  }

  /** Whether the clip that just ended has enough speech to be worth sending. */
  get worthSending(): boolean {
    return this.voiced >= MIN_VOICED_MS;
  }

  reset(): void {
    this.elapsed = 0;
    this.voiced = 0;
    this.quiet = 0;
  }
}
