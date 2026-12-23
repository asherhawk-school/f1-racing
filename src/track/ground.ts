/** Answers "what is at this point?" for a built track. */
import type { Config } from '../config';
import { CURB, GRASS, GRAVEL, PAVING, PIT, ROAD, SAND, type Ground, type GroundPoint } from '../sim/ground';
import { clamp, wrapAngle } from '../sim/math';
import type { Wetness } from '../sim/wetness';
import { TILT_FADE, type Track } from './build';

export interface TrackSpot {
  /** Distance round the lap from the start line, 0 to track length. */
  along: number;
  /** Distance from the middle of the road, positive left. */
  side: number;
}

/** How far the banked surface has risen at a distance from the middle, per unit of tilt. Flattens out past the road. */
export function tiltReach(side: number, half: number): number {
  const past = Math.abs(side) - half;
  if (past <= 0) return side;
  const e = Math.min(past, TILT_FADE);
  return Math.sign(side) * (half + e - (e * e) / (2 * TILT_FADE));
}

const tiltLeft = (side: number, half: number) => clamp(1 - (Math.abs(side) - half) / TILT_FADE, 0, 1);

export class TrackGround implements Ground {
  /** Water on the road, or null for a dry day. */
  wet: Wetness | null = null;

  constructor(readonly track: Track) {}

  /** Closest sample to any point. Slow, so only for placing cars. */
  nearest(x: number, y: number): number {
    const t = this.track;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < t.count; i++) {
      const d = (t.x[i] - x) ** 2 + (t.y[i] - y) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  /** Samples past the start of the pit area, or -1 when this sample is not beside it. */
  inPits(i: number): number {
    const { from, span } = this.track.pit;
    const past = (i - from + this.track.count) % this.track.count;
    return past <= span ? past : -1;
  }

  /** Position on the lap, starting the search from a nearby sample. */
  locate(x: number, y: number, place: number): TrackSpot & { index: number; part: number } {
    const t = this.track;
    const n = t.count;
    let i = place;
    let ahead = 0;
    for (let k = 0; ; k++) {
      const cos = Math.cos(t.heading[i]);
      const sin = Math.sin(t.heading[i]);
      const dx = x - t.x[i];
      const dy = y - t.y[i];
      const squeeze = clamp(1 - t.curve[i] * (-dx * sin + dy * cos), 0.35, 3);
      ahead = (dx * cos + dy * sin) / squeeze / t.gap;
      // The small margin matters: right on a joint, both neighbors can claim the point is just outside them.
      if ((ahead > -0.05 && ahead < 1.05) || k === 24) break;
      // Shorter jumps after a few tries stop it bouncing between two samples.
      const jump = Math.floor(ahead);
      i = (((i + (k < 12 ? clamp(jump, -400, 400) : Math.sign(jump) || 1)) % n) + n) % n;
    }
    const part = clamp(ahead, -0.1, 1.1); // slightly past a joint is fine, and keeps movement smooth
    const j = (i + 1) % n;
    const mx = t.x[i] + (t.x[j] - t.x[i]) * part;
    const my = t.y[i] + (t.y[j] - t.y[i]) * part;
    const h = t.heading[i] + wrapAngle(t.heading[j] - t.heading[i]) * part;
    return { index: i, part, along: (i + part) * t.gap, side: -(x - mx) * Math.sin(h) + (y - my) * Math.cos(h) };
  }

  sample(x: number, y: number, place: number, c: Config, out: GroundPoint): void {
    const t = this.track;
    const { index: i, part, along, side } = this.locate(x, y, place);
    const j = (i + 1) % t.count;
    const mix = (a: Float64Array) => a[i] + (a[j] - a[i]) * part;
    const h = t.heading[i] + wrapAngle(t.heading[j] - t.heading[i]) * part;
    const cos = Math.cos(h);
    const sin = Math.sin(h);
    const half = mix(t.half);
    const tilt = mix(t.tilt);
    const across = tilt * tiltLeft(side, half);
    const reach = tiltReach(side, half);
    // Where banking builds up, the edges of the road climb faster than the middle.
    const twist = ((t.tilt[j] - t.tilt[i]) / t.gap) * reach;
    const forward = (mix(t.slope) + twist) / clamp(1 - mix(t.curve) * side, 0.35, 3);

    out.place = i;
    out.height = mix(t.z) + tilt * reach;
    out.slopeX = forward * cos - across * sin;
    out.slopeY = forward * sin + across * cos;

    const s = side >= 0 ? 0 : 1;
    const off = Math.abs(side);
    const surface = c.surface;
    const pitAt = s === t.pit.side && off > half ? this.inPits(i) : -1;
    out.ripple = 1;
    out.rough = t.rough;
    out.warm = t.warm;
    out.water = this.wet ? this.wet.at(i + part, side) : 0;
    if (off <= half) {
      out.kind = ROAD;
      out.grip = 1;
      out.drag = 0;
    } else if (pitAt >= 0) {
      out.kind = PIT;
      out.grip = 1;
      out.drag = 0;
    } else if (off <= half + mix(t.curb[s])) {
      out.kind = CURB;
      out.grip = surface.curbGrip;
      out.drag = 0;
      out.ripple = 1 + surface.curbRipple * Math.sin((along * 2 * Math.PI) / 2.3);
    } else if (off >= t.gravelFrom[s][i] && off <= t.gravelTo[s][i]) {
      out.kind = GRAVEL;
      out.grip = surface.gravelGrip;
      out.drag = surface.gravelDrag;
    } else if (t.theme === 'city') {
      out.kind = PAVING;
      out.grip = surface.pavingGrip;
      out.drag = 0;
    } else if (t.theme === 'desert') {
      out.kind = SAND;
      out.grip = surface.sandGrip;
      out.drag = surface.sandDrag;
    } else {
      out.kind = GRASS;
      out.grip = surface.grassGrip;
      out.drag = surface.grassDrag;
    }
    out.gap = mix(t.wall[s]) - off;
    // Away from the wall, which is mostly square to the road but follows the wall where it widens.
    const flare = (t.wall[s][j] - t.wall[s][i]) / t.gap;
    const toMiddle = s === 0 ? -1 : 1;
    const wx = -sin * toMiddle + cos * flare;
    const wy = cos * toMiddle + sin * flare;
    const size = Math.hypot(wx, wy);
    out.wallX = wx / size;
    out.wallY = wy / size;

    // The wall between road and pits has two faces. Whichever is closer counts.
    const { pit } = t;
    if (s !== pit.side || off < half - 3) return;
    const past = this.inPits(i);
    if (past < pit.wallFrom || past > pit.wallTo) return;
    const middle = (pit.wallNear + pit.wallFar) / 2;
    const onRoad = off < middle;
    const gap = onRoad ? pit.wallNear - off : off - pit.wallFar;
    if (gap >= out.gap) return;
    const away = onRoad ? -pit.sign : pit.sign; // which way is left, seen along the road
    out.gap = gap;
    out.wallX = -sin * away;
    out.wallY = cos * away;
  }
}
