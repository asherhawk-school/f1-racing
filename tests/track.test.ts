import { describe, expect, test } from 'vitest';
import { defaultConfig } from '../src/config';
import { CURB, GRASS, GRAVEL, PAVING, PIT, ROAD, SAND, newPoint } from '../src/sim/ground';
import { buildTrack } from '../src/track/build';
import { TrackGround } from '../src/track/ground';
import { speedPlan } from '../src/track/pace';
import { TRACKS } from '../src/tracks';
import { pinewood } from '../src/tracks/pinewood';

const track = buildTrack(pinewood);
const ground = new TrackGround(track);
const c = defaultConfig();

const beside = (i: number, side: number) => ({
  x: track.x[i] - Math.sin(track.heading[i]) * side,
  y: track.y[i] + Math.cos(track.heading[i]) * side,
});

describe('track builder', () => {
  test('the road is one closed, smooth loop', () => {
    for (let i = 0; i < track.count; i++) {
      const j = (i + 1) % track.count;
      const step = Math.hypot(track.x[j] - track.x[i], track.y[j] - track.y[i]);
      expect(step).toBeGreaterThan(track.gap * 0.95);
      expect(step).toBeLessThan(track.gap * 1.05);
      expect(Math.abs(track.curve[j] - track.curve[i])).toBeLessThan(0.006);
      expect(Math.abs(track.slope[j] - track.slope[i])).toBeLessThan(0.003);
    }
  });

  test('corners come out close to the radius asked for', () => {
    for (const corner of track.corners) {
      expect(Math.abs(1 / track.curve[corner.apex])).toBeGreaterThan(corner.radius * 0.9);
      expect(Math.abs(1 / track.curve[corner.apex])).toBeLessThan(corner.radius * 1.15);
    }
  });

  test('corners that do not fit give a message that names them', () => {
    const corners = pinewood.corners.map((k) => (k.name === 'Stag' ? { ...k, radius: 200 } : k));
    expect(() => buildTrack({ ...pinewood, corners })).toThrow(/Stag.*overlap/);
  });

  test('changing a corner changes the shape code, building again does not', () => {
    expect(buildTrack(pinewood).shape).toBe(track.shape);
    const corners = pinewood.corners.map((k) => (k.name === 'Hollow' ? { ...k, radius: 34 } : k));
    expect(buildTrack({ ...pinewood, corners }).shape).not.toBe(track.shape);
  });
});

describe('Pinewood', () => {
  test('is hilly, but a car at full speed never leaves the ground', () => {
    expect(Math.max(...track.z) - Math.min(...track.z)).toBeGreaterThan(40);
    const v = speedPlan(track, c, 1);
    for (let i = 0; i < track.count; i++) {
      const bend = (track.slope[(i + 1) % track.count] - track.slope[(i + track.count - 1) % track.count]) / (2 * track.gap);
      expect(bend * v[i] * v[i]).toBeGreaterThan(-0.9 * 9.81);
    }
  });
});

describe('ground under the car', () => {
  const at = (i: number, side: number, place = i) => {
    const p = beside(i, side);
    const out = newPoint();
    ground.sample(p.x, p.y, place, c, out);
    return out;
  };

  test('finds the right spot, even from a poor first guess', () => {
    for (let i = 0; i < track.count; i += 37) {
      const p = beside(i, 3);
      const found = ground.locate(p.x, p.y, (i + 25) % track.count);
      const off = Math.abs(found.along - i * track.gap);
      expect(Math.min(off, track.length - off)).toBeLessThan(0.6);
      expect(found.side).toBeCloseTo(3, 1);
    }
  });

  test('distance round the lap never jumps while moving smoothly', () => {
    for (const side of [-10, 0, 10]) {
      let place = 0;
      let last = 0;
      for (let k = 1; k < (track.count - 2) * 4; k++) {
        const i = k >> 2;
        const part = (k % 4) / 4;
        const a = beside(i, side);
        const b = beside(i + 1, side);
        const found = ground.locate(a.x + (b.x - a.x) * part, a.y + (b.y - a.y) * part, place);
        place = found.index;
        if (Math.abs(found.along - last - track.gap / 4) > 0.12) expect.fail(`jump at ${last.toFixed(1)} m, side ${side}`);
        last = found.along;
      }
    }
  });

  test('goes from road to curb to grass to gravel to wall', () => {
    const hollow = track.corners.find((k) => k.name === 'Hollow')!;
    const half = track.half[hollow.apex]; // a right-hander, so gravel is on the left
    expect(at(hollow.apex, 0).kind).toBe(ROAD);
    expect(at(hollow.apex, -(half + 0.5)).kind).toBe(CURB);
    expect(at(hollow.apex, half + 2).kind).toBe(GRASS);
    expect(at(hollow.apex, half + 9).kind).toBe(GRAVEL);
    expect(at(hollow.apex, track.wall[0][hollow.apex] - 1).gap).toBeCloseTo(1, 1);
    expect(at(hollow.apex, track.wall[0][hollow.apex] + 1).gap).toBeLessThan(0);
  });

  test('the slope matches the height', () => {
    const e = 0.05;
    for (let i = 0; i < track.count; i += 53) {
      for (const side of [-9, -4, 0, 4, 9]) {
        const p = beside(i, side);
        const read = (x: number, y: number) => {
          const out = newPoint();
          ground.sample(x, y, i, c, out);
          return out;
        };
        const mid = read(p.x, p.y);
        expect(Math.abs(mid.slopeX - (read(p.x + e, p.y).height - read(p.x - e, p.y).height) / (2 * e))).toBeLessThan(0.01);
        expect(Math.abs(mid.slopeY - (read(p.x, p.y + e).height - read(p.x, p.y - e).height) / (2 * e))).toBeLessThan(0.01);
      }
    }
  });
});

