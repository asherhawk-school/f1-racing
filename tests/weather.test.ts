import { describe, expect, test } from 'vitest';
import { defaultConfig } from '../src/config';
import { Weather } from '../src/race/weather';
import { Wetness } from '../src/sim/wetness';
import { buildTrack } from '../src/track/build';
import { pinewood } from '../src/tracks/pinewood';

const c = defaultConfig();
const track = buildTrack(pinewood);

describe('water on the road', () => {
  test('rain fills it, and it dries by itself once the rain stops', () => {
    const wet = new Wetness(track);
    for (let t = 0; t < 120; t++) wet.weather(0.8, 1, c);
    expect(wet.at(500, 0)).toBeGreaterThan(0.6);
    let seconds = 0;
    while (wet.any && seconds < 3600) { wet.weather(0, 1, c); seconds++; }
    expect(wet.any).toBe(false);
    expect(seconds).toBeGreaterThan(60);
  });

  test('cars dry the line they drive on, and only that', () => {
    const wet = new Wetness(track).fill(0.7);
    for (let lap = 0; lap < 3; lap++) for (let car = 0; car < 12; car++) for (let i = 0; i < track.count; i++) wet.drive(i, 2, track.gap, c);
    expect(wet.at(800, 2)).toBeLessThan(0.25);
    expect(wet.at(800, -4)).toBeCloseTo(0.7, 5);
  });

  test('the same rain and cars always give the same road', () => {
    const run = () => { const w = new Wetness(track); for (let t = 0; t < 60; t++) { w.weather(0.6, 0.25, c); w.drive(t * 40, 1, 10, c); } return [...w.water]; };
    expect(run()).toEqual(run());
  });
});

describe('forecasts', () => {
  test('dry races never see rain, wet ones start in it', () => {
    for (let seed = 0; seed < 50; seed++) {
      const dry = new Weather('dry', 600, seed);
      expect(dry.outlook(0, 0, 600).chance).toBe(0);
      expect(dry.rain(300)).toBe(0);
      expect(new Weather('wet', 600, seed).rain(0)).toBeGreaterThan(0.4);
    }
  });

  test('are honest: when they say 60 to 80%, it rains about that often, so they are sometimes wrong', () => {
    let said = 0;
    let sum = 0;
    let rained = 0;
    for (let seed = 0; seed < 4000; seed++) {
      const w = new Weather('mixed', 600, seed);
      const first = w.showers[0];
      if (first.from < 60) continue;
      const { chance } = w.outlook(0, first.from, first.from + 1);
      if (chance < 0.6 || chance > 0.8) continue;
      said++;
      sum += chance;
      if (first.comes) rained++;
    }
    expect(said).toBeGreaterThan(300);
    expect(Math.abs(rained / said - sum / said)).toBeLessThan(0.06);
    expect(rained).toBeLessThan(said);
  });

  test('get surer as a shower comes close', () => {
    for (let seed = 0; seed < 60; seed++) {
      const w = new Weather('mixed', 600, seed);
      const s = w.showers[0];
      const { chance } = w.outlook(s.from - 1, s.from, s.from + 1);
      if (s.comes) expect(chance).toBeGreaterThan(0.9);
    }
  });
});
