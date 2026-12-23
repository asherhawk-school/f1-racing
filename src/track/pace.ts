/**
 * The fastest speed possible at each point of the road: corner limits first,
 * then braking worked backward and acceleration worked forward.
 */
import { GRAVITY, type Config } from '../config';
import type { Track } from './build';

/** Speeds along the middle of the road, m/s. `effort` is the share of the car's grip to use. */
export function speedPlan(track: Track, c: Config, effort: number): Float64Array {
  const { count: n, gap } = track;
  const m = c.car.mass;
  const down = 0.5 * c.aero.airDensity * c.aero.downforceArea;
  const drag = 0.5 * c.aero.airDensity * c.aero.dragArea;
  const grip = c.tire.grip * effort;
  const v = new Float64Array(n);
  /** Weight on the tires per kg of car, with dips and crests. */
  const press = (i: number, speed: number) => {
    const bend = (track.slope[(i + 1) % n] - track.slope[(i + n - 1) % n]) / (2 * gap);
    return Math.max(1, GRAVITY + bend * speed * speed) + (down / m) * speed * speed;
  };
  /** What the tires must hold sideways, after banking has helped. */
  const sideways = (i: number, speed: number) => Math.abs(speed * speed * track.curve[i] + GRAVITY * track.tilt[i]);
  for (let i = 0; i < n; i++) {
    let lo = 5;
    let hi = 100;
    for (let k = 0; k < 24; k++) {
      const mid = (lo + hi) / 2;
      if (sideways(i, mid) < grip * press(i, mid)) lo = mid;
      else hi = mid;
    }
    v[i] = lo;
  }
  const spare = (i: number, speed: number) => Math.sqrt(Math.max(0, (grip * press(i, speed)) ** 2 - sideways(i, speed) ** 2));
  // Twice round, so the start line has no special treatment.
  for (let k = 2 * n; k >= 0; k--) {
    const i = k % n;
    const next = v[(i + 1) % n];
    const slow = spare(i, next) * 0.9 + (drag / m) * next * next + GRAVITY * track.slope[i];
    v[i] = Math.min(v[i], Math.sqrt(next * next + 2 * Math.max(0, slow) * gap));
  }
  for (let k = 0; k <= 2 * n; k++) {
    const i = (k + 1) % n;
    const now = v[k % n];
    const push = Math.min((c.car.power * 0.97) / m / Math.max(now, 1), c.car.maxDriveForce / m, spare(k % n, now) * 0.55);
    const gain = push - (drag / m) * now * now - GRAVITY * track.slope[k % n];
    v[i] = Math.min(v[i], Math.sqrt(Math.max(25, now * now + 2 * gain * gap)));
  }
  return v;
}

export function planTime(track: Track, v: Float64Array): number {
  let t = 0;
  for (let i = 0; i < track.count; i++) t += track.gap / v[i];
  return t;
}
