/** The land around a track: rolling ground that meets the road, and where the trees stand. */
import { clamp, lerp } from '../sim/math';
import type { Track } from './build';

export interface Tree { x: number; y: number; z: number; height: number; tone: number }

export interface Bounds { x0: number; y0: number; x1: number; y1: number }

const smooth = (t: number) => t * t * (3 - 2 * t);

export function randomFrom(seed: number): () => number {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Land {
  readonly bounds: Bounds;
  private readonly px: number[] = [];
  private readonly py: number[] = [];
  private readonly pz: number[] = [];
  private readonly reach: number[] = []; // widest wall near each point

  constructor(readonly track: Track, margin = 190) {
    const t = track;
    const every = 9;
    for (let i = 0; i < t.count; i += every) {
      this.px.push(t.x[i]);
      this.py.push(t.y[i]);
      this.pz.push(t.z[i]);
      let widest = 0;
      for (let k = -every; k <= every; k++) {
        const j = (i + k + t.count) % t.count;
        widest = Math.max(widest, t.wall[0][j], t.wall[1][j]);
      }
      this.reach.push(widest);
    }
    this.bounds = {
      x0: Math.min(...this.px) - margin, x1: Math.max(...this.px) + margin,
      y0: Math.min(...this.py) - margin, y1: Math.max(...this.py) + margin,
    };
  }

  /**
   * height: natural ground level here. clear: meters outside the walls, negative
   * inside them, exact on the side the point is on.
   */
  at(x: number, y: number): { height: number; clear: number } {
    let sum = 0;
    let weight = 0;
    let best = Infinity;
    let near = 0;
    for (let k = 0; k < this.px.length; k++) {
      const d2 = (this.px[k] - x) ** 2 + (this.py[k] - y) ** 2;
      const w = 1 / (d2 * d2 + 1);
      sum += this.pz[k] * w;
      weight += w;
      if (d2 < best) { best = d2; near = k; }
    }
    const t = this.track;
    // Refine around the closest coarse point.
    let clear = Math.sqrt(best) - this.reach[near];
    if (clear < 40) {
      let bestFine = Infinity;
      let at = 0;
      for (let k = -9; k <= 9; k++) {
        const i = (near * 9 + k + t.count) % t.count;
        const d2 = (t.x[i] - x) ** 2 + (t.y[i] - y) ** 2;
        if (d2 < bestFine) { bestFine = d2; at = i; }
      }
      const side = -(x - t.x[at]) * Math.sin(t.heading[at]) + (y - t.y[at]) * Math.cos(t.heading[at]) >= 0 ? 0 : 1;
      clear = Math.sqrt(bestFine) - t.wall[side][at];
    }
    const roll = { forest: 1, city: 0.12, desert: 0.42 }[t.theme];
    const wild = 16 * Math.sin(x / 97 + 1.3) * Math.cos(y / 83) + 9 * Math.sin(x / 41 + y / 57) + 3 * Math.sin(x / 17 - y / 23);
    const away = smooth(clamp((clear - 4) / 130, 0, 1));
    return { height: sum / weight + away * roll * (wild + 12), clear };
  }
}

/** Heights of the land on a square grid, tucked under the road and its verges. */
export function landGrid(land: Land, cell: number): { nx: number; ny: number; heights: Float32Array } {
  const { x0, y0, x1, y1 } = land.bounds;
  const nx = Math.ceil((x1 - x0) / cell);
  const ny = Math.ceil((y1 - y0) / cell);
  const heights = new Float32Array((nx + 1) * (ny + 1));
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const { height, clear } = land.at(x0 + i * cell, y0 + j * cell);
      heights[j * (nx + 1) + i] = height - 1.6 * clamp((9 - clear) / 7, 0, 1);
    }
  }
  return { nx, ny, heights };
}

/** Dense near the track, where they are seen, and thinner behind. */
export function plantTrees(land: Land, seed: number, keepClear: (x: number, y: number) => boolean = () => false, density = 1): Tree[] {
  const random = randomFrom(seed);
  const trees: Tree[] = [];
  const grid = 6.2;
  const b = land.bounds;
  for (let gx = b.x0 + 4; gx < b.x1 - 4; gx += grid) {
    for (let gy = b.y0 + 4; gy < b.y1 - 4; gy += grid) {
      const x = gx + (random() - 0.5) * grid * 0.9;
      const y = gy + (random() - 0.5) * grid * 0.9;
      const chance = random();
      const size = random();
      const tone = random();
      const { height, clear } = land.at(x, y);
      if (clear < 4.5 || keepClear(x, y)) continue;
      const wanted = (clear < 28 ? 0.72 : clear < 80 ? 0.42 : 0.2) * density;
      // Natural clearings.
      const open = Math.sin(x / 61 + seed) * Math.sin(y / 47 - seed) > 0.72;
      if (chance > (open ? wanted * 0.12 : wanted)) continue;
      trees.push({ x, y, z: height - 0.3, height: lerp(9, 19, size * size * 0.6 + size * 0.4), tone });
    }
  }
  return trees;
}
