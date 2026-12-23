import { describe, expect, test } from 'vitest';
import { LEVELS } from '../src/ai/driver';
import { raceSkillFor, wetSkillFor } from '../src/ai/learned';
import { defaultConfig } from '../src/config';
import { POINTS, SEASON_FIELD, loadSeason, newSeason, nextRound, saveSeason, seasonOver, standings } from '../src/race/championship';
import { FIELD, PLAYER } from '../src/race/entrants';
import { Qualifying, TIMED_LAPS, gridWithoutQualifying } from '../src/race/qualifying';
import { WEATHER_KINDS } from '../src/race/weather';
import { buildTrack } from '../src/track/build';
import { TrackGround } from '../src/track/ground';
import { TRACKS, trackById } from '../src/tracks';

const memory = (): Storage => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 };
};
const codes = SEASON_FIELD.map((e) => e.code);
/** The usual order with these cars moved to the front. */
const order = (...first: string[]) => [...first, ...codes.filter((c) => !first.includes(c))];

describe('championship', () => {
  test('visits every track once, with at least one dry race', () => {
    for (let seed = 1; seed < 200; seed++) {
      const s = newSeason('Easy', 12, seed);
      expect(s.rounds.map((r) => r.track)).toEqual(TRACKS.map((t) => t.id));
      expect(s.rounds.some((r) => r.weather === 'dry')).toBe(true);
      expect(s.rounds.filter((r) => r.weather === 'wet').length).toBeLessThanOrEqual(1);
      expect(s.rounds.every((r) => WEATHER_KINDS.includes(r.weather))).toBe(true);
    }
  });

  test('points add up, and the season ends after the last race', () => {
    const s = newSeason('Easy', 12, 4);
    const [a, b] = [codes[1], codes[2]];
    for (const o of [order('YOU', a, b), order(a, 'YOU', b), order('YOU', b, a)]) {
      expect(seasonOver(s)).toBe(false);
      expect(nextRound(s)).toBe(s.rounds[s.results.length]);
      s.results.push({ order: o, fastest: null, pole: null });
    }
    expect(seasonOver(s)).toBe(true);
    expect(nextRound(s)).toBeNull();
    const table = standings(s);
    expect(table[0]).toMatchObject({ entrant: PLAYER, points: 25 + 18 + 25, wins: 2, podiums: 3, finishes: [1, 2, 1], position: 1 });
    expect(table.reduce((sum, r) => sum + r.points, 0)).toBe(3 * POINTS.reduce((x, y) => x + y, 0));
  });

  test('with equal points, more wins comes first', () => {
    const s = newSeason('Easy', 12, 4);
    const [a, b, c] = codes.slice(1);
    // a: first and tenth (26). b: third, then sixth and so on, made equal by hand below.
    s.results.push({ order: order(a, b, c), fastest: null, pole: null });
    const second = codes.filter((x) => ![a, b].includes(x));
    second.splice(5, 0, b); // sixth: 8 points, so b has 26
    second.splice(9, 0, a); // tenth: 1 point, so a has 26
    s.results.push({ order: second, fastest: null, pole: null });
    const table = standings(s);
    const [x, y] = [table.find((r) => r.entrant.code === a)!, table.find((r) => r.entrant.code === b)!];
    expect([x.points, y.points]).toEqual([26, 26]);
    expect(x.position).toBeLessThan(y.position);
  });

  test('is kept between visits, and a damaged save is ignored', () => {
    const store = memory();
    expect(loadSeason(store)).toBeNull();
    const s = newSeason('Hard', 8, 9);
    s.grid = codes;
    s.results.push({ order: order('YOU'), fastest: 'YOU', pole: null });
    saveSeason(store, s);
    expect(loadSeason(store)).toEqual(s);
    for (const bad of ['{', '{}', JSON.stringify({ ...s, rounds: [] }), JSON.stringify({ ...s, grid: ['YOU'] }), JSON.stringify({ ...s, results: [{ order: ['?'] }] })]) {
      store.setItem('f1-racing.season.v1', bad);
      expect(loadSeason(store)).toBeNull();
    }
    saveSeason(store, null);
    expect(loadSeason(store)).toBeNull();
  });
});

describe('qualifying', () => {
  test('skipping it means starting last', () => {
    const grid = gridWithoutQualifying(SEASON_FIELD, PLAYER, 3);
    expect(grid.at(-1)).toBe(PLAYER);
    expect(new Set(grid).size).toBe(SEASON_FIELD.length);
  });

  const run = (id: string, weather: 'dry' | 'wet') => {
    const ground = new TrackGround(buildTrack(trackById(id)));
    const q = new Qualifying(ground, defaultConfig(), { field: FIELD.slice(0, 4), limit: LEVELS[2], seed: 5, weather, wetSkill: wetSkillFor(ground.track) }, raceSkillFor(ground.track)!);
    while (!q.over && q.time < 420) q.step();
    return q;
  };
  test.each([['pinewood', 'dry'], ['harbor', 'dry'], ['redstone', 'wet']] as const)('everyone does two timed laps at %s in the %s, and the fastest starts first', (id, weather) => {
    const q = run(id, weather);
    expect(q.over).toBe(true);
    for (const r of q.runners) {
      expect(r.laps).toHaveLength(TIMED_LAPS);
      expect(r.best).not.toBeNull();
      expect(r.best).toBe(Math.min(...r.laps.filter((l) => l.counts).map((l) => l.time)));
      // Close to what the plan says is possible, so nobody crawled round or cut a corner.
      expect(r.best! / q.lapTime).toBeGreaterThan(0.9);
      expect(r.best! / q.lapTime).toBeLessThan(weather === 'dry' ? 1.12 : 1.5);
    }
    const times = q.order.map((r) => r.best!);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });
});
