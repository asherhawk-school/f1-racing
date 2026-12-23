import { describe, expect, test } from 'vitest';
import { STEPS_PER_SECOND, defaultConfig } from '../src/config';
import { KeyTimeline } from '../src/input/keyboard';
import { speedOf } from '../src/sim/car';
import { FixedClock } from '../src/sim/clock';
import { Simulation } from '../src/sim/simulation';

/** Thirty seconds of messy keyboard driving: launch, corners, a slide, braking, overlapping keys. */
const KEYS: [ms: number, code: string, down: boolean][] = [
  [103, 'KeyW', true], [3011, 'KeyA', true], [4507, 'KeyA', false], [5003, 'KeyD', true],
  [5601, 'KeyA', true], [6209, 'KeyD', false], [7013, 'KeyA', false], [8017, 'KeyW', false],
  [8021, 'KeyS', true], [9507, 'KeyD', true], [10009, 'KeyS', false], [10111, 'KeyW', true],
  [13337, 'KeyD', false], [15013, 'KeyA', true], [15101, 'KeyA', false], [17777, 'Space', true],
  [19001, 'Space', false], [20011, 'KeyA', true], [26003, 'KeyA', false], [28001, 'KeyW', false],
];
const LENGTH_MS = 30_000;
const ORIGIN = 12_345.678; // a page has always been open for a while before driving starts

/** Drive the whole chain a player uses, delivering keys and frames at the times a browser would. */
function drive(frameTimes: number[]): Simulation & { distance: number } {
  const sim = new Simulation(defaultConfig(), { x: 0, y: 0, heading: 0 }, { traction: 0 });
  const clock = new FixedClock();
  const keys = new KeyTimeline();
  let next = 0;
  let distance = 0;
  for (const t of [...frameTimes, LENGTH_MS]) {
    while (next < KEYS.length && KEYS[next][0] <= t) {
      const [ms, code, down] = KEYS[next++];
      keys.push(ORIGIN + ms, code, down);
    }
    clock.advance(ORIGIN + t, (stepTime) => {
      sim.stepRaw(keys.sampleAt(stepTime));
      distance += speedOf(sim.car) / STEPS_PER_SECOND;
    });
  }
  return Object.assign(sim, { distance });
}

const evenFrames = (fps: number) =>
  Array.from({ length: Math.floor((LENGTH_MS / 1000) * fps) }, (_, i) => (i * 1000) / fps);

describe('the same inputs always give the same drive', () => {
  const at30 = drive(evenFrames(30));

  test('the drive really goes somewhere', () => {
    expect(at30.steps).toBe((LENGTH_MS / 1000) * STEPS_PER_SECOND);
    expect(at30.distance).toBeGreaterThan(200);
  });

  test.each([60, 120, 144, 240])('30 fps and %i fps match exactly', (fps) => {
    const other = drive(evenFrames(fps));
    expect(other.steps).toBe(at30.steps);
    expect(other.car).toEqual(at30.car);
  });

  test('a stuttering frame rate matches exactly', () => {
    const frames: number[] = [0];
    for (let i = 1; frames[frames.length - 1] < LENGTH_MS - 200; i++) {
      frames.push(frames[frames.length - 1] + 4 + ((i * 7919) % 97));
    }
    expect(drive(frames).car).toEqual(at30.car);
  });

  test('a long pause does not make the car jump ahead', () => {
    const clock = new FixedClock();
    let steps = 0;
    clock.advance(0, () => steps++);
    clock.advance(100, () => steps++);
    const before = steps;
    clock.advance(60_000, () => steps++);
    expect(steps - before).toBeLessThanOrEqual(1);
  });
});
