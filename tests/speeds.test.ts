import { describe, expect, test } from 'vitest';
import { measureCorner, measureFlatOut, measureTopSpeed } from '../src/sim/testDriver';

/** The table in f1-racing-plan.md. A real car, driven by steering and throttle, must land within 10%. */
describe('speeds from the plan', () => {
  test.each([
    [30, 88],
    [50, 123],
    [100, 225],
  ])('a %i m corner tops out near %i km/h', (radius, expected) => {
    const kmh = measureCorner(radius);
    expect(kmh).toBeGreaterThan(expected * 0.9);
    expect(kmh).toBeLessThan(expected * 1.1);
  });

  test('a 175 m corner is flat out', () => {
    expect(measureFlatOut(175).held).toBe(true);
  });

  test('a 100 m corner is not flat out', () => {
    expect(measureFlatOut(100).held).toBe(false);
  });

  test('top speed is close to, and not above, 347 km/h', () => {
    const kmh = measureTopSpeed();
    expect(kmh).toBeGreaterThan(347 * 0.9);
    expect(kmh).toBeLessThanOrEqual(347);
  });
});
