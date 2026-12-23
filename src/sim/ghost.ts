/** Records a lap as a list of positions, and plays it back. */
import { STEPS_PER_SECOND } from '../config';
import type { CarState } from './car';
import { clamp } from './math';

const EVERY = 4; // steps between samples: 30 a second

export interface GhostData {
  /** Lap time of the first sample. Later ones follow at a steady 30 a second. */
  first: number;
  x: number[];
  y: number[];
  heading: number[];
  steer: number[];
  /** Meters since the start line. */
  progress: number[];
}

export interface GhostPose { x: number; y: number; heading: number; steer: number; progress: number }

const tidy = (v: number, places: number) => Number(v.toFixed(places));

export class GhostRecorder {
  private data: GhostData = GhostRecorder.empty();
  private steps = 0;

  private static empty(): GhostData {
    return { first: 0, x: [], y: [], heading: [], steer: [], progress: [] };
  }

  /** Call when a lap starts. */
  begin(): void {
    this.data = GhostRecorder.empty();
    this.steps = 0;
  }

  /** Call once per fixed step while on a lap. */
  record(car: CarState, lapTime: number, progress: number): void {
    if (this.steps++ % EVERY) return;
    const d = this.data;
    if (d.x.length === 0) d.first = lapTime;
    d.x.push(tidy(car.x, 2));
    d.y.push(tidy(car.y, 2));
    d.heading.push(tidy(car.heading, 4));
    d.steer.push(tidy(car.steerAngle, 3));
    d.progress.push(tidy(progress, 2));
  }

  take(): GhostData {
    return this.data;
  }
}

export class Ghost {
  /** progress, but never going backward, so it can be searched. */
  private readonly reached: number[];

  constructor(private readonly data: GhostData, readonly lapTime: number) {
    let most = -Infinity;
    this.reached = data.progress.map((p) => (most = Math.max(most, p)));
  }

  /** Where the ghost was at a lap time, or null once it has finished. */
  at(time: number): GhostPose | null {
    const d = this.data;
    const n = d.x.length;
    if (n < 2 || time > this.lapTime) return null;
    const f = clamp(((time - d.first) * STEPS_PER_SECOND) / EVERY, 0, n - 1.0001);
    const i = Math.floor(f);
    const t = f - i;
    const mix = (a: number[]) => a[i] + (a[i + 1] - a[i]) * t;
    return { x: mix(d.x), y: mix(d.y), heading: mix(d.heading), steer: mix(d.steer), progress: mix(d.progress) };
  }

  /** Lap time at which the ghost reached this point. Comparing it with yours gives the live gap. */
  timeAt(progress: number): number | null {
    const r = this.reached;
    const n = r.length;
    if (n < 2 || progress > r[n - 1]) return null;
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (r[mid] < progress) lo = mid + 1;
      else hi = mid;
    }
    const i = Math.max(1, lo);
    const span = r[i] - r[i - 1];
    const part = span > 0 ? clamp((progress - r[i - 1]) / span, 0, 1) : 1;
    return this.data.first + ((i - 1 + part) * EVERY) / STEPS_PER_SECOND;
  }
}
