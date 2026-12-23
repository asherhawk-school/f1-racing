import { expect, test } from 'vitest';
import { LEVELS } from '../src/ai/driver';
import { raceSkillFor } from '../src/ai/learned';
import { defaultConfig } from '../src/config';
import { FIELD, PLAYER } from '../src/race/entrants';
import { Race } from '../src/race/race';
import type { CarState, Controls } from '../src/sim/car';
import { Simulation } from '../src/sim/simulation';
import { TrackDriver } from '../src/sim/trackDriver';
import { buildTrack } from '../src/track/build';
import { TrackGround } from '../src/track/ground';
import { pinewood } from '../src/tracks/pinewood';

// People do not drive like the AI. These start fifth of twelve, with seven faster cars behind them.
const c = defaultConfig();
const ground = new TrackGround(buildTrack(pinewood));
const SLOT = 4;

function raceWith(drive: (car: CarState) => Controls, seed: number, seconds: number): Race {
  const sim = new Simulation(c, { x: 0, y: 0, heading: 0 }, {}, ground);
  const grid = [...FIELD.slice(0, SLOT), PLAYER, ...FIELD.slice(SLOT)];
  const race = new Race(ground, c, { laps: 3, limit: LEVELS[2], seed, grid }, raceSkillFor(ground.track)!, { slot: SLOT, sim, place: (s) => sim.reset(s) });
  while (race.time < seconds) {
    race.before();
    sim.stepWith(race.racing ? drive(sim.car) : { steer: 0, throttle: 0, brake: 1 });
    race.after();
  }
  return race;
}

test('the field gets around a player who never leaves the grid', () => {
  const race = raceWith(() => ({ steer: 0, throttle: 0, brake: 0 }), 1, 30);
  expect(race.bigCrashes).toHaveLength(0);
  expect(race.me!.position).toBe(12);
  for (const r of race.racers) if (r !== race.me) expect(r.total).toBeGreaterThan(500);
});

test('the field gets past a slow player who brakes early and ignores the racing line', () => {
  const driver = new TrackDriver(ground, c, 0.55);
  const race = raceWith((car) => driver.drive(car), 2, 45);
  expect(race.bigCrashes).toHaveLength(0);
  expect(race.me!.position).toBeGreaterThan(9);
});
