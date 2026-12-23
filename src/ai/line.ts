/**
 * Turns what a driver has learned into a line to follow and a speed for every
 * meter of it.
 */
import { GRAVITY, type Config } from '../config';
import { clamp, wrapAngle } from '../sim/math';
import type { Track } from '../track/build';

/**
 * Everything a driver knows about one track. Each list has one number per
 * marker, and markers are spread evenly around the lap.
 */
export interface Skill {
  /** Where to be on the road: 0 is the middle, 1 the left edge, -1 the right edge. */
  line: number[];
  /** Share of the tires' grip to use while cornering, braking and accelerating. */
  corner: number[];
  brake: number[];
  drive: number[];
}

export const KINDS = ['line', 'corner', 'brake', 'drive'] as const;
export type Kind = (typeof KINDS)[number];

/** Meters between markers, about. Close enough together to shape the tightest corner in several places. */
export const MARKER_GAP = 12;
/** The line can go this far past the white line at 1 or -1. Track limits need one wheel on the road. */
const OVERHANG = 0.3;

export const markerCount = (track: Track) => Math.round(track.length / MARKER_GAP);
const reach = (track: Track, i: number) => track.half[i] + OVERHANG;

/** Spread marker values over every sample, as one smooth loop (a cubic B-spline). */
export function spread(values: readonly number[], count: number): Float64Array {
  const n = values.length;
  const out = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const at = (i / count) * n;
    const k = Math.floor(at);
    const t = at - k;
    const u = 1 - t;
    out[i] = (u * u * u * values[(k + n - 1) % n]
      + (3 * t * t * t - 6 * t * t + 4) * values[k % n]
      + (3 * u * u * u - 6 * u * u + 4) * values[(k + 1) % n]
      + t * t * t * values[(k + 2) % n]) / 6;
  }
  return out;
}

/** The line that bends as little as possible and stays inside the road, as a string pulled tight would. */
export function smoothestLine(track: Track, room = 0.9): number[] {
  const fine = markerCount(track);
  // Long sweeps settle quickly with few points, so start coarse and add detail.
  let line: number[] = [0];
  for (const n of [Math.round(fine / 4), Math.round(fine / 2), fine]) {
    const h = track.length / n;
    const at = (k: number) => Math.round((k / n) * track.count) % track.count;
    // The road's own bend around each marker.
    const road = Array.from({ length: n }, (_, k) => {
      const r = Math.round(h / track.gap / 2);
      let sum = 0;
      for (let j = -r; j <= r; j++) sum += track.curve[(at(k) + j + track.count) % track.count];
      return sum / (2 * r + 1);
    });
    const d = road.map((_, k) => {
      const from = (k / n) * line.length;
      const a = Math.floor(from);
      return (line[a] + (line[(a + 1) % line.length] - line[a]) * (from - a)) * room * reach(track, at(k));
    });
    // How sharply the line bends at a marker, for small shifts to the side. Moving inside tightens it.
    const bend = (k: number) => {
      const i = (k + n) % n;
      return road[i] + road[i] ** 2 * d[i] + (d[(i + n - 1) % n] - 2 * d[i] + d[(i + 1) % n]) / (h * h);
    };
    for (let sweep = 0; sweep < 2500; sweep++) {
      for (let k = 0; k < n; k++) {
        // Shift this marker to where it and its neighbors bend least together.
        const own = road[k] ** 2 - 2 / (h * h);
        const other = 1 / (h * h);
        const change = (other * bend(k - 1) + own * bend(k) + other * bend(k + 1)) / (own * own + 2 * other * other);
        const wide = room * reach(track, at(k));
        d[k] = clamp(d[k] - change, -wide, wide);
      }
    }
    line = d.map((v, k) => v / (room * reach(track, at(k))));
  }
  return line.map((v) => v * room);
}

/** A line and speeds, worked out for every sample of the track. */
export interface Plan {
  side: Float64Array; // meters left of the middle
  heading: Float64Array;
  curve: Float64Array;
  speed: Float64Array;
  /** Speed change the plan asks for, m/s2. */
  accel: Float64Array;
  /** Fastest speed that still makes the next corner. A tow can carry the car past `speed`, but never past this. */
  cap: Float64Array;
  /** Share of the grip to use at each sample while cornering, braking and accelerating. */
  corner: Float64Array;
  brake: Float64Array;
  drive: Float64Array;
}

