// Sends what waits on the phone without anybody looking at a chat: when the network is back, when the app comes to the front, and again a
// little later while something still waits (10 seconds, then longer, never more than two minutes). Pure logic, tested on a computer.

export interface KeepSendingDeps {
  /** Is there a message waiting to go? */
  waiting: () => boolean;
  /** One round of sending. */
  send: () => Promise<unknown>;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

const FIRST_MS = 10_000;
const MOST_MS = 120_000;

export class KeepSending {
  private timer: unknown = null;
  private wait = FIRST_MS;
  private running = false;
  private stopped = true;
  constructor(private readonly d: KeepSendingDeps) {}

  /** The app is in front: look now, and keep looking while something waits. */
  start(): void {
    this.stopped = false;
    this.now();
  }

  stop(): void {
    this.stopped = true;
    this.clear();
  }

  /** Something changed for the better (the network is back, a message was written): try at once. */
  now(): void {
    this.wait = FIRST_MS;
    void this.round();
  }

  private clear(): void {
    if (this.timer !== null) (this.d.clearTimer ?? ((t) => clearTimeout(t as never)))(this.timer);
    this.timer = null;
  }

  private async round(): Promise<void> {
    this.clear();
    if (this.stopped || this.running) return;
    this.running = true;
    try {
      if (this.d.waiting()) await this.d.send();
    } catch {
      /* tried again below */
    } finally {
      this.running = false;
    }
    if (this.stopped || !this.d.waiting()) return;
    this.timer = (this.d.setTimer ?? setTimeout)(() => void this.round(), this.wait);
    this.wait = Math.min(this.wait * 2, MOST_MS);
  }
}
