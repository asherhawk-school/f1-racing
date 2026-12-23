/** One practice lap, driven by the real physics. */
import type { Config } from '../config';
import { CURB, ROAD } from '../sim/ground';
import { LapTimer } from '../sim/lapTimer';
import { Simulation } from '../sim/simulation';
import { compoundGrip, freshTires, window } from '../sim/tires';
import { Wetness } from '../sim/wetness';
import type { TrackGround } from '../track/ground';
import { AI_HELP, AiDriver } from './driver';
import type { Skill } from './line';

export interface Attempt {
  /** Lap time in seconds, or null if the lap does not count. */
  time: number | null;
  why: 'clean' | 'track limits' | 'wall' | 'too slow';
  /** Where it went wrong, m. */
  at: number;
  /** Time at each checkpoint. */
  splits: number[];
}

export interface AttemptOptions {
  /** Splits of the lap to beat. The attempt is given up once it is this far behind, to save time. */
  beat?: readonly number[];
  behind?: number;
  /** Small disturbances, to check that a lap is repeatable and not a fluke. 0 to turn off. */
  shake?: number;
  limit?: number;
  /** Do not count the lap if any wheel touches grass or gravel. Track limits only need one wheel on the road. */
  onRoad?: boolean;
  /** Practice in the rain: this much water everywhere, 0 to 1, on wet tires that are warm and new. */
  water?: number;
}

/** Meters between checkpoints. */
export const SPLIT = 100;

/**
 * Practice starts well before the line, so the last corners are driven on the
 * way in and a lap cannot borrow time from the next one.
 */
export const runUp = (ground: TrackGround) => {
  const { corners, count } = ground.track;
  return (corners[corners.length - 3].to + 5) % count;
};

export function attemptLap(ground: TrackGround, skill: Skill, c: Config, options: AttemptOptions = {}): Attempt {
  const { beat, behind = 0.3, shake = 0, limit = 1, onRoad = false, water = 0 } = options;
  const { track } = ground;
  const driver = new AiDriver(ground, skill, c, limit * (water > 0 ? compoundGrip('wet', water, c) : 1));
  const from = runUp(ground);
  const start = driver.startAt(from);
  start.x += shake * 0.35 * -Math.sin(start.heading);
  start.y += shake * 0.35 * Math.cos(start.heading);
  start.speed! -= Math.abs(shake) * 0.5;
  ground.wet = null;
  if (water > 0) {
    ground.wet = new Wetness(track);
    ground.wet.fill(water);
  }
  const sim = new Simulation(c, start, AI_HELP, ground);
  const tires = water > 0 ? (sim.car.tires = freshTires('wet', c)) : null;
  const best = window('wet', c)[0] + 10;
  const timer = new LapTimer(track.length, track.sectorEnds);
  timer.begin(from * track.gap);
  const splits: number[] = [];
  const result = (why: Attempt['why'], at: number, time: number | null = null): Attempt => ({ time, why, at, splits });
  for (let n = 0; n < 120 * 200; n++) {
    const controls = driver.drive(sim.car);
    if (shake) controls.steer += 0.025 * shake * Math.sin(n * 0.031) * Math.sin(n * 0.0047 + shake);
    // Practice is about the road, so the tires stay at their best.
    if (tires) { tires.heat.fill(best); tires.wear.fill(0); }
    sim.stepWith(controls);
    const { car } = sim;
    const { along } = ground.locate(car.x, car.y, car.place);
    if (car.impact > 0) return result('wall', along);
    if (car.wheels.every((w) => w.surface !== ROAD) || (onRoad && car.wheels.some((w) => w.surface > CURB))) return result('track limits', along);
    for (const e of timer.update(along, false)) {
      if (e.type === 'lap') return result('clean', 0, e.time);
    }
    if (timer.running && timer.progress >= splits.length * SPLIT) {
      splits.push(timer.time);
      const target = beat?.[splits.length - 1];
      if (target !== undefined && timer.time > target + behind) return result('too slow', along);
    }
  }
  return result('too slow', 0);
}
