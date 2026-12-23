import { expect, test } from 'vitest';
import { defaultConfig } from '../src/config';
import { EVERY, Tape } from '../src/replay/tape';
import { speedOf } from '../src/sim/car';
import { Simulation } from '../src/sim/simulation';
import { freshTires } from '../src/sim/tires';

const c = defaultConfig();

test('a replay shows the car where it was, also between two pictures', () => {
  const sims = [new Simulation(c, { x: 0, y: 0, heading: 0.4, speed: 20 }), new Simulation(c, { x: 50, y: -9, heading: 3.1, speed: 35 })];
  sims[1].car.tires = freshTires('wet', c);
  const tape = new Tape(2);
  const truth: { x: number; y: number; heading: number; speed: number }[][] = [];
  for (let k = 0; k < 1200; k++) {
    sims.forEach((s, j) => s.stepWith({ steer: j ? 0.3 : -0.2 * Math.sin(k / 90), throttle: j ? 0.4 : 1, brake: 0 }));
    tape.record(sims.map((s) => ({ car: s.car, ...s.controls })), 0.5);
    truth.push(sims.map(({ car }) => ({ x: car.x, y: car.y, heading: car.heading, speed: speedOf(car) })));
  }
  expect(tape.seconds).toBeCloseTo(1200 / 120, 0);
  const seen = tape.cars === 2 ? sims.map(() => new Simulation(c, { x: 0, y: 0, heading: 0 }).car) : [];
  for (const time of [0, 1.234, 5.02, 8.9]) {
    const step = Math.round(time * 120);
    seen.forEach((car, j) => {
      const { throttle } = tape.read(j, time, car, c);
      const was = truth[step][j];
      expect(Math.hypot(car.x - was.x, car.y - was.y)).toBeLessThan(0.45);
      expect(Math.abs(Math.atan2(Math.sin(car.heading - was.heading), Math.cos(car.heading - was.heading)))).toBeLessThan(0.03);
      expect(Math.abs(speedOf(car) - was.speed)).toBeLessThan(1.2);
      expect(throttle).toBeCloseTo(j ? 0.4 : 1, 1);
    });
  }
  expect(seen[0].tires).toBeNull();
  expect(seen[1].tires!.kind).toBe('wet');
  expect(tape.rainAt(3)).toBe(0.5);
});

test('a very long drive drops its start instead of filling the memory', () => {
  const { car, controls } = new Simulation(c, { x: 0, y: 0, heading: 0 });
  const tape = new Tape(1);
  const minutes = 27;
  for (let k = 0; k < minutes * 60 * 120; k++) {
    if (k % EVERY === 0) car.x = k / 120; // x is the time in seconds
    tape.record([{ car, ...controls }], 0);
  }
  expect(tape.seconds).toBeGreaterThan(24 * 60);
  expect(tape.seconds).toBeLessThanOrEqual(25 * 60);
  const seen = new Simulation(c, { x: 0, y: 0, heading: 0 }).car;
  tape.read(0, tape.seconds, seen, c);
  expect(seen.x).toBeCloseTo(minutes * 60, 0);
  tape.read(0, 0, seen, c);
  expect(seen.x).toBeCloseTo(minutes * 60 - tape.seconds, 0);
});