type Shape = Pick<Plan, 'side' | 'heading' | 'curve' | 'corner' | 'brake' | 'drive'> & { track: Track; length: Float64Array };
const shapes = new WeakMap<Skill, Shape>();

/** Everything about a line that does not depend on how much grip there is. Kept, since tires change all the time. */
function shapeOf(track: Track, skill: Skill): Shape {
  const known = shapes.get(skill);
  if (known?.track === track) return known;
  const n = track.count;
  const side = spread(skill.line, n);
  const corner = spread(skill.corner, n);
  const brake = spread(skill.brake, n);
  const drive = spread(skill.drive, n);
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    side[i] *= reach(track, i);
    x[i] = track.x[i] - Math.sin(track.heading[i]) * side[i];
    y[i] = track.y[i] + Math.cos(track.heading[i]) * side[i];
  }
  const heading = new Float64Array(n);
  const length = new Float64Array(n); // to the next sample along the line
  for (let i = 0; i < n; i++) {
    const a = (i + n - 1) % n;
    const b = (i + 1) % n;
    heading[i] = Math.atan2(y[b] - y[a], x[b] - x[a]);
    length[i] = Math.hypot(x[b] - x[i], y[b] - y[i]);
  }
  const curve = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i + n - 2) % n;
    const b = (i + 2) % n;
    curve[i] = wrapAngle(heading[b] - heading[a]) / (length[a] + length[(a + 1) % n] + length[i] + length[(i + 1) % n]);
  }
  const shape = { track, side, heading, curve, corner, brake, drive, length };
  shapes.set(skill, shape);
  return shape;
}

/** limit: how close to its own limit the driver goes. 1 is everything it has learned, less is easier. */
export function makePlan(track: Track, skill: Skill, c: Config, limit = 1): Plan {
  const n = track.count;
  const { side, heading, curve, corner, brake, drive, length } = shapeOf(track, skill);
  const m = c.car.mass;
  const down = (0.5 * c.aero.airDensity * c.aero.downforceArea) / m;
  const drag = (0.5 * c.aero.airDensity * c.aero.dragArea) / m;
  const grip = c.tire.grip * limit;
  const bend = (i: number) => (track.slope[(i + 1) % n] - track.slope[(i + n - 1) % n]) / (2 * track.gap);
  const press = (i: number, v: number) => Math.max(1, GRAVITY + bend(i) * v * v) + down * v * v;
  const sideways = (i: number, v: number) => Math.abs(v * v * curve[i] + GRAVITY * track.tilt[i]);
  const speed = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let lo = 5;
    let hi = 100;
    for (let k = 0; k < 20; k++) {
      const mid = (lo + hi) / 2;
      if (sideways(i, mid) < grip * corner[i] * press(i, mid)) lo = mid;
      else hi = mid;
    }
    speed[i] = lo;
  }
  const spare = (i: number, v: number, share: number) =>
    Math.sqrt(Math.max(0, (grip * Math.max(corner[i], share) * press(i, v)) ** 2 - sideways(i, v) ** 2)) * share;
  // Braking worked backward and accelerating worked forward, twice round so the start line is nothing special.
  for (let k = 2 * n; k >= 0; k--) {
    const i = k % n;
    const next = speed[(i + 1) % n];
    const slow = spare(i, next, brake[i]) + drag * next * next + GRAVITY * track.slope[i];
    speed[i] = Math.min(speed[i], Math.sqrt(next * next + 2 * Math.max(0, slow) * length[i]));
  }
  const cap = speed.slice();
  for (let k = 0; k <= 2 * n; k++) {
    const i = k % n;
    const j = (i + 1) % n;
    const now = speed[i];
    const push = Math.min((c.car.power * 1.02) / m / Math.max(now, 1), c.car.maxDriveForce / m, spare(i, now, drive[i]));
    const gain = push - drag * now * now - GRAVITY * track.slope[i];
    speed[j] = Math.min(speed[j], Math.sqrt(Math.max(25, now * now + 2 * gain * length[i])));
  }
  const accel = new Float64Array(n);
  for (let i = 0; i < n; i++) accel[i] = (speed[(i + 1) % n] ** 2 - speed[i] ** 2) / (2 * length[i]);
  return { side, heading, curve, speed, accel, cap, corner, brake, drive };
}
