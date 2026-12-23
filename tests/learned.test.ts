/** The driver that ships with the game, held to the goals of stage 3. */
import { describe, expect, test } from 'vitest';
import { attemptLap, runUp } from '../src/ai/attempt';
import { AI_HELP, AiDriver, LEVELS } from '../src/ai/driver';
import { learnedFor } from '../src/ai/learned';
import { defaultConfig } from '../src/config';
import { Racer } from '../src/learn/racer';
import { ROAD } from '../src/sim/ground';
import { LapTimer } from '../src/sim/lapTimer';
import { Simulation } from '../src/sim/simulation';
import { buildTrack } from '../src/track/build';
import { TrackGround } from '../src/track/ground';
import { TRACKS } from '../src/tracks';

const c = defaultConfig();

describe.each(TRACKS.map((t) => t.id))('%s', (id) => {
  const track = buildTrack(TRACKS.find((t) => t.id === id)!);
  const ground = new TrackGround(track);
  const learned = learnedFor(track)!;

  test('there is a trained driver for the track as it is now', () => {
    expect(learned, 'the track changed, so run: npm run practice').not.toBeNull();
    expect(learned.snapshots[0].lap).toBe(1);
    expect(learned.laps).toBeGreaterThanOrEqual(5000);
  });

  describe('what it learned', () => {
    const [first, last] = [learned.snapshots[0], learned.snapshots[learned.snapshots.length - 1]];

    test('beats its first clean lap by at least 10%', () => {
      const before = attemptLap(ground, first.skill, c);
      const after = attemptLap(ground, last.skill, c);
      // Driven again here, not taken from the file.
      expect(before.time!).toBeCloseTo(first.time, 2);
      expect(after.time!).toBeCloseTo(last.time, 2);
      expect(after.time! / before.time!).toBeLessThan(0.9);
    });

    test('never got slower from one snapshot to the next', () => {
      learned.snapshots.forEach((s, k) => { if (k > 0) expect(s.time).toBeLessThanOrEqual(learned.snapshots[k - 1].time); });
    });

    test('drives 20 clean laps in a row at its highest level', () => {
      const driver = new AiDriver(ground, last.skill, c);
      const from = runUp(ground);
      const sim = new Simulation(c, driver.startAt(from), AI_HELP, ground);
      const timer = new LapTimer(track.length, track.sectorEnds);
      timer.begin(from * track.gap);
      const times: number[] = [];
      let clean = 0;
      for (let n = 0; n < 120 * 60 * 25 && times.length < 20; n++) {
        sim.stepWith(driver.drive(sim.car));
        if (sim.car.impact > 0) timer.spoil('Wall');
        const { along } = ground.locate(sim.car.x, sim.car.y, sim.car.place);
        for (const e of timer.update(along, sim.car.wheels.every((w) => w.surface !== ROAD))) {
          if (e.type !== 'lap') continue;
          times.push(e.time);
          if (e.counts) clean++;
        }
      }
      expect(clean).toBe(20);
      expect(Math.max(...times) - Math.min(...times)).toBeLessThan(0.1);
    });

    test('every level is clean, and faster than the one below', () => {
      const times = LEVELS.map((limit) => attemptLap(ground, last.skill, c, { limit }).time);
      expect(times).not.toContain(null);
      times.forEach((t, k) => { if (k > 0) expect(t!).toBeLessThan(times[k - 1]! - 0.5); });
    });

    test('the learning screen drives the same laps', () => {
      const racers = [first, last].map((s) => new Racer(ground, s.skill, c));
      for (let n = 0; n < 120 * 90 && racers.some((r) => r.finish === null); n++) racers.forEach((r) => r.step());
      expect(racers[0].finish!).toBeCloseTo(first.time, 2);
      expect(racers[1].finish!).toBeCloseTo(last.time, 2);
      expect(racers[1].timeAt(1700)!).toBeLessThan(racers[0].timeAt(1700)!);
    });
  });
});
