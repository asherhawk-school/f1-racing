/**
 * When to stop and for which tires.
 *
 * The pit wall imagines the rest of the race for every sensible choice, using
 * what it can see: how worn the tires are, how many laps are left, how wet the
 * road is and what the rain is doing. Each team weighs things a little
 * differently, and reacts when a rival stops.
 */
import type { Config } from '../config';
import { COMPOUNDS, DRY_COMPOUNDS, compoundGrip, isSlick, lapsGoodFor, wearGrip, type Compound } from '../sim/tires';

/** How much slower a lap gets when grip drops, as a share of the lap for each share of grip. Measured from the AI levels. */
const GRIP_TO_TIME = 0.55;

export interface Situation {
  kind: Compound;
  wear: number;
  /** Laps still to drive, counting the part of this lap that is left. */
  lapsLeft: number;
  /** Needs another stop before the end, by the rules. */
  mustStop: boolean;
  /** Lap time with perfect tires on a dry road, s. */
  lapTime: number;
  pitLoss: number;
  /** Expected water on the racing line for each lap to come. */
  water: (lap: number) => number;
  /** Laps to the pit entry, as a share of a lap. */
  toPits: number;
  /** Wear compared with the average driver. */
  wearing?: number;
  /** Seconds this team likes or dislikes each tire by. */
  taste?: Partial<Record<Compound, number>>;
}

export interface Option { stop: Compound | null; when: number; time: number }

/** Seconds to drive some laps on one set of tires. */
export function stint(kind: Compound, wear: number, from: number, to: number, s: Situation, c: Config): number {
  let time = 0;
  let used = wear;
  for (let at = from; at < to - 1e-6; at += 1) {
    const part = Math.min(1, to - at);
    const water = s.water(at + part / 2);
    // Rain tires on a dry road overheat, which wears them much faster.
    const cooked = !isSlick(kind) && water < 0.12 ? 1.75 : 1;
    const wears = ((s.wearing ?? 1) * cooked * part) / lapsGoodFor(kind, c);
    const grip = compoundGrip(kind, water, c) * wearGrip(used + wears / 2, c);
    time += part * s.lapTime * (1 + GRIP_TO_TIME * (1 / grip - 1));
    used += wears;
  }
  return time;
}

/** Every sensible way to drive the rest, best first. `when` is in laps from now, at the pit entry. */
export function options(s: Situation, c: Config): Option[] {
  const out: Option[] = [];
  const damp = s.water(0.5) > 0.02 || s.water(2) > 0.02 || !isSlick(s.kind);
  const kinds = damp ? COMPOUNDS : DRY_COMPOUNDS;
  const stay = stint(s.kind, s.wear, 0, s.lapsLeft, s, c);
  if (!s.mustStop) out.push({ stop: null, when: Infinity, time: stay });
  for (let when = s.toPits; when < s.lapsLeft - 0.15; when += 1) {
    const before = stint(s.kind, s.wear, 0, when, s, c);
    for (const kind of kinds) {
      let after = stint(kind, 0, when, s.lapsLeft, s, c);
      const rest = s.lapsLeft - when;
      // A long way to go on short-lived tires means one more stop later.
      if (rest > lapsGoodFor(kind, c) * 1.25) {
        for (const second of kinds) {
          for (const share of [0.4, 0.5, 0.6]) {
            const swap = when + Math.max(1, Math.round(rest * share));
            after = Math.min(after, stint(kind, 0, when, swap, s, c) + s.pitLoss + stint(second, 0, swap, s.lapsLeft, s, c));
          }
        }
      }
      out.push({ stop: kind, when, time: before + s.pitLoss + after + (s.taste?.[kind] ?? 0) });
    }
  }
  // Too late for a stop, even if the rules ask for one.
  if (!out.length) out.push({ stop: null, when: Infinity, time: stay });
  return out.sort((a, b) => a.time - b.time);
}

/** Tires to start on. Teams do not all pick the same: anything close to the best is possible. */
export function startingTires(s: Omit<Situation, 'kind' | 'wear'>, c: Config, random: () => number): { kind: Compound; plan: Option } {
  const kinds = s.water(0) > 0.02 ? COMPOUNDS : DRY_COMPOUNDS;
  const all = kinds.map((kind) => {
    const plan = options({ ...s, kind, wear: 0 }, c)[0];
    return { kind, plan, time: plan.time + (s.taste?.[kind] ?? 0) };
  }).sort((a, b) => a.time - b.time);
  const near = all.filter((o) => o.time < all[0].time + 5);
  const weights = near.map((o) => Math.exp(-(o.time - all[0].time) / 2));
  let pick = random() * weights.reduce((a, b) => a + b, 0);
  const k = weights.findIndex((w) => (pick -= w) <= 0);
  const { kind, plan } = near[Math.max(0, k)];
  return { kind, plan };
}

/** Water to expect on the line, if the rain carries on as it is now. */
export function expectWater(now: number, rain: number, seconds: number, c: Config): number {
  const { fillTime } = c.weather;
  // With cars pushing water away, the line settles below the level of the rain.
  const settles = rain * 0.72;
  if (settles > now) return now + (settles - now) * (1 - Math.exp(-seconds / (fillTime * 1.2)));
  return settles + (now - settles) * Math.exp(-seconds / 95);
}
