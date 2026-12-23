import { describe, expect, test } from 'vitest';
import { Coach } from '../src/ai/coach';
import { LEVELS } from '../src/ai/driver';
import { raceSkillFor } from '../src/ai/learned';
import { defaultConfig } from '../src/config';
import { FIELD, PLAYER } from '../src/race/entrants';
import { Race } from '../src/race/race';
import { HELP_SETS } from '../src/settings';
import { speedOf } from '../src/sim/car';
import type { RawInput } from '../src/sim/controls';
import { wrapAngle } from '../src/sim/math';
import { Simulation } from '../src/sim/simulation';
import { buildTrack } from '../src/track/build';
import { TrackGround } from '../src/track/ground';
import { trackById } from '../src/tracks';

/**
 * Somebody who has never played: holds the throttle down all the time, never
 * brakes, taps left and right toward the middle of the road a moment ahead,
 * and reacts a quarter of a second late.
 */
class Beginner {
  private readonly late: number[] = [];
  constructor(private readonly ground: TrackGround) {}

  look(sim: Simulation): RawInput {
    const { car } = sim;
    const t = this.ground.track;
    const { index } = this.ground.locate(car.x, car.y, car.place);
    const i = (index + Math.round((8 + speedOf(car) * 0.75) / t.gap)) % t.count;
    const error = wrapAngle(Math.atan2(t.y[i] - car.y, t.x[i] - car.x) - car.heading);
    this.late.push(Math.abs(error) < 0.035 ? 0 : Math.sign(error));
    const steer = this.late.length > 30 ? this.late.shift()! : 0;
    return { source: 'keys', steer, throttle: 1, brake: 0 };
  }
}

const race = (id: string, laps: number, others: number, help: boolean) => {
  const ground = new TrackGround(buildTrack(trackById(id)));
  const c = defaultConfig();
  const skill = raceSkillFor(ground.track)!;
  const { traction, brakes, slide, manual, pits } = HELP_SETS['New driver'];
  const sim = new Simulation(c, { x: 0, y: 0, heading: 0 }, { traction, brakes, slide, manual }, ground);
  const r = new Race(ground, c, { laps, limit: LEVELS[0], seed: 3, grid: [...FIELD.slice(0, others), PLAYER] }, skill, { slot: others, sim, place: (s) => sim.reset(s) });
  r.pitHelp = pits;
  const coach = new Coach(ground, skill, c);
  const person = new Beginner(ground);
  let rescues = 0;
  let still = 0;
  while (r.me!.finish === null && r.time < 130 * laps) {
    r.before();
    const raw = person.look(sim);
    sim.stepRaw(r.time < 0.25 ? { ...raw, throttle: 0, brake: 1 } : help ? coach.assist(coach.guide(raw, sim.car), sim.car) : raw);
    r.after();
    still = r.time > 3 && speedOf(sim.car) < 1.5 ? still + 1 : 0;
    // The game says "Press R" to anyone who is stuck.
    if (still > 240) { r.putBack(r.me!); rescues++; still = 0; }
  }
  return { r, rescues, ground };
};

describe('driving help for beginners', () => {
  test.each(['pinewood', 'harbor', 'redstone'])('with full help, somebody who never brakes finishes a race at %s', (id) => {
    const { r, rescues } = race(id, 3, 3, true);
    expect(r.me!.finish).not.toBeNull();
    expect(rescues).toBeLessThanOrEqual(1);
    expect(r.bigCrashes.length).toBeLessThanOrEqual(1);
  });

  test('without the help, the same person does not get round cleanly', () => {
    const { r, rescues } = race('pinewood', 1, 0, false);
    const crashed = r.incidents.length + rescues + r.me!.warnings + r.me!.penalties.length;
    expect(crashed).toBeGreaterThan(0);
  });

  test('the steering help moves the car across the road and keeps it off the grass', () => {
    const ground = new TrackGround(buildTrack(trackById('pinewood')));
    const c = defaultConfig();
    const coach = new Coach(ground, raceSkillFor(ground.track)!, c);
    const t = ground.track;
    for (const steer of [-1, 0, 1]) {
      const sim = new Simulation(c, { x: t.x[0], y: t.y[0], heading: t.heading[0], speed: 30, place: 0 }, {}, ground);
      let [most, least] = [0, 0];
      for (let n = 0; n < 120 * 60; n++) {
        sim.stepRaw(coach.assist(coach.guide({ source: 'keys', steer, throttle: 1, brake: 0 }, sim.car), sim.car));
        const { side, index } = ground.locate(sim.car.x, sim.car.y, sim.car.place);
        [most, least] = [Math.max(most, side), Math.min(least, side)];
        // The middle of the car stays on the road even with the key held down for a minute.
        expect(Math.abs(side)).toBeLessThan(t.half[index] + 0.5);
      }
      if (steer > 0) expect(most).toBeGreaterThan(3);
      if (steer < 0) expect(least).toBeLessThan(-3);
    }
  });

  test('the braking help never presses the throttle or steers for you', () => {
    const ground = new TrackGround(buildTrack(trackById('pinewood')));
    const c = defaultConfig();
    const coach = new Coach(ground, raceSkillFor(ground.track)!, c);
    const t = ground.track;
    for (let i = 0; i < t.count; i += 37) {
      for (const speed of [5, 30, 60, 90]) {
        const { car } = new Simulation(c, { x: t.x[i], y: t.y[i], heading: t.heading[i], speed, place: i }, {}, ground);
        for (const throttle of [0, 0.5, 1]) {
          const out = coach.assist({ source: 'pad', steer: 0.3, throttle, brake: 0.1 }, car);
          expect(out.steer).toBe(0.3);
          expect(out.throttle).toBeLessThanOrEqual(throttle);
          expect(out.brake).toBeGreaterThanOrEqual(0.1);
        }
      }
    }
  });
});
