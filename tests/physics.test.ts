import { describe, expect, test } from 'vitest';
import { GRAVITY, defaultConfig } from '../src/config';
import { FL, FR, RL, RR, WHEELS, slideAngle, speedOf, type CarState, type Controls, type Help } from '../src/sim/car';
import { Simulation } from '../src/sim/simulation';
import { gripCurve } from '../src/sim/tire';

const NO_HELP: Help = { traction: 0, brakes: false, slide: false };
const ALL_HELP: Help = { traction: 2, brakes: true, slide: true };

function run(speed: number, seconds: number, controls: Controls | ((t: number) => Controls), help = NO_HELP,
  each: (car: CarState, t: number) => void = () => undefined): Simulation {
  const sim = new Simulation(defaultConfig(), { x: 0, y: 0, heading: 0, speed }, help);
  for (let i = 0; i < seconds * 120; i++) {
    sim.stepWith(typeof controls === 'function' ? controls(i / 120) : controls);
    each(sim.car, i / 120);
  }
  return sim;
}

const totalLoad = (car: CarState) => car.wheels.reduce((sum, w) => sum + w.load, 0);

describe('weight on the wheels', () => {
  const still = run(0, 0.5, { steer: 0, throttle: 0, brake: 0 }).car;

  test('adds up to the weight of the car when parked', () => {
    expect(totalLoad(still)).toBeCloseTo(800 * GRAVITY, 3);
  });

  test('moves forward under braking', () => {
    const { car } = run(30, 0.4, { steer: 0, throttle: 0, brake: 0.3 });
    const front = car.wheels[FL].load + car.wheels[FR].load;
    const stillFront = still.wheels[FL].load + still.wheels[FR].load;
    expect(front).toBeGreaterThan(stillFront + 500);
  });

  test('moves outward in a turn', () => {
    const { car } = run(30, 0.8, { steer: 0.6, throttle: 0.1, brake: 0 }); // left turn
    expect(car.wheels[FR].load).toBeGreaterThan(car.wheels[FL].load + 500);
    expect(car.wheels[RR].load).toBeGreaterThan(car.wheels[RL].load + 500);
  });

  test('downforce grows with the square of speed', () => {
    const extra = (v: number) => {
      const { car } = run(v, 1 / 120, { steer: 0, throttle: 0, brake: 0 });
      return totalLoad(car) - 800 * GRAVITY;
    };
    expect(extra(80) / extra(40)).toBeCloseTo(4, 1);
  });
});

describe('tires', () => {
  test('grip rises to a peak, then falls off', () => {
    const at = (slip: number) => gripCurve(slip, 0.8, 0.55);
    expect(at(0)).toBe(0);
    expect(at(1)).toBe(1);
    expect(at(0.5)).toBeLessThan(1);
    expect(at(2)).toBeLessThan(at(1.5));
    expect(at(50)).toBeGreaterThan(0.79);
    expect(at(50)).toBeLessThan(0.82);
  });

  test('no tire ever makes more force than its grip allows', () => {
    const c = defaultConfig();
    run(60, 5, (t) => ({ steer: Math.sin(t * 3), throttle: t % 2 < 1 ? 1 : 0, brake: t % 2 < 1 ? 0 : 1 }), NO_HELP, (car) => {
      for (const i of WHEELS) {
        const w = car.wheels[i];
        const most = c.tire.grip * (1 + c.tire.loadSensitivity) * w.load;
        expect(Math.hypot(w.forceLong, w.forceSide)).toBeLessThanOrEqual(most + 1e-6);
      }
    });
  });

  test('braking and turning share the same grip', () => {
    // Force from the front tires as a share of the weight on them.
    const front = (controls: Controls, help: Help) => {
      const { car } = run(40, 0.6, controls, help);
      const load = car.wheels[FL].load + car.wheels[FR].load;
      return {
        brake: -(car.wheels[FL].forceLong + car.wheels[FR].forceLong) / load,
        side: (car.wheels[FL].forceSide + car.wheels[FR].forceSide) / load,
      };
    };
    const abs = { ...NO_HELP, brakes: true };
    const straight = front({ steer: 0, throttle: 0, brake: 1 }, abs);
    const turning = front({ steer: 1, throttle: 0, brake: 1 }, abs);
    const locked = front({ steer: 1, throttle: 0, brake: 1 }, NO_HELP);
    const turnOnly = front({ steer: 1, throttle: 0, brake: 0 }, NO_HELP);
    expect(turning.brake).toBeLessThan(straight.brake * 0.8); // turning costs braking
    expect(locked.side).toBeLessThan(turnOnly.side * 0.5); // locking the wheels costs turning
  });
});

describe('basic good behavior', () => {
  test('brakes bring the car to a complete stop and it stays there', () => {
    const { car } = run(50, 6, { steer: 0.3, throttle: 0, brake: 1 }, ALL_HELP);
    expect(speedOf(car)).toBeLessThan(0.01);
  });

  test('left and right are mirror images', () => {
    const wiggle = (sign: number) => (t: number) => ({ steer: sign * Math.sin(t * 2), throttle: 0.5, brake: 0 });
    const left = run(20, 8, wiggle(1)).car;
    const right = run(20, 8, wiggle(-1)).car;
    expect(right.x).toBeCloseTo(left.x, 6);
    expect(right.y).toBeCloseTo(-left.y, 6);
  });

  test('wild inputs never break the numbers', () => {
    let seed = 1;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    let held: Controls = { steer: 0, throttle: 0, brake: 0 };
    run(60, 120, (t) => {
      if (Math.round(t * 120) % 20 === 0) held = { steer: random() * 2 - 1, throttle: random(), brake: random() > 0.7 ? random() : 0 };
      return held;
    }, NO_HELP, (car) => {
      expect(Number.isFinite(car.x + car.y + car.heading + car.yawRate)).toBe(true);
      expect(speedOf(car)).toBeLessThan(100);
    });
  });
});

describe('driving help', () => {
  test('brake help stops the wheels locking and stops the car sooner', () => {
    const stopDistance = (help: Help) => {
      const sim = new Simulation(defaultConfig(), { x: 0, y: 0, heading: 0, speed: 60 }, help);
      let locked = false;
      while (speedOf(sim.car) > 1) {
        sim.stepWith({ steer: 0, throttle: 0, brake: 1 });
        if (speedOf(sim.car) > 5 && sim.car.wheels[FL].spin === 0) locked = true;
      }
      return { distance: sim.car.x, locked };
    };
    const off = stopDistance(NO_HELP);
    const on = stopDistance({ ...NO_HELP, brakes: true });
    expect(off.locked).toBe(true);
    expect(on.locked).toBe(false);
    expect(on.distance).toBeLessThan(off.distance);
  });

  test('traction control launches faster than spinning the wheels', () => {
    const to100 = (traction: 0 | 2) => {
      const sim = new Simulation(defaultConfig(), { x: 0, y: 0, heading: 0 }, { ...NO_HELP, traction });
      while (speedOf(sim.car) < 100 / 3.6) sim.stepWith({ steer: 0, throttle: 1, brake: 0 });
      return sim.steps / 120;
    };
    expect(to100(2)).toBeLessThan(to100(0));
  });

  test('with all help on, flooring it mid-corner does not spin the car', () => {
    run(20, 8, { steer: 1, throttle: 1, brake: 0 }, ALL_HELP, (car) => {
      expect(Math.abs(slideAngle(car))).toBeLessThan(0.35);
    });
  });
});
