import { describe, expect, test } from 'vitest';
import { defaultConfig } from '../src/config';
import { COMPOUNDS, DRY_COMPOUNDS, compoundGrip, freshTires, heatGrip, lapsGoodFor, tireGrip, useTires, waterGrip, wearGrip, window } from '../src/sim/tires';

const c = defaultConfig();
const even = [15000, 15000, 15000, 15000];

describe('compounds', () => {
  test('grip on a dry road matches the plan', () => {
    const plan = { soft: 1, medium: 0.98, hard: 0.96, inter: 0.9, wet: 0.82 };
    for (const kind of COMPOUNDS) expect(compoundGrip(kind, 0, c)).toBeCloseTo(plan[kind], 6);
  });

  test('laps they are good for match the plan', () => {
    expect(COMPOUNDS.map((kind) => lapsGoodFor(kind, c))).toEqual([5, 8, 12, 10, 12]);
  });

  test('each road has its own best tire: slicks dry, intermediates damp, wets flooded', () => {
    const best = (water: number) => [...COMPOUNDS].sort((a, b) => compoundGrip(b, water, c) - compoundGrip(a, water, c))[0];
    expect(best(0)).toBe('soft');
    expect(best(0.3)).toBe('inter');
    expect(best(0.9)).toBe('wet');
    // Even the worst choice can still be driven, only much slower.
    for (const kind of COMPOUNDS) for (const water of [0, 0.3, 0.6, 1]) expect(waterGrip(kind, water, c)).toBeGreaterThan(0.35);
  });
});

describe('temperature', () => {
  test('cold tires slide and hot tires lose a little', () => {
    for (const kind of DRY_COMPOUNDS) {
      const [from, to] = window(kind, c);
      expect(heatGrip(kind, (from + to) / 2, c)).toBe(1);
      expect(heatGrip(kind, from - 50, c)).toBeLessThan(0.8);
      expect(heatGrip(kind, to + 40, c)).toBeLessThan(0.95);
    }
  });

  test('sliding heats a tire, and standing still or water cools it', () => {
    const run = (rub: number[], speed: number, water: number) => {
      const t = freshTires('medium', c);
      for (let n = 0; n < 120 * 20; n++) useTires(t, rub, () => 3500, () => water, speed, 1, 1, c, 1 / 120);
      return t.heat[0];
    };
    expect(run([40000, 40000, 40000, 40000], 50, 0)).toBeGreaterThan(run(even, 50, 0) + 10);
    expect(run(even, 50, 0.8)).toBeLessThan(run(even, 50, 0) - 10);
    expect(run([0, 0, 0, 0], 0, 0)).toBeLessThan(c.rubber.blankets);
  });

  test('overheated tires wear faster', () => {
    const wear = (heat: number) => { const t = freshTires('soft', c); t.heat.fill(heat); useTires(t, even, () => 3500, () => 0, 50, 1, 1, c, 1 / 120); return t.wear[0]; };
    expect(wear(window('soft', c)[1] + 30)).toBeGreaterThan(wear(window('soft', c)[1]) * 1.8);
  });
});

describe('wear', () => {
  test('a slow decline while the tire is good, then a quick drop', () => {
    const early = wearGrip(0, c) - wearGrip(1, c);
    const late = wearGrip(1, c) - wearGrip(1.5, c);
    expect(early).toBeLessThan(0.05);
    expect(late).toBeGreaterThan(2 * early);
  });

  test('a harder tire wears more slowly for the same work', () => {
    const wear = DRY_COMPOUNDS.map((kind) => { const t = freshTires(kind, c); useTires(t, even, () => 3500, () => 0, 50, 1, 1, c, 1 / 120); return t.wear[0]; });
    expect(wear[0]).toBeGreaterThan(wear[1]);
    expect(wear[1]).toBeGreaterThan(wear[2]);
  });

  test('a new tire at the right temperature has exactly the grip of its compound', () => {
    const t = freshTires('soft', c);
    t.heat.fill(80);
    expect(tireGrip(t, 0, 0, c)).toBe(1);
  });
});
