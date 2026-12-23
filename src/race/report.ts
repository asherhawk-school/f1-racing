/** Runs a race with nobody watching and sums it up. */
import type { Skill } from '../ai/line';
import type { Config } from '../config';
import { randomFrom } from '../track/forest';
import type { Compound } from '../sim/tires';
import type { TrackGround } from '../track/ground';
import { FIELD, PLAYER, type Entrant } from './entrants';
import { Race, type RaceSetup } from './race';

export interface Report {
  seed: number;
  cars: number;
  laps: number;
  limit: number;
  winner: string;
  /** Finishing order against starting order. */
  results: { code: string; grid: number; finish: number; time: number | null; best: number | null; rescues: number; stops: { lap: number; from: Compound; to: Compound; stood: number }[]; start: Compound; penalty: number }[];
  bigCrashes: { time: number; along: number; who: string[]; kind: string; speed: number }[];
  touches: number;
  /** Changes of order that still stood three seconds later, not counting the first ten seconds. */
  passes: number;
  /** Those that happened after the leader's first lap, when the start has settled down. */
  latePasses: number;
  /** Order at the end of each lap. */
  byLap: string[][];
}

/** A shuffled grid, the same for the same seed. */
export function shuffledGrid(cars: number, seed: number): Entrant[] {
  const grid = [PLAYER, ...FIELD.slice(0, cars - 1)];
  const random = randomFrom(seed * 7919 + 13);
  for (let i = grid.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [grid[i], grid[j]] = [grid[j], grid[i]];
  }
  return grid;
}

export function runRace(ground: TrackGround, skill: Skill, c: Config, o: { cars: number; laps: number; limit: number; seed: number } & Pick<Partial<RaceSetup>, 'weather' | 'wetSkill'>): Report {
  const race = new Race(ground, c, { laps: o.laps, limit: o.limit, seed: o.seed, weather: o.weather, wetSkill: o.wetSkill, grid: shuffledGrid(o.cars, o.seed) }, skill);
  const { racers } = race;
  const codes = racers.map((r) => r.entrant.code);
  const byLap: string[][] = [];
  let passes = 0;
  let latePasses = 0;
  let settled = racers.map((r) => r.position);
  const since: number[][] = racers.map(() => racers.map(() => 0));
  for (let n = 0; !race.over && n < 120 * 100 * (o.laps + 2); n++) {
    race.step();
    const leader = race.order[0];
    if (leader.lapsDone > byLap.length) byLap.push(race.order.map((r) => r.entrant.code));
    if (race.time < 10) { settled = racers.map((r) => r.position); continue; }
    if (n % 12) continue;
    for (const a of racers) {
      for (const b of racers) {
        if (a.id >= b.id || a.finish !== null || b.finish !== null) continue;
        const swapped = (a.position < b.position) !== (settled[a.id] < settled[b.id]);
        since[a.id][b.id] = swapped ? since[a.id][b.id] + 0.1 : 0;
        if (since[a.id][b.id] >= 3) {
          passes++;
          if (byLap.length > 0) latePasses++;
          [settled[a.id], settled[b.id]] = [settled[b.id], settled[a.id]];
          since[a.id][b.id] = 0;
        }
      }
    }
  }
  return {
    seed: o.seed, cars: o.cars, laps: o.laps, limit: o.limit, winner: race.order[0].entrant.code,
    results: race.order.map((r) => ({ code: r.entrant.code, grid: r.gridSlot + 1, finish: r.position, time: r.result, best: r.bestLap, rescues: r.rescues,
      stops: r.stops.map(({ lap, from, to, stood }) => ({ lap, from, to, stood })), start: r.stops[0]?.from ?? r.car.tires!.kind, penalty: r.penalty })),
    bigCrashes: race.bigCrashes.map((i) => ({ time: i.time, along: i.along, who: [...i.who].map((k) => codes[k]), kind: i.kind, speed: i.speed })),
    touches: race.incidents.length, passes, latePasses, byLap,
  };
}
