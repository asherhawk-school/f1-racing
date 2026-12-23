/**
 * What the tires are made of and what state they are in.
 *
 * Each wheel has a temperature and an amount of wear. Sliding heats and wears a
 * tire, and air, road and water cool it. Too cold or too hot costs grip, worn
 * out costs a lot of it, and water on the road suits some tires and not others.
 * Every car uses the same tires by the same rules.
 */
import type { Config } from '../config';
import { clamp } from './math';

export const COMPOUNDS = ['soft', 'medium', 'hard', 'inter', 'wet'] as const;
export type Compound = (typeof COMPOUNDS)[number];
export const DRY_COMPOUNDS: readonly Compound[] = ['soft', 'medium', 'hard'];
export const isSlick = (kind: Compound) => kind !== 'inter' && kind !== 'wet';

export const TIRE_NAMES: Record<Compound, string> = { soft: 'Soft', medium: 'Medium', hard: 'Hard', inter: 'Intermediate', wet: 'Wet' };
export const TIRE_LETTERS: Record<Compound, string> = { soft: 'S', medium: 'M', hard: 'H', inter: 'I', wet: 'W' };
export const TIRE_COLORS: Record<Compound, string> = { soft: '#ff4b41', medium: '#ffd23a', hard: '#f1eee6', inter: '#3ccf5e', wet: '#4a90e8' };

export interface Tires {
  kind: Compound;
  /** Temperature of each tire, °C. */
  heat: [number, number, number, number];
  /** How used up each tire is. 1 is as far as it is good for. */
  wear: [number, number, number, number];
}

/** Sets the scale of wear, per joule, so that a medium tire does its laps at a good pace on an average track. */
const WEAR = 0.56e-6;
/** Rain tires are made of softer rubber. The road is slower in the rain, so they still do their laps. */
const RAIN_RUBBER = 1.6;

type PerKind = Record<Compound, number>;
const baseGrip = (c: Config): PerKind => ({ soft: c.compounds.softGrip, medium: c.compounds.mediumGrip, hard: c.compounds.hardGrip, inter: c.compounds.interGrip, wet: c.compounds.wetGrip });
const life = (c: Config): PerKind => ({ soft: c.compounds.softLaps, medium: c.compounds.mediumLaps, hard: c.compounds.hardLaps, inter: c.compounds.interLaps, wet: c.compounds.wetLaps });
const coolest = (c: Config): PerKind => ({ soft: c.compounds.softFrom, medium: c.compounds.mediumFrom, hard: c.compounds.hardFrom, inter: c.compounds.interFrom, wet: c.compounds.wetFrom });

export const lapsGoodFor = (kind: Compound, c: Config) => life(c)[kind];
/** The temperatures a tire works best between, °C. */
export const window = (kind: Compound, c: Config): [number, number] => {
  const from = coolest(c)[kind];
  return [from, from + c.compounds.window];
};

export function freshTires(kind: Compound, c: Config): Tires {
  const warm = isSlick(kind) ? c.rubber.blankets : Math.min(c.rubber.blankets, coolest(c)[kind] + 5);
  return { kind, heat: [warm, warm, warm, warm], wear: [0, 0, 0, 0] };
}

/** Share of grip left at a temperature. */
export function heatGrip(kind: Compound, heat: number, c: Config): number {
  const [from, to] = window(kind, c);
  if (heat < from) return 1 - c.rubber.coldLoss * clamp((from - heat) / 50, 0, 1);
  if (heat > to) return 1 - c.rubber.hotLoss * clamp((heat - to) / 40, 0, 1);
  return 1;
}

/** Share of grip left on a worn tire: a slow decline while it is good, then it drops quickly. */
export function wearGrip(wear: number, c: Config): number {
  const past = Math.max(0, wear - 1);
  return Math.max(0.55, 1 - c.rubber.wearLoss * Math.min(wear, 1) - c.rubber.cliff * past - 2 * c.rubber.cliff * past * past);
}

/** Share of dry grip left on a road with this much water: 0 is dry, 1 is flooded. */
export function waterGrip(kind: Compound, water: number, c: Config): number {
  if (water <= 0) return 1;
  if (kind === 'inter') return 1 - c.rubber.interWater * Math.max(0, water - 0.25);
  if (kind === 'wet') return 1 - c.rubber.wetWater * Math.max(0, water - 0.4);
  return 1 / (1 + c.rubber.slickWater * water * Math.sqrt(water));
}

/** Everything together, compared with a new soft tire at its best on a dry road. */
export const compoundGrip = (kind: Compound, water: number, c: Config) => baseGrip(c)[kind] * waterGrip(kind, water, c);

export const tireGrip = (t: Tires, i: number, water: number, c: Config) =>
  compoundGrip(t.kind, water, c) * heatGrip(t.kind, t.heat[i], c) * wearGrip(t.wear[i], c);

/**
 * One step of heating and wearing. `rub` is the power each tire turns into
 * heat by sliding, in watts. `rough` is how fast this track wears tires, and `warm` how much it heats them.
 */
export function useTires(t: Tires, rub: ArrayLike<number>, load: (i: number) => number, water: (i: number) => number, speed: number, rough: number, warm: number, c: Config, dt: number): void {
  const r = c.rubber;
  const [, to] = window(t.kind, c);
  const mean = (rub[0] + rub[1] + rub[2] + rub[3]) / 4;
  const laps = life(c)[t.kind] / (isSlick(t.kind) ? 1 : RAIN_RUBBER);
  for (let i = 0; i < 4; i++) {
    const work = 0.25 * rub[i] + 0.75 * mean; // the car is set up so that no tire does all the work
    const wet = water(i);
    const heating = ((work * r.slideHeat + load(i) * speed * r.rollHeat) * warm) / 1000;
    const cooling = (t.heat[i] - r.airHeat) * (r.cooling + r.windCooling * speed + r.waterCooling * wet);
    t.heat[i] = clamp(t.heat[i] + (heating - cooling) * dt, r.airHeat, 220);
    const hot = 1 + r.hotWear * clamp((t.heat[i] - to) / 30, 0, 2);
    // Water carries the rubber dust away gently: a wet road is easier on tires.
    t.wear[i] += (((work + r.loadWear * load(i) * speed) * WEAR * r.wear * rough * hot * (1 - 0.35 * Math.min(1, wet * 2))) / laps) * dt;
  }
}

/** The worst axle decides how fast a car can go. */
export function carGrip(t: Tires, water: number, c: Config): number {
  const at = (i: number) => tireGrip(t, i, water, c);
  return Math.min(at(0) + at(1), at(2) + at(3)) / 2;
}

export const worstWear = (t: Tires) => Math.max(...t.wear);
export const meanWear = (t: Tires) => (t.wear[0] + t.wear[1] + t.wear[2] + t.wear[3]) / 4;
