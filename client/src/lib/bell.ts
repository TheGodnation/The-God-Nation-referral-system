// A soft bell and a short buzz, so a person praying with closed eyes knows the time is over. Never throws: a phone that will not
// play sounds (or has none) simply does nothing.
export function ringBell(): void {
  try {
    navigator.vibrate?.([220, 120, 220]);
  } catch {
    /* no buzz on this phone */
  }
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const strike = (freq: number, at: number, length: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + at);
      gain.gain.exponentialRampToValueAtTime(0.35, ctx.currentTime + at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + length);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + at);
      osc.stop(ctx.currentTime + at + length + 0.05);
    };
    strike(880, 0, 1.6);
    strike(1318, 0, 1.2);
    strike(880, 0.9, 1.6);
    setTimeout(() => void ctx.close().catch(() => {}), 3500);
  } catch {
    /* no sound on this phone */
  }
}
