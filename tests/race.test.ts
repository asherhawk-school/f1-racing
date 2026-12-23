import { describe, expect, test } from 'vitest';
import { attemptLap } from '../src/ai/attempt';
import { LEVELS } from '../src/ai/driver';
import { raceSkillFor } from '../src/ai/learned';
import { defaultConfig } from '../src/config';
import { FIELD, PLAYER } from '../src/race/entrants';
import { Race, type RaceSetup } from '../src/race/race';
import { runRace, shuffledGrid } from '../src/race/report';
import { speedOf } from '../src/sim/car';
import { Simulation } from '../src/sim/simulation';
import { buildTrack } from '../src/track/build';
import { TrackGround } from '../src/track/ground';
import { pinewood } from '../src/tracks/pinewood';

const c = defaultConfig();
const ground = new TrackGround(buildTrack(pinewood));
const skill = raceSkillFor(ground.track)!;
const setup = (cars: number, more: Partial<RaceSetup> = {}): RaceSetup => ({ laps: 1, limit: LEVELS[2], seed: 3, grid: shuffledGrid(cars, 3), ...more });
const until = (race: Race, done: () => boolean, most = 200) => { while (!done() && race.time < most) race.step(); };

describe('the field', () => {
  test('there is a race driver for this track', () => expect(skill).not.toBeNull());

  test('twelve different drivers in six teams of two', () => {
    const all = [PLAYER, ...FIELD];
    expect(all).toHaveLength(12);
    for (const key of ['name', 'code', 'number'] as const) expect(new Set(all.map((e) => e[key])).size).toBe(12);
    const teams = new Map<string, number>();
    for (const e of all) teams.set(e.team.name, (teams.get(e.team.name) ?? 0) + 1);
    expect([...teams.values()]).toEqual([2, 2, 2, 2, 2, 2]);
  });

  test('AI cars get the same numbers as the player, and only the slide help the player also has', () => {
    const sim = new Simulation(c, { x: 0, y: 0, heading: 0 }, {}, ground);
    const race = new Race(ground, c, setup(12), skill, { slot: 11, sim, place: (s) => sim.reset(s) });
    for (const r of race.racers) {
      expect(r.sim.config).toBe(c);
      expect(r.sim.ground).toBe(ground);
      if (r !== race.me) expect(r.sim.help).toEqual({ traction: 0, brakes: false, slide: true });
    }
  });
});

describe('the start', () => {
  test('nobody moves until the lights go out, then everybody does', () => {
    const race = new Race(ground, c, setup(12), skill);
    const from = race.racers.map((r) => [r.car.x, r.car.y]);
    expect(race.racers.map((r) => r.position)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    let most = 0;
    until(race, () => { most = Math.max(most, race.lights); return race.racing; });
    expect(most).toBe(5);
    race.racers.forEach((r, k) => expect(Math.hypot(r.car.x - from[k][0], r.car.y - from[k][1])).toBeLessThan(0.05));
    until(race, () => race.time > 4);
    // Those at the back may have to tuck in behind someone first.
    const speeds = race.racers.map((r) => speedOf(r.car)).sort((a, b) => a - b);
    expect(speeds[0]).toBeGreaterThan(15);
    expect(speeds[3]).toBeGreaterThan(25);
  });
});

describe('results', () => {
  test('the same race twice gives the same result', () => {
    const job = { cars: 4, laps: 1, limit: LEVELS[2], seed: 5 };
    expect(runRace(ground, skill, c, job)).toEqual(runRace(ground, skill, c, job));
  });

  test('everyone finishes in the order they cross the line, with gaps that add up', () => {
    const race = new Race(ground, c, setup(8), skill);
    until(race, () => race.over);
    expect(race.over).toBe(true);
    const times = race.order.map((r) => r.finish!);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    race.order.forEach((r, k) => {
      expect(r.position).toBe(k + 1);
      expect(race.gapTo(r, race.order[0])).toBeCloseTo(times[k] - times[0], 6);
    });
  });
});

describe('racing', () => {
  test('one car alone starts, laps cleanly and matches its practice pace', () => {
    const race = new Race(ground, c, setup(1, { laps: 2, grid: [{ ...PLAYER, traits: { ...PLAYER.traits, pace: 0, mistakes: 0 } }] }), skill);
    until(race, () => race.over);
    expect(race.incidents).toHaveLength(0);
    // Within what a bad day and real tires cost.
    const practiced = attemptLap(ground, skill, c, { limit: LEVELS[2] }).time!;
    expect(race.racers[0].bestLap! - practiced).toBeGreaterThan(-0.3);
    expect(race.racers[0].bestLap! - practiced).toBeLessThan(2.5);
  });

  test('twelve cars race two laps with passes, everyone gets home, and at most one big crash', () => {
    const report = runRace(ground, skill, c, { cars: 12, laps: 2, limit: LEVELS[2], seed: 11 });
    expect(report.results.every((r) => r.time !== null)).toBe(true);
    expect(report.passes).toBeGreaterThan(0);
    expect(report.bigCrashes.length).toBeLessThanOrEqual(1);
  });

  test('cars drive around one that is stopped on the racing line', () => {
    const race = new Race(ground, c, setup(4), skill);
    const parked = race.racers[0];
    until(race, () => race.time > 3);
    // Park the leader on the line, out of the way of the car right behind.
    const t = ground.track;
    const i = 1700;
    const side = race.racers[1].driver!.plan.side[i];
    parked.driver = null;
    parked.controls = { steer: 0, throttle: 0, brake: 1 };
    parked.sim.reset({ x: t.x[i] - Math.sin(t.heading[i]) * side, y: t.y[i] + Math.cos(t.heading[i]) * side, heading: t.heading[i], place: i });
    until(race, () => race.racers.slice(1).every((r) => r.along > 1900 && r.along < 3000), 60);
    expect(race.racers.slice(1).every((r) => r.along > 1900)).toBe(true);
    expect(race.incidents.filter((x) => x.who.has(0) && x.speed > 1)).toHaveLength(0);
  });
});
