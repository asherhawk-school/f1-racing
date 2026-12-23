/** Turns a TrackSource into evenly spaced samples of the road, about one per meter. */
import { DEG, clamp, wrapAngle } from '../sim/math';
import type { Spot, Theme, TrackSource } from './source';

/** Side 0 is left of the driver, side 1 is right. */
export type PerSide = [Float64Array<ArrayBuffer>, Float64Array<ArrayBuffer>];

export interface CornerInfo {
  name: string;
  from: number; // sample where the arc starts
  apex: number;
  to: number;
  turn: number; // rad, positive left
  radius: number;
}

/** Where the pit lane is. Distances along it are counted in samples from `from`, so the start line can be anywhere. */
export interface PitInfo {
  /** +1 when the pits are left of the road, -1 when right. */
  sign: 1 | -1;
  side: 0 | 1;
  /** First sample of the paved area, and how many samples it is long. */
  from: number;
  span: number;
  /** The wall between road and pit lane. */
  wallFrom: number;
  wallTo: number;
  /** The speed limit applies between these. */
  limitFrom: number;
  limitTo: number;
  /** Distances from the middle of the road: both faces of the wall, the driving lane and the boxes. */
  wallNear: number;
  wallFar: number;
  lane: number;
  box: number;
  outer: number;
  /** One place to stop for each car, first the ones nearest the way in. */
  boxes: number[];
}

export interface Track {
  id: string;
  name: string;
  about: string;
  theme: Theme;
  /** How hard the road is on tires, 1 = average. */
  rough: number;
  warm: number;
  pit: PitInfo;
  seed: number;
  length: number;
  /** Number of samples. Sample 0 is the start line. */
  count: number;
  /** Distance between samples, m. */
  gap: number;
  x: Float64Array;
  y: Float64Array;
  z: Float64Array;
  heading: Float64Array; // continuous, never jumps by a full turn
  curve: Float64Array; // 1/radius, positive left
  slope: Float64Array; // rise per meter along the road
  tilt: Float64Array; // rise per meter toward the left
  half: Float64Array; // half the road width
  curb: PerSide; // curb width, 0 = none
  wall: PerSide; // distance from the middle of the road
  gravelFrom: PerSide; // distance from the middle, Infinity = none
  gravelTo: PerSide;
  corners: CornerInfo[];
  /** Distance from the start line where sectors 1 and 2 end. */
  sectorEnds: [number, number];
  /** Changes whenever the road changes, so an old ghost is never raced on a new road. */
  shape: string;
}

export const CURB_WIDTH = 1.4;
/** Meters from the edge of the road to the outer wall of the pits. */
const PIT_DEPTH = 12.4;
const BOXES = 12;
const BOX_GAP = 12;
/** Banking fades out over this distance past the edge of the road. */
export const TILT_FADE = 7;

/** Blur a loop of numbers. `reach` is in samples. */
function blur(values: Float64Array<ArrayBuffer>, reach: number): Float64Array<ArrayBuffer> {
  const n = values.length;
  const r = Math.ceil(reach * 3);
  const weights = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * reach * reach)));
  const total = weights.reduce((a, b) => a + b, 0);
  return values.map((_, i) => {
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += weights[k + r] * values[(i + k + n * 4) % n];
    return sum / total;
  });
}

/** Walk a closed line and drop a point every `length / count` meters. */
function space(xs: ArrayLike<number>, ys: ArrayLike<number>, wanted: number): { x: Float64Array<ArrayBuffer>; y: Float64Array<ArrayBuffer>; length: number } {
  const n = xs.length;
  const at = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) at[i + 1] = at[i] + Math.hypot(xs[(i + 1) % n] - xs[i], ys[(i + 1) % n] - ys[i]);
  const length = at[n];
  const count = Math.round(length / wanted);
  const x = new Float64Array(count);
  const y = new Float64Array(count);
  let j = 0;
  for (let i = 0; i < count; i++) {
    const s = (i / count) * length;
    while (at[j + 1] < s) j++;
    const t = (s - at[j]) / (at[j + 1] - at[j]);
    x[i] = xs[j] + (xs[(j + 1) % n] - xs[j]) * t;
    y[i] = ys[j] + (ys[(j + 1) % n] - ys[j]) * t;
  }
  return { x, y, length };
}

/** Smooth curve through heights that never overshoots them. Works round the loop. */
function throughHeights(knots: { at: number; height: number }[], count: number): Float64Array<ArrayBuffer> {
  const k = [...knots].sort((a, b) => a.at - b.at);
  const m = k.length;
  const step = (i: number) => (k[(i + 1) % m].at - k[i].at + count) % count || count;
  const rise = (i: number) => (k[(i + 1) % m].height - k[i].height) / step(i);
  const grade = k.map((_, i) => {
    const before = rise((i + m - 1) % m);
    const after = rise(i);
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
  });
  const out = new Float64Array(count);
  for (let i = 0; i < m; i++) {
    const h = step(i);
    for (let d = 0; d < h; d++) {
      const t = d / h;
      const a = k[i].height;
      const b = k[(i + 1) % m].height;
      out[Math.round(k[i].at + d) % count] =
        a * (1 + 2 * t) * (1 - t) ** 2 + b * t * t * (3 - 2 * t) + h * (grade[i] * t * (1 - t) ** 2 - grade[(i + 1) % m] * t * t * (1 - t));
    }
  }
  return out;
}

