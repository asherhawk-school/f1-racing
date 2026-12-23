import { expect, test } from 'vitest';
import { defaultConfig } from '../src/config';
import { CircleWatch } from '../src/sim/circleWatch';
import { Simulation } from '../src/sim/simulation';
import { circleStart, steerCircle } from '../src/sim/testDriver';

const circle = { x: 10, y: 20, radius: 50 };

test('records the speed held on a circle after two seconds, not before', () => {
  const c = defaultConfig();
  const sim = new Simulation(c, circleStart(circle, 25));
  const watch = new CircleWatch([circle]);
  const go = (seconds: number) => {
    for (let i = 0; i < seconds * 120; i++) {
      sim.stepWith({ steer: steerCircle(sim.car, circle, c), throttle: 0.15, brake: 0 });
      watch.update(sim.car);
    }
  };
  go(1.5);
  expect(watch.current).toBe(circle);
  expect(watch.best.get(circle)).toBeUndefined();
  go(1.5);
  expect(watch.best.get(circle)).toBeGreaterThan(15);
});

test('driving straight across a circle does not count', () => {
  const sim = new Simulation(defaultConfig(), { x: 0, y: 20, heading: 0, speed: 30 });
  const watch = new CircleWatch([circle]);
  for (let i = 0; i < 5 * 120; i++) {
    sim.stepWith({ steer: 0, throttle: 0.2, brake: 0 });
    watch.update(sim.car);
    expect(watch.current).toBeNull();
  }
});
