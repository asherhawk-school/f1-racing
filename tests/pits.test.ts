import { describe, expect, test } from 'vitest';
import { LEVELS } from '../src/ai/driver';
import { raceSkillFor } from '../src/ai/learned';
import { defaultConfig, type Config } from '../src/config';
import { FIELD, PLAYER } from '../src/race/entrants';
import { Race, type RaceSetup } from '../src/race/race';
import { shuffledGrid } from '../src/race/report';
import { speedOf } from '../src/sim/car';
import { Simulation } from '../src/sim/simulation';
import { buildTrack } from '../src/track/build';
import { TrackGround } from '../src/track/ground';
import { pinewood } from '../src/tracks/pinewood';

const ground = new TrackGround(buildTrack(pinewood));
const skill = raceSkillFor(ground.track)!;
const start = (c: Config, more: Partial<RaceSetup>) => new Race(ground, c, { laps: 2, limit: LEVELS[2], seed: 2, grid: [PLAYER], ...more }, skill);
/** Someone in the player's seat who only holds the wheel straight. */
const seat = (c: Config, more: Partial<RaceSetup> = {}) => {
  const sim = new Simulation(c, { x: 0, y: 0, heading: 0 }, {}, ground);
  const race = new Race(ground, c, { laps: 9, limit: LEVELS[2], seed: 2, grid: [PLAYER], ...more }, skill, { slot: 0, sim, place: (s) => sim.reset(s) });
  return { race, sim, me: race.me! };
};

describe('pit stops', () => {
  test.concurrent('a stop fits the called tires at the right box, under the limit, in 2 to 4 seconds of work', async () => {
    const c = defaultConfig();
    const race = start(c, { grid: [FIELD[0]] });
    const r = race.racers[0];
    let fastest = 0;
    let stoppedAt: number | null = null;
    while (race.time < 150 && !r.stops.length) {
      if (r.lapsDone === 0 && r.pit === null) r.call = 'hard';
      race.step();
      if (r.pit && race.lane.limited(race.lane.past(r.along), r.side)) fastest = Math.max(fastest, speedOf(r.car));
      if (r.pit?.phase === 'stopped') stoppedAt = race.lane.past(r.along);
    }
    expect(r.stops).toHaveLength(1);
    expect(r.stops[0].to).toBe('hard');
    expect(r.car.tires!.kind).toBe('hard');
    expect(Math.max(...r.car.tires!.wear)).toBeLessThan(0.01);
    expect(r.stops[0].stood).toBeGreaterThanOrEqual(c.pits.fastest);
    expect(r.stops[0].stood).toBeLessThanOrEqual(c.pits.slowest + 0.1);
    expect(fastest * 3.6).toBeLessThanOrEqual(c.pits.limit * 1.04);
    expect(Math.abs(stoppedAt! - race.lane.boxOf(0)) * ground.track.gap).toBeLessThan(2.6);
    while (r.pit) race.step();
    // Back on the road with nothing hit and no penalty.
    expect(race.incidents).toHaveLength(0);
    expect(r.penalties).toHaveLength(0);
  }, 60000);

  test.concurrent('when everyone has to stop at once, everyone does, with no big crash', async () => {
    const c = defaultConfig();
    c.rules.stopFrom = 1;
    const race = start(c, { grid: shuffledGrid(8, 4), seed: 4 });
    while (!race.over && race.time < 260) race.step();
    expect(race.racers.every((r) => r.stops.length >= 1)).toBe(true);
    expect(race.racers.flatMap((r) => r.penalties.map((p) => p.reason))).not.toContain('No tire change');
    expect(race.bigCrashes).toHaveLength(0);
  }, 90000);
});

describe('rules', () => {
  test('moving before the lights go out costs five seconds', () => {
    const { race, sim, me } = seat(defaultConfig());
    while (race.time < 1) {
      race.before();
      sim.stepWith({ steer: 0, throttle: race.time > -1 ? 1 : 0, brake: race.time > -1 ? 0 : 1 });
      race.after();
    }
    expect(me.penalties).toMatchObject([{ seconds: 5, reason: 'False start' }]);
  });

  test('waiting for the lights costs nothing', () => {
    const { race, sim, me } = seat(defaultConfig());
    while (race.time < 1) { race.before(); sim.stepWith({ steer: 0, throttle: race.time > 0 ? 1 : 0, brake: race.time > 0 ? 0 : 1 }); race.after(); }
    expect(me.penalties).toHaveLength(0);
  });

  test('leaving the road is a warning three times and a penalty after that', () => {
    const c = defaultConfig();
    const { race, sim, me } = seat(c);
    const t = ground.track;
    const put = (side: number) => { const i = 900; sim.reset({ x: t.x[i] - Math.sin(t.heading[i]) * side, y: t.y[i] + Math.cos(t.heading[i]) * side, heading: t.heading[i], place: i }); };
    const stand = (seconds: number) => { const end = race.time + seconds; while (race.time < end) { race.before(); sim.stepWith({ steer: 0, throttle: 0, brake: 1 }); race.after(); } };
    stand(8);
    for (let k = 1; k <= 4; k++) {
      put(t.half[900] + 3);
      stand(0.5);
      put(0);
      stand(2.5);
      expect(me.warnings).toBe(k);
      expect(me.penalties).toHaveLength(k > c.rules.warnings ? 1 : 0);
    }
  });

  test('a long dry race without a tire change costs 30 seconds, and penalties decide the order', () => {
    const c = defaultConfig();
    c.rules.stopFrom = 1;
    const race = start(c, { laps: 1, grid: [FIELD[3], FIELD[4]], seed: 6 });
    // The first car refuses to stop. The second is let off.
    race.racers[1].usedWet = true;
    while (!race.over && race.time < 120) { race.racers[0].call = null; race.racers[0].thought = 1e9; race.step(); }
    const refused = race.racers[0];
    if (!refused.stops.length) expect(refused.penalties.at(-1)).toMatchObject({ seconds: 30, reason: 'No tire change' });
    for (const [k, r] of race.order.entries()) if (k) expect(r.result!).toBeGreaterThanOrEqual(race.order[k - 1].result!);
  }, 60000);
});
