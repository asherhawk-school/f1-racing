/**
 * Times laps and sectors.
 *
 * Runs once per fixed step, and works out where inside the step the line was
 * crossed, so times are good to a thousandth of a second at any frame rate.
 */
import { STEPS_PER_SECOND } from '../config';

export type LapEvent =
  | { type: 'start' }
  | { type: 'sector'; sector: number; time: number }
  | { type: 'lap'; time: number; sectors: number[]; counts: boolean }
  | { type: 'spoiled'; reason: string };

export class LapTimer {
  /** True once the start line has been crossed. Before that it is an out lap. */
  running = false;
  /** False after leaving the track or a reset. The time still shows, but is not kept. */
  counts = true;
  laps = 0;
  sectors: number[] = [];
  /** Meters driven since the start line, along the road. */
  progress = 0;
  private now = 0; // steps since begin()
  private lapStart = 0; // in steps, with a fraction
  private total = 0; // meters since the first start line, negative on the way there
  private last = 0;

  constructor(private readonly length: number, private readonly sectorEnds: readonly number[]) {}

  /** Start again from a spot on the lap. A spot in the second half counts as "before the line". */
  begin(along: number): void {
    this.running = false;
    this.counts = true;
    this.laps = 0;
    this.sectors = [];
    this.now = this.lapStart = 0;
    this.last = along;
    this.total = along > this.length / 2 ? along - this.length : along;
    this.progress = 0;
  }

  /** The car was picked up and put down. That is not driving, so the lap stops counting. */
  moved(along: number): LapEvent[] {
    let jump = along - this.last;
    if (jump > this.length / 2) jump -= this.length;
    if (jump < -this.length / 2) jump += this.length;
    this.total += jump;
    this.last = along;
    return this.spoil('Reset');
  }

  spoil(reason: string): LapEvent[] {
    if (!this.running || !this.counts) return [];
    this.counts = false;
    return [{ type: 'spoiled', reason }];
  }

  /** Seconds since the lap started. */
  get time(): number {
    return this.running ? (this.now - this.lapStart) / STEPS_PER_SECOND : 0;
  }

  update(along: number, offTrack: boolean): LapEvent[] {
    this.now++;
    let moved = along - this.last;
    if (moved > this.length / 2) moved -= this.length;
    if (moved < -this.length / 2) moved += this.length;
    this.last = along;
    const before = this.total;
    this.total += moved;

    const events: LapEvent[] = [];
    if (offTrack) events.push(...this.spoil('Track limits'));
    // Lines only count in order and going forward, so nothing is gained by turning round.
    for (;;) {
      const line = this.nextLine();
      if (this.total < line || moved <= 0) break;
      const at = this.now - 1 + Math.min(1, Math.max(0, (line - before) / moved));
      if (!this.running) {
        this.running = true;
        this.lapStart = at;
        events.push({ type: 'start' });
        continue;
      }
      const time = (at - this.lapStart) / STEPS_PER_SECOND;
      const sector = this.sectors.length;
      this.sectors.push(time - this.sectors.reduce((a, b) => a + b, 0));
      events.push({ type: 'sector', sector, time: this.sectors[sector] });
      if (sector === this.sectorEnds.length) {
        events.push({ type: 'lap', time, sectors: this.sectors, counts: this.counts });
        this.laps++;
        this.lapStart = at;
        this.sectors = [];
        this.counts = true;
      }
    }
    this.progress = this.running ? this.total - this.laps * this.length : 0;
    return events;
  }

  private nextLine(): number {
    if (!this.running) return 0;
    return this.laps * this.length + (this.sectorEnds[this.sectors.length] ?? this.length);
  }
}