export function buildTrack(source: TrackSource): Track {
  const n = source.corners.length;
  const fail = (message: string): never => { throw new Error(`${source.name}: ${message}`); };

  // --- Round off each corner ---
  const corners = source.corners.map((c, i) => {
    const before = source.corners[(i + n - 1) % n];
    const after = source.corners[(i + 1) % n];
    const headIn = Math.atan2(c.y - before.y, c.x - before.x);
    const headOut = Math.atan2(after.y - c.y, after.x - c.x);
    const turn = wrapAngle(headOut - headIn);
    return { ...c, headIn, headOut, turn, reach: c.radius * Math.tan(Math.abs(turn) / 2), toNext: Math.hypot(after.x - c.x, after.y - c.y) };
  });
  corners.forEach((c, i) => {
    const next = corners[(i + 1) % n];
    const spare = c.toNext - c.reach - next.reach;
    if (spare < 0) fail(`${c.name} and ${next.name} overlap by ${(-spare).toFixed(0)} m. Move them apart or use a smaller radius.`);
  });
  const rawX: number[] = [];
  const rawY: number[] = [];
  for (const c of corners) {
    const side = Math.sign(c.turn);
    const startX = c.x - Math.cos(c.headIn) * c.reach;
    const startY = c.y - Math.sin(c.headIn) * c.reach;
    const centerX = startX - Math.sin(c.headIn) * c.radius * side;
    const centerY = startY + Math.cos(c.headIn) * c.radius * side;
    const steps = Math.max(4, Math.ceil(Math.abs(c.turn) * c.radius));
    for (let k = 0; k <= steps; k++) {
      const a = c.headIn + (c.turn * k) / steps;
      rawX.push(centerX + Math.sin(a) * c.radius * side);
      rawY.push(centerY - Math.cos(a) * c.radius * side);
    }
  }
  // Blurring the line a little turns "straight, then suddenly arc" into a natural turn-in.
  const even = space(rawX, rawY, 1);
  let { x, y, length } = space(blur(even.x, 9), blur(even.y, 9), 1);
  const count = x.length;

  const nearest = (px: number, py: number) => {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < count; i++) {
      const d = (x[i] - px) ** 2 + (y[i] - py) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  };
  const spot = ({ after, along }: Spot): number => {
    const i = corners.findIndex((c) => c.name === after);
    if (i < 0) fail(`there is no corner called "${after}"`);
    const c = corners[i];
    const d = c.reach + along * (c.toNext - c.reach - corners[(i + 1) % n].reach);
    return nearest(c.x + Math.cos(c.headOut) * d, c.y + Math.sin(c.headOut) * d);
  };

  // --- Make sample 0 the start line ---
  const first = spot(source.startLine);
  const turnRound = (a: Float64Array<ArrayBuffer>) => a.map((_, i) => a[(i + first) % count]);
  x = turnRound(x);
  y = turnRound(y);
  const gap = length / count;

  const make = () => new Float64Array(count);
  const next = (i: number) => (i + 1) % count;
  const prev = (i: number) => (i + count - 1) % count;
  const heading = make();
  for (let i = 0; i < count; i++) {
    const h = Math.atan2(y[next(i)] - y[prev(i)], x[next(i)] - x[prev(i)]);
    heading[i] = i === 0 ? h : heading[i - 1] + wrapAngle(h - heading[i - 1]);
  }
  const curve = blur(make().map((_, i) => wrapAngle(heading[next(i)] - heading[prev(i)]) / (2 * gap)), 2);

  const info: CornerInfo[] = corners.map((c) => {
    const from = nearest(c.x - Math.cos(c.headIn) * c.reach, c.y - Math.sin(c.headIn) * c.reach);
    const to = nearest(c.x + Math.cos(c.headOut) * c.reach, c.y + Math.sin(c.headOut) * c.reach);
    return { name: c.name, from, to, apex: Math.round(from + ((to - from + count) % count) / 2) % count, turn: c.turn, radius: c.radius };
  });

  // --- Heights ---
  const knots = info.map((c, i) => ({ at: c.apex, height: corners[i].height }));
  for (const h of source.hills) knots.push({ at: spot(h), height: h.height });
  const z = blur(throughHeights(knots, count), 22);
  const slope = make().map((_, i) => (z[next(i)] - z[prev(i)]) / (2 * gap));

  // --- Everything beside and across the road ---
  /** Set a value over a stretch of samples, which may cross the start line. */
  const paint = (target: Float64Array, from: number, to: number, value: number, pick: (a: number, b: number) => number = (_, b) => b) => {
    const span = (((to - from) % count) + count) % count;
    for (let k = 0; k <= span; k++) {
      const i = (((from + k) % count) + count) % count;
      target[i] = pick(target[i], value);
    }
  };
  let tilt = make();
  let half = make().fill(source.width / 2);
  const curb: PerSide = [make(), make()];
  const extra: PerSide = [make().fill(source.verge), make().fill(source.verge)];
  const gravel: PerSide = [make(), make()];
  corners.forEach((c, i) => {
    const { from, to, apex } = info[i];
    const inside = c.turn > 0 ? 0 : 1;
    const outside = 1 - inside;
    const degrees = c.bank ?? clamp(180 / c.radius, 0, 3);
    paint(tilt, from, to, (inside === 0 ? -1 : 1) * Math.tan(degrees * DEG));
    if (c.width) paint(half, from - 10, to + 10, c.width / 2);
    if (c.radius < 140 && Math.abs(c.turn) > 12 * DEG) {
      paint(curb[inside], Math.round(from + ((apex - from + count) % count) * 0.35), to - 2, CURB_WIDTH);
      paint(curb[outside], to - 8, to + 26, CURB_WIDTH);
      paint(curb[outside], from - 22, from + 2, CURB_WIDTH);
    }
    if (c.runoff) paint(extra[outside], from - 6, to + 30, c.runoff, Math.max);
    if (c.gravel) paint(gravel[outside], from, to + 24, 1);
  });
  // --- The pit lane, beside one straight ---
  const pitAfter = corners.findIndex((c) => c.name === source.pit.after);
  if (pitAfter < 0) fail(`there is no corner called "${source.pit.after}" for the pits`);
  const pitRoom = corners[pitAfter].toNext - corners[pitAfter].reach - corners[(pitAfter + 1) % n].reach;
  const pitSpan = Math.round((source.pit.to - source.pit.from) / gap);
  if (source.pit.from < 25 || source.pit.to > pitRoom - 60) fail(`the pits do not fit on the straight after ${source.pit.after}, which is ${pitRoom.toFixed(0)} m long`);
  if (pitSpan * gap < 320) fail('the pits need at least 320 m');
  const edge = source.width / 2;
  const pit: PitInfo = {
    sign: source.pit.side === 'left' ? 1 : -1,
    side: source.pit.side === 'left' ? 0 : 1,
    from: (info[pitAfter].to + Math.round(source.pit.from / gap)) % count,
    span: pitSpan,
    wallFrom: 55, wallTo: pitSpan - 55,
    limitFrom: 75, limitTo: pitSpan - 75,
    wallNear: edge + 1.2, wallFar: edge + 2, lane: edge + 4.6, box: edge + 9.3, outer: edge + PIT_DEPTH,
    boxes: [],
  };
  pit.boxes = Array.from({ length: BOXES }, (_, k) => Math.round(pit.from + pitSpan / 2 + (k - (BOXES - 1) / 2) * BOX_GAP) % count);
  paint(extra[pit.side], pit.from + 8, pit.from + pitSpan - 8, PIT_DEPTH);
  paint(tilt, pit.from, pit.from + pitSpan, 0);
  tilt = blur(tilt, 13);
  half = blur(half, 14);
  const wall: PerSide = [make(), make()];
  const gravelFrom: PerSide = [make(), make()];
  const gravelTo: PerSide = [make(), make()];
  for (const side of [0, 1] as const) {
    curb[side] = blur(curb[side], 1.5).map((w) => (w < 0.1 ? 0 : w));
    const smooth = blur(extra[side], 14);
    for (let i = 0; i < count; i++) {
      wall[side][i] = half[i] + smooth[i];
      const start = half[i] + 4;
      const end = wall[side][i] - 0.4;
      const on = gravel[side][i] > 0 && end - start > 3;
      gravelFrom[side][i] = on ? start : Infinity;
      gravelTo[side][i] = on ? end : Infinity;
    }
  }

  let hash = 2166136261;
  for (const list of [x, y, z, half, wall[0], wall[1]]) {
    for (let i = 0; i < count; i += 7) hash = Math.imul(hash ^ Math.round(list[i] * 20), 16777619);
  }

  return {
    id: source.id, name: source.name, about: source.about, theme: source.theme, rough: source.rough, warm: source.warm, pit, seed: source.seed, length, count, gap,
    x, y, z, heading, curve, slope, tilt, half, curb, wall, gravelFrom, gravelTo,
    corners: info,
    sectorEnds: source.sectors.map((s) => spot(s) * gap) as [number, number],
    shape: (hash >>> 0).toString(36),
  };
}