describe.each(TRACKS.map((t) => t.id))('%s', (id) => {
  const t = buildTrack(TRACKS.find((k) => k.id === id)!);
  const g = new TrackGround(t);
  const spot = (i: number, side: number) => ({ x: t.x[i] - Math.sin(t.heading[i]) * side, y: t.y[i] + Math.cos(t.heading[i]) * side });
  const under = (i: number, side: number) => {
    const p = spot(i, side);
    const out = newPoint();
    g.sample(p.x, p.y, i, c, out);
    return out;
  };

  test('is a smooth loop that never runs into itself', () => {
    let closest = Infinity;
    for (let i = 0; i < t.count; i++) expect(Math.abs(t.curve[(i + 1) % t.count] - t.curve[i])).toBeLessThan(0.0065);
    for (let i = 0; i < t.count; i += 5) {
      for (const side of [0, 1] as const) {
        const p = spot(i, (side === 0 ? 1 : -1) * (t.wall[side][i] + 3));
        for (let k = 0; k < t.count; k += 5) {
          const apart = Math.min(Math.abs(k - i), t.count - Math.abs(k - i));
          if (apart < 90) continue;
          closest = Math.min(closest, Math.hypot(t.x[k] - p.x, t.y[k] - p.y) - Math.max(t.wall[0][k], t.wall[1][k]) - 3);
        }
      }
    }
    expect(closest).toBeGreaterThan(0);
  });

  test('has a pit lane you can drive into, with a wall in between and 12 boxes', () => {
    const { pit } = t;
    const at = (past: number) => (pit.from + past) % t.count;
    for (let past = 14; past < pit.span - 14; past += 7) {
      expect(under(at(past), pit.sign * pit.lane).kind).toBe(PIT);
      expect(under(at(past), pit.sign * pit.lane).gap, `lane at ${past}`).toBeGreaterThan(1.5);
    }
    const middle = at(pit.span / 2);
    const onRoad = under(middle, pit.sign * (pit.wallNear - 1));
    const inLane = under(middle, pit.sign * (pit.wallFar + 1));
    expect(onRoad.gap).toBeCloseTo(1, 1);
    expect(inLane.gap).toBeCloseTo(1, 1);
    // Each face pushes away from the wall.
    expect(onRoad.wallX * inLane.wallX + onRoad.wallY * inLane.wallY).toBeCloseTo(-1, 3);
    expect(pit.boxes.length).toBe(12);
    for (const box of pit.boxes) {
      const past = g.inPits(box);
      expect(past).toBeGreaterThan(pit.limitFrom + 20);
      expect(past).toBeLessThan(pit.limitTo - 20);
      expect(under(box, pit.sign * pit.box).gap).toBeGreaterThan(1.5);
    }
  });

  test('has the right kind of ground beside the road', () => {
    const past = (t.corners[0].from + t.count - 60) % t.count;
    const side = t.pit.side === 0 ? -1 : 1;
    expect(under(past, side * (t.half[past] + 1.6)).kind).toBe({ forest: GRASS, city: PAVING, desert: SAND }[t.theme]);
  });
});
