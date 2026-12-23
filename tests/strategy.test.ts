import { describe, expect, test } from 'vitest';
import { defaultConfig } from '../src/config';
import { expectWater, options, startingTires, type Situation } from '../src/race/strategy';
import { randomFrom } from '../src/track/forest';

const c = defaultConfig();
const at = (more: Partial<Situation> = {}): Situation => ({ kind: 'medium', wear: 0, lapsLeft: 12, mustStop: true, lapTime: 62, pitLoss: 17, water: () => 0, toPits: 0.95, ...more });

describe('strategy', () => {
  test('in the dry, several different plans are within five seconds of each other', () => {
    const plans = (['soft', 'medium', 'hard'] as const).map((kind) => options(at({ kind }), c)[0]);
    const times = plans.map((p) => p.time).sort((a, b) => a - b);
    expect(times[1] - times[0]).toBeLessThan(5);
  });

  test('a needed stop is never skipped, and a pointless one is never made', () => {
    expect(options(at(), c).every((o) => o.stop !== null)).toBe(true);
    expect(options(at({ mustStop: false, lapsLeft: 4 }), c)[0].stop).toBeNull();
  });

  test('worn out tires bring the stop forward', () => {
    const fresh = options(at({ wear: 0.1 }), c)[0].when;
    const worn = options(at({ wear: 1.1 }), c)[0].when;
    expect(worn).toBeLessThan(fresh);
    expect(options(at({ wear: 1.4 }), c)[0].when).toBeLessThan(1);
  });

  test('rain calls for the right tires, and a drying road calls them back', () => {
    const rain = (level: number) => (lap: number) => Math.min(level, 0.1 + 0.3 * lap);
    expect(options(at({ mustStop: false, water: rain(0.35) }), c)[0].stop).toBe('inter');
    expect(options(at({ mustStop: false, water: rain(0.95) }), c)[0].stop).toBe('wet');
    const drying = options(at({ kind: 'inter', mustStop: false, water: (lap) => Math.max(0, 0.08 - 0.08 * lap) }), c)[0];
    expect(['soft', 'medium', 'hard']).toContain(drying.stop);
  });

  test('teams do not all start on the same tires', () => {
    const picked = new Set(Array.from({ length: 40 }, (_, k) => {
      const random = randomFrom(k);
      const taste = { soft: (random() - 0.5) * 5, medium: (random() - 0.5) * 5, hard: (random() - 0.5) * 5 };
      return startingTires(at({ taste }), c, random).kind;
    }));
    expect(picked.size).toBeGreaterThan(1);
  });

  test('expected water settles where the rain takes it', () => {
    expect(expectWater(0, 0.8, 300, c)).toBeGreaterThan(0.4);
    expect(expectWater(0.6, 0, 300, c)).toBeLessThan(0.1);
  });
});
