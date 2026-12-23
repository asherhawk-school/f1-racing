/**
 * What is under the car. The physics asks this for height, slope, grip and
 * walls, and does not care whether the answer comes from a flat test pad or a
 * track.
 */
import type { Config } from '../config';

export const ROAD = 0;
export const CURB = 1;
export const GRASS = 2;
export const GRAVEL = 3;
export const PIT = 4;
export const PAVING = 5;
export const SAND = 6;
export type SurfaceKind = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** Ground a car slides about on. */
export const isLoose = (kind: SurfaceKind) => kind === GRASS || kind === GRAVEL || kind === SAND;

export interface GroundPoint {
  height: number;
  /** How much the ground rises per meter along world x and y. */
  slopeX: number;
  slopeY: number;
  kind: SurfaceKind;
  /** Grip compared with dry road. */
  grip: number;
  /** Force dragging on the tire, as a share of the weight on it. */
  drag: number;
  /** Curb ridges push the wheel up and down. 1 = smooth. */
  ripple: number;
  /** Meters to the nearest wall. Negative means past it. */
  gap: number;
  /** Direction pointing away from that wall. */
  wallX: number;
  wallY: number;
  /** Water on it: 0 is dry, 1 is flooded. */
  water: number;
  /** How hard this place is on tires. */
  rough: number;
  warm: number;
  /** Where on the track this is. Pass it back next time to find the spot quickly. */
  place: number;
}

export interface Ground {
  sample(x: number, y: number, place: number, c: Config, out: GroundPoint): void;
}

export const newPoint = (): GroundPoint => ({
  height: 0, slopeX: 0, slopeY: 0, kind: ROAD, grip: 1, drag: 0, ripple: 1, gap: Infinity, wallX: 0, wallY: 0, water: 0, rough: 1, warm: 1, place: 0,
});

/** Endless flat tarmac. */
export const FLAT: Ground = {
  sample(_x, _y, _place, _c, out) {
    out.height = out.slopeX = out.slopeY = out.drag = out.wallX = out.wallY = out.water = out.place = 0;
    out.kind = ROAD;
    out.grip = out.ripple = out.rough = out.warm = 1;
    out.gap = Infinity;
  },
};
