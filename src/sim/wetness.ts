/**
 * Water on the road, piece by piece.
 *
 * The road is cut into short lengths and narrow lanes, each with its own
 * wetness from 0 (dry) to 1 (flooded). Rain adds water everywhere. It drains and
 * dries slowly by itself, and much faster where cars drive, so a dry line
 * appears. No randomness and no clock, so the same race gives the same road.
 */
import type { Config } from '../config';
import type { Track } from '../track/build';
import { clamp } from './math';

/** Length and width of a piece of road, about, m. */
const LONG = 10;
const WIDE = 1.1;
/** Lanes reach this far past the white lines. */
const SPILL = 2.2;

export class Wetness {
  readonly rows: number;
  readonly lanes: number;
  readonly water: Float32Array;
  private readonly from: number; // side of the first lane, m
  /** Changes whenever the water does, for whoever draws it. */
  version = 0;
  /** True while there is any water at all. */
  any = false;

  constructor(readonly track: Track) {
    this.rows = Math.round(track.length / LONG);
    const reach = Math.max(...track.half) + SPILL;
    this.lanes = Math.round((2 * reach) / WIDE);
    this.from = -reach;
    this.water = new Float32Array(this.rows * this.lanes);
  }

  private get wide(): number { return (-2 * this.from) / this.lanes; }
  /** Meters across all lanes. */
  get width(): number { return -2 * this.from; }

  fill(water: number): this {
    this.water.fill(water);
    this.any = water > 0;
    this.version++;
    return this;
  }

  /** Water at a spot: samples round the lap, and meters left of the middle. */
  at(sample: number, side: number): number {
    if (!this.any) return 0;
    const { rows, lanes, water } = this;
    const row = (((sample / this.track.count) * rows - 0.5) + rows) % rows;
    const a = Math.floor(row) % rows;
    const b = (a + 1) % rows;
    const t = row - Math.floor(row);
    const lane = clamp((side - this.from) / this.wide - 0.5, 0, lanes - 1);
    const l = Math.min(lanes - 2, Math.floor(lane));
    const u = lane - l;
    const near = water[a * lanes + l] * (1 - u) + water[a * lanes + l + 1] * u;
    const far = water[b * lanes + l] * (1 - u) + water[b * lanes + l + 1] * u;
    return near + (far - near) * t;
  }

  /** Rain from 0 to 1, over some seconds. */
  weather(rain: number, dt: number, c: Config): void {
    if (rain <= 0 && !this.any) return;
    const { water } = this;
    const w = c.weather;
    let most = 0;
    for (let k = 0; k < water.length; k++) {
      const now = water[k];
      // Harder rain leaves more water standing. Above that level it drains, below it fills.
      const next = now < rain ? now + (rain - now) * (1 - Math.exp(-dt / w.fillTime)) : now - (now - rain) * (1 - Math.exp(-dt / w.drainTime)) - (rain <= 0 ? dt / w.dryTime : 0);
      water[k] = next > 0.002 ? next : 0;
      if (water[k] > most) most = water[k];
    }
    this.any = most > 0;
    this.version++;
  }

  /** A car drives over: its tires push water off this lane. `meters` is how far it went. */
  drive(sample: number, side: number, meters: number, c: Config): void {
    if (!this.any) return;
    const { rows, lanes, water } = this;
    const row = Math.floor((sample / this.track.count) * rows) % rows;
    const long = this.track.length / rows;
    const share = 1 - Math.exp((-c.weather.lineDrying * meters) / long);
    for (let l = 0; l < lanes; l++) {
      const middle = this.from + (l + 0.5) * this.wide;
      const off = Math.abs(middle - side);
      if (off > 1.9) continue;
      water[row * lanes + l] *= 1 - share * (off < 1.2 ? 1 : 0.45);
    }
  }

  /** Average water along a line, given as the side at each sample. */
  mean(side: (sample: number) => number): number {
    if (!this.any) return 0;
    let sum = 0;
    for (let r = 0; r < this.rows; r++) {
      const i = Math.floor(((r + 0.5) / this.rows) * this.track.count);
      sum += this.at(i, side(i));
    }
    return sum / this.rows;
  }
}
