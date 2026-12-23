/** Gears: automatic is what everyone races with, manual is never faster, and reverse gets you out of a corner. */
import { describe, expect, test } from 'vitest';
import { STEPS_PER_SECOND, defaultConfig } from '../src/config';
import { speedOf } from '../src/sim/car';
import { GEARS, REVERSE, autoGear, gearTop, powerShare } from '../src/sim/gears';
import { KMH } from '../src/sim/math';
import { Simulation } from '../src/sim/simulation';

const c = defaultConfig();
const press = (throttle: number, brake = 0, steer = 0) => ({ source: 'keys' as const, throttle, brake, steer });
const ready = (manual: boolean) => new Simulation(c, { x: 0, y: 0, heading: 0 }, { traction: 2, brakes: true, slide: true, manual });

function sprint(manual: boolean, shiftAt: number, seconds = 12): number {
  const sim = ready(manual);
  for (let k = 0; k < seconds * STEPS_PER_SECOND; k++) {
    if (manual && ((sim.car.wheels[2].spin + sim.car.wheels[3].spin) / 2) * c.tire.radius > gearTop(sim.car.gear, c) * shiftAt) sim.shift(1);
    sim.stepRaw(press(1));
  }
  return sim.car.x;
}

describe('gears', () => {
  test('shifting well by hand is almost as quick as the automatic, and never quicker', () => {
    const auto = sprint(false, 0);
    const good = sprint(true, 0.97);
    expect(good).toBeLessThanOrEqual(auto + 1e-6);
    expect(good).toBeGreaterThan(auto * 0.985);
    // Shifting far too early costs real distance.
    expect(sprint(true, 0.5)).toBeLessThan(good * 0.97);
  });

  test('the rev limit holds the car back in a low gear', () => {
    const sim = ready(true);
    for (let k = 0; k < 10 * STEPS_PER_SECOND; k++) sim.stepRaw(press(1));
    expect(sim.car.gear).toBe(1);
    expect(speedOf(sim.car) * KMH).toBeLessThan(c.gearbox.firstTop * 1.04);
  });

  test('power never goes above full, and every gear hands over inside the best range', () => {
    for (let rev = 0; rev < 1.2; rev += 0.01) expect(powerShare(rev, c)).toBeLessThanOrEqual(1);
    for (let g = 1; g < GEARS; g++) expect(gearTop(g, c) / gearTop(g + 1, c)).toBeGreaterThan(c.gearbox.bandFrom);
  });

  test('the automatic does not hunt between two gears', () => {
    for (let v = 5; v < 100; v += 0.5) {
      const g = autoGear(4, v, c);
      expect(autoGear(g, v, c)).toBe(g);
    }
  });

  test('a downshift that would break the engine is refused', () => {
    const sim = new Simulation(c, { x: 0, y: 0, heading: 0, speed: 80 }, { manual: true });
    const before = sim.car.gear;
    expect(before).toBeGreaterThan(5);
    for (let k = 0; k < 8; k++) sim.shift(-1);
    expect(gearTop(sim.car.gear, c)).toBeGreaterThan(80 / 1.03);
  });

  test('holding the brake at a standstill backs up slowly, and the throttle goes forward again', () => {
    const sim = ready(false);
    for (let k = 0; k < 4 * STEPS_PER_SECOND; k++) sim.stepRaw(press(0, 1));
    expect(sim.car.gear).toBe(REVERSE);
    expect(sim.car.x).toBeLessThan(-4);
    expect(speedOf(sim.car) * KMH).toBeLessThan(c.gearbox.reverseTop * 1.05);
    for (let k = 0; k < 4 * STEPS_PER_SECOND; k++) sim.stepRaw(press(1));
    expect(sim.car.gear).toBeGreaterThan(0);
    expect(sim.car.vx).toBeGreaterThan(10);
  });

  test('stopping for a moment does not pick reverse', () => {
    const sim = new Simulation(c, { x: 0, y: 0, heading: 0, speed: 20 }, {});
    let k = 0;
    while (speedOf(sim.car) > 0.3 && k++ < 2000) sim.stepRaw(press(0, 1));
    for (let j = 0; j < 0.3 * STEPS_PER_SECOND; j++) sim.stepRaw(press(0, 1));
    expect(sim.car.gear).toBe(1);
  });
});
