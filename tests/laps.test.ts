import { describe, expect, test } from 'vitest';
import { defaultConfig } from '../src/config';
import { speedOf, type Help } from '../src/sim/car';
import { FixedClock } from '../src/sim/clock';
import { Ghost, GhostRecorder } from '../src/sim/ghost';
import { ROAD } from '../src/sim/ground';
import { LapTimer, type LapEvent } from '../src/sim/lapTimer';
import { Simulation } from '../src/sim/simulation';
import { KeyboardHands, TrackDriver } from '../src/sim/trackDriver';
import { buildTrack } from '../src/track/build';
import { TrackGround } from '../src/track/ground';
import { planTime, speedPlan } from '../src/track/pace';
import { pinewood } from '../src/tracks/pinewood';

const track = buildTrack(pinewood);
const ground = new TrackGround(track);
const c = defaultConfig();

function lapping(effort: number, how: 'smooth' | 'keyboard', help: Partial<Help>) {
  const driver = new TrackDriver(ground, c, effort);
  const from = track.corners[track.corners.length - 1].to;
  const sim = new Simulation(c, { x: track.x[from], y: track.y[from], heading: track.heading[from], speed: driver.speedAt(from), place: from }, help, ground);
  const timer = new LapTimer(track.length, track.sectorEnds);
  const recorder = new GhostRecorder();
  const hands = new KeyboardHands();
  timer.begin(from * track.gap);
  const events: LapEvent[] = [];
  let hits = 0;
  const step = () => {
    const wanted = driver.drive(sim.car);
    if (how === 'keyboard') sim.stepRaw(hands.press(wanted, sim.controls));
    else sim.stepWith(wanted);
    if (sim.car.impact > 0) hits++;
    const spot = ground.locate(sim.car.x, sim.car.y, sim.car.place);
    const now = timer.update(spot.along, sim.car.wheels.every((w) => w.surface !== ROAD));
    if (now.some((e) => e.type === 'start')) recorder.begin();
    if (timer.running && timer.laps === 0) recorder.record(sim.car, timer.time, timer.progress);
    events.push(...now);
  };
  const laps = () => events.filter((e) => e.type === 'lap');
  return { sim, timer, recorder, step, laps, get hits() { return hits; } };
}

const NO_HELP: Help = { traction: 0, brakes: false, slide: false };

describe('driving Pinewood', () => {
  const quick = lapping(0.85, 'smooth', NO_HELP);
  while (quick.timer.laps < 2) quick.step();

  test('a smooth driver without help laps cleanly, twice the same', () => {
    const [a, b] = quick.laps();
    expect(a.counts && b.counts).toBe(true);
    expect(quick.hits).toBe(0);
    expect(Math.abs(a.time - b.time)).toBeLessThan(0.05);
    // Within a few percent of what the speed plan predicts.
    expect(a.time / planTime(track, speedPlan(track, c, 0.85))).toBeGreaterThan(0.95);
    expect(a.time / planTime(track, speedPlan(track, c, 0.85))).toBeLessThan(1.08);
  });

  test('sectors add up to the lap', () => {
    const [lap] = quick.laps();
    expect(lap.sectors).toHaveLength(3);
    expect(lap.sectors.reduce((x, y) => x + y, 0)).toBeCloseTo(lap.time, 6);
  });

  test('the ghost follows the recorded lap', () => {
    const [lap] = quick.laps();
    const ghost = new Ghost(quick.recorder.take(), lap.time);
    expect(ghost.at(lap.time + 0.1)).toBeNull();
    expect(ghost.timeAt(0.5)!).toBeLessThan(0.05);
    for (const t of [3, 20, 45]) {
      const pose = ghost.at(t)!;
      expect(ghost.timeAt(pose.progress)!).toBeCloseTo(t, 1);
      const spot = ground.locate(pose.x, pose.y, ground.nearest(pose.x, pose.y));
      expect(spot.along).toBeCloseTo(pose.progress, 0);
    }
  });

  test('a keyboard player with help on can drive a clean lap', () => {
    const run = lapping(0.75, 'keyboard', { traction: 2 });
    for (let i = 0; i < 120 * 120 && run.timer.laps < 1; i++) run.step();
    expect(run.laps()).toHaveLength(1);
    expect(run.laps()[0].counts).toBe(true);
  });

  test('lap times are the same at 30 and 144 fps', () => {
    const lapAt = (fps: number) => {
      const run = lapping(0.8, 'keyboard', { traction: 2 });
      const clock = new FixedClock();
      for (let f = 0; run.timer.laps < 1 && f < 120 * fps; f++) clock.advance((f * 1000) / fps, () => { if (run.timer.laps < 1) run.step(); });
      return run.laps()[0].time;
    };
    expect(lapAt(30)).toBe(lapAt(144));
  });
});

describe('leaving the road', () => {
  /** Aim at the scenery from the middle of the main straight. */
  const veer = (angle: number, kmh: number, seconds: number, throttle = 0) => {
    const sim = new Simulation(c, { x: track.x[150], y: track.y[150], heading: track.heading[150] + angle, speed: kmh / 3.6, place: 150 }, {}, ground);
    let hardest = 0;
    let past = -Infinity;
    for (let i = 0; i < seconds * 120; i++) {
      sim.stepWith({ steer: 0, throttle, brake: 0 });
      hardest = Math.max(hardest, sim.car.impact);
      const { index, side } = ground.locate(sim.car.x, sim.car.y, sim.car.place);
      past = Math.max(past, Math.abs(side) - track.wall[side > 0 ? 0 : 1][index]);
    }
    return { sim, hardest, past };
  };

  test.each([[0.15, 250], [0.6, 200], [1.5, 300], [-0.4, 330]])('a wall stops the car at angle %f and %i km/h', (angle, kmh) => {
    const { sim, hardest, past } = veer(angle, kmh, 6, 1);
    expect(hardest).toBeGreaterThan(1);
    expect(past).toBeLessThan(0);
    expect(Number.isFinite(sim.car.x + sim.car.yawRate)).toBe(true);
    expect(speedOf(sim.car)).toBeLessThan(kmh / 3.6 + 10);
  });

  test('a glancing hit costs less speed than a square one', () => {
    const after = (angle: number) => speedOf(veer(angle, 200, 1.5).sim.car);
    expect(after(0.12)).toBeGreaterThan(after(1.4) * 2);
  });

  test('gravel slows the car much more than road', () => {
    const hollow = track.corners.find((k) => k.name === 'Hollow')!;
    const slow = (side: number) => {
      const i = hollow.apex;
      const h = track.heading[i];
      const sim = new Simulation(c, { x: track.x[i] - Math.sin(h) * side, y: track.y[i] + Math.cos(h) * side, heading: h, speed: 15, place: i }, {}, ground);
      for (let k = 0; k < 40; k++) sim.stepWith({ steer: 0, throttle: 0, brake: 0 });
      return 15 - speedOf(sim.car);
    };
    expect(slow(track.half[hollow.apex] + 9)).toBeGreaterThan(slow(0) * 1.6);
  });
});
