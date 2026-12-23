import { describe, expect, test } from 'vitest';
import { defaultConfig } from '../src/config';
import { updateAir, wakeAt, type OnTrack } from '../src/sim/air';
import { BODY, createCar, speedOf, stepCar } from '../src/sim/car';
import { collide } from '../src/sim/contact';

const c = defaultConfig();
const FLAT_OUT = { steer: 0, throttle: 1, brake: 0 };
const NO_HELP = { traction: 0, brakes: false, slide: false } as const;
const at = (along: number, side = 0, speed = 80): OnTrack => ({ car: createCar(c, along, side, 0, speed), along, side });

describe('slipstream and dirty air', () => {
  test('a car alone has normal air', () => {
    const me = at(0);
    updateAir([me], 3000, c);
    expect(me.car.air).toEqual({ drag: 1, down: 1, front: 1 });
  });

  test('the car behind gets less drag and less downforce, the car ahead gets nothing', () => {
    const lead = at(100);
    const me = at(85);
    updateAir([lead, me], 3000, c);
    expect(lead.car.air.drag).toBe(1);
    expect(me.car.air.drag).toBeLessThan(0.8);
    expect(me.car.air.down).toBeLessThan(0.87);
  });

  test('it fades with distance and to the side, and works across the start line', () => {
    expect(wakeAt(10, 0, c)).toBeGreaterThan(wakeAt(40, 0, c));
    expect(wakeAt(10, 0, c)).toBeGreaterThan(5 * wakeAt(10, 4, c));
    const lead = at(5);
    const me = at(2990);
    updateAir([lead, me], 3000, c);
    expect(me.car.air.drag).toBeLessThan(0.8);
  });

  test('following on a straight is faster than driving alone', () => {
    const follow = createCar(c, 0, 0, 0, 70);
    const alone = createCar(c, 0, 0, 0, 70);
    const lead = createCar(c, 20, 0, 0, 70);
    for (let i = 0; i < 120 * 4; i++) {
      updateAir([{ car: lead, along: lead.x, side: 0 }, { car: follow, along: follow.x, side: 0 }], 1e6, c);
      for (const car of [follow, alone, lead]) stepCar(car, FLAT_OUT, NO_HELP, c);
    }
    expect(speedOf(follow) - speedOf(alone)).toBeGreaterThan(2);
  });
});

describe('contact', () => {
  test('cars apart do not touch', () => {
    expect(collide(createCar(c, 0, 0, 0, 30), createCar(c, 0, 2.1, 0, 30), c)).toBe(0);
    expect(collide(createCar(c, 0, 0, 0, 30), createCar(c, 5.3, 0, 0, 0), c)).toBe(0);
  });

  test('running into the back pushes one car on and slows the other, and keeps the total', () => {
    const a = createCar(c, 0, 0.3, 0, 40);
    const b = createCar(c, 5, 0, 0, 30);
    const spin = (car: typeof a) => c.car.yawInertia * car.yawRate + c.car.mass * (car.x * car.vy - car.y * car.vx);
    const before = spin(a) + spin(b);
    expect(collide(a, b, c)).toBeCloseTo(10, 5);
    expect(a.vx).toBeLessThan(40);
    expect(b.vx).toBeGreaterThan(30);
    expect(a.vx + b.vx).toBeCloseTo(70, 8);
    expect(a.vy + b.vy).toBeCloseTo(0, 8);
    expect(spin(a) + spin(b)).toBeCloseTo(before, 0);
    expect(b.x - a.x).toBeGreaterThanOrEqual(BODY.front + BODY.rear - 1e-6);
  });

  test('it never adds energy, at any angle', () => {
    const energy = (car: ReturnType<typeof createCar>) => c.car.mass * speedOf(car) ** 2 + c.car.yawInertia * car.yawRate ** 2;
    for (let k = 0; k < 200; k++) {
      const a = createCar(c, 0, 0, 0, 40);
      const b = createCar(c, 4 * Math.cos(k), 1.8 * Math.sin(k), k * 0.7, 25);
      const before = energy(a) + energy(b);
      collide(a, b, c);
      expect(energy(a) + energy(b)).toBeLessThanOrEqual(before + 1e-6);
      // A corner can still be closing after one push. Keep pushing and they come apart, still without gaining energy.
      let last = Infinity;
      for (let n = 0; n < 40; n++) last = collide(a, b, c);
      expect(last).toBeLessThan(0.01);
      expect(energy(a) + energy(b)).toBeLessThanOrEqual(before + 1e-6);
    }
  });
});
