import { describe, expect, test } from 'vitest';
import { attemptLap } from '../src/ai/attempt';
import { makePlan, markerCount, smoothestLine, spread } from '../src/ai/line';
import { beginner, practice, type DriveAll } from '../src/ai/practice';
import { defaultConfig } from '../src/config';
import { buildTrack } from '../src/track/build';
import { TrackGround } from '../src/track/ground';
import { pinewood } from '../src/tracks/pinewood';

const c = defaultConfig();
const track = buildTrack(pinewood);
const ground = new TrackGround(track);

describe('the line', () => {
  test('spreading markers keeps a constant constant and joins up at the start line', () => {
    expect(spread(new Array(10).fill(0.3), 100).every((v) => Math.abs(v - 0.3) < 1e-12)).toBe(true);
    const bump = spread([1, 0, 0, 0, 0, 0, 0, 0, 0, 0], 1000);
    expect(bump[999]).toBeCloseTo(bump[1], 6);
  });

  test('the smoothest line stays on the road and has gentler corners than the middle', () => {
    const n = markerCount(track);
    const all = (v: number) => new Array<number>(n).fill(v);
    const bends = (line: number[]) => {
      const { curve } = makePlan(track, { line, corner: all(0.7), brake: all(0.6), drive: all(0.4) }, c);
      return track.corners.map(({ from, to }) => Math.max(...curve.slice(from - 30, to + 30).map(Math.abs)));
    };
    const line = smoothestLine(track);
    expect(Math.max(...line.map(Math.abs))).toBeLessThanOrEqual(0.9);
    const middle = bends(all(0));
    bends(line).forEach((bend, k) => expect(bend, track.corners[k].name).toBeLessThan(middle[k] * 0.9));
  });
});

describe('practicing', () => {
  test('a lap that leaves the track does not count', () => {
    const lap = attemptLap(ground, beginner(track), c, { limit: 1.6 });
    expect(['track limits', 'wall']).toContain(lap.why);
    expect(lap.time).toBeNull();
  });

  test('a lap that falls behind is given up early', () => {
    const full = attemptLap(ground, beginner(track), c);
    const slow = attemptLap(ground, beginner(track, 0.6), c, { beat: full.splits });
    expect(slow.why).toBe('too slow');
    expect(slow.splits.length).toBeLessThan(full.splits.length / 2);
  });

  test('gets faster, and the same seed always teaches the same driver', async () => {
    const drive: DriveAll = async (jobs) => jobs.map((job) => attemptLap(ground, job.skill, c, job.options));
    const run = (seed: number) => practice({ track, seed, laps: 12, round: 6, drive });
    const [a, b] = [await run(5), await run(5)];
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.history[a.history.length - 1][1]).toBeLessThan(a.history[0][1]);
  });
});
