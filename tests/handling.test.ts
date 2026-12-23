import { describe, expect, test } from 'vitest';
import { defaultConfig } from '../src/config';
import { slideAngle, speedOf, type Help } from '../src/sim/car';
import { DEG } from '../src/sim/math';
import { Simulation } from '../src/sim/simulation';

/**
 * Fun cannot be tested, but "a keyboard player can hold a slide without
 * spinning" can. These use the default help, exactly as a new player gets it.
 */
interface Keys { steer?: number; throttle?: number; brake?: number }

function drive(kmh: number, seconds: number, keys: (t: number) => Keys, help: Partial<Help> = {}) {
  const sim = new Simulation(defaultConfig(), { x: 0, y: 0, heading: 0, speed: kmh / 3.6 }, help);
  let biggest = 0;
  for (let i = 0; i < seconds * 120; i++) {
    sim.stepRaw({ source: 'keys', steer: 0, throttle: 0, brake: 0, ...keys(i / 120) });
    biggest = Math.max(biggest, Math.abs(slideAngle(sim.car)) / DEG);
  }
  return { biggest, now: Math.abs(slideAngle(sim.car)) / DEG, kmh: speedOf(sim.car) * 3.6 };
}

describe('keyboard handling with the default help', () => {
  test.each([40, 80, 130])('holding left and throttle from %i km/h settles into a slide, not a spin', (kmh) => {
    const result = drive(kmh, 6, () => ({ steer: 1, throttle: 1 }));
    expect(result.biggest).toBeLessThan(60);
    expect(result.now).toBeGreaterThan(12);
    expect(result.now).toBeLessThan(35);
    expect(result.kmh).toBeGreaterThan(40);
  });

  test('swinging left and right under power never spins', () => {
    const result = drive(80, 10, (t) => ({ steer: Math.floor(t / 1.2) % 2 ? -1 : 1, throttle: 1 }));
    expect(result.biggest).toBeLessThan(60);
  });

  test('letting go of the steering straightens the car', () => {
    const result = drive(60, 5, (t) => ({ steer: t < 1.5 ? 1 : 0, throttle: t < 1.5 ? 1 : 0.5 }));
    expect(result.biggest).toBeGreaterThan(10);
    expect(result.now).toBeLessThan(3);
  });

  test('braking into a corner from 200 km/h does not spin', () => {
    const result = drive(200, 4, (t) => ({ steer: t > 0.5 ? 1 : 0, brake: t < 2 ? 1 : 0 }));
    expect(result.biggest).toBeLessThan(45);
  });

  test('traction control HIGH keeps the car tidy at full throttle', () => {
    const result = drive(100, 6, () => ({ steer: 1, throttle: 1 }), { traction: 2 });
    expect(result.biggest).toBeLessThan(12);
  });
});
