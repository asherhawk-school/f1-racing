/**
 * Decides how many fixed steps to run each time the screen refreshes.
 *
 * Step number n always belongs to the moment start + n/120 s. Counting whole
 * steps, instead of adding up frame times, means 30 fps and 144 fps land on
 * exactly the same steps with no rounding drift.
 */
import { STEPS_PER_SECOND } from '../config';

const MS_PER_STEP = 1000 / STEPS_PER_SECOND;

export class FixedClock {
  private origin: number | null = null;
  private done = 0;

  /** If a frame takes longer than this (hidden tab, breakpoint), the game waits instead of fast-forwarding. */
  constructor(private readonly maxGapMs = 250) {}

  /**
   * Run every step due by `nowMs`. `onStep` receives the wall-clock time the
   * step belongs to. Returns how far we are into the next step, 0 to 1, for
   * smoothing between steps when drawing.
   */
  advance(nowMs: number, onStep: (stepTimeMs: number) => void): number {
    if (this.origin === null) this.origin = nowMs;
    const next = this.origin + this.done * MS_PER_STEP;
    if (nowMs - next > this.maxGapMs) this.origin += nowMs - next;
    const start = this.origin;
    const due = Math.floor((nowMs - start) / MS_PER_STEP + 1e-6);
    while (this.done < due) {
      onStep(start + this.done * MS_PER_STEP);
      this.done++;
    }
    return Math.min(1, Math.max(0, (nowMs - start) / MS_PER_STEP - this.done));
  }

  /** Forget the time that has passed, for example while paused. */
  restart(): void {
    this.origin = null;
    this.done = 0;
  }
}
