import { describe, expect, test } from 'vitest';
import { defaultConfig } from '../src/config';
import { Ghost, type GhostData } from '../src/sim/ghost';
import { LapTimer, type LapEvent } from '../src/sim/lapTimer';
import { Records, tuningName, type BestLap } from '../src/records';

/** A 1000 m loop driven at a steady speed. */
function roll(timer: LapTimer, from: number, metersPerStep: number, steps: number, off: (i: number) => boolean = () => false) {
  const events: LapEvent[] = [];
  let at = from;
  for (let i = 0; i < steps; i++) {
    at = (((at + metersPerStep) % 1000) + 1000) % 1000;
    events.push(...timer.update(at, off(i)));
  }
  return { events, at };
}
const kinds = (events: LapEvent[]) => events.map((e) => e.type).join(' ');

describe('lap timer', () => {
  test('starts at the line, not before, and times to a fraction of a step', () => {
    const timer = new LapTimer(1000, [300, 700]);
    timer.begin(900.25);
    const { events } = roll(timer, 900.25, 0.4, 2800);
    expect(kinds(events)).toBe('start sector sector sector lap');
    const lap = events[4] as Extract<LapEvent, { type: 'lap' }>;
    expect(lap.time).toBeCloseTo(1000 / 0.4 / 120, 9); // 2500 steps exactly
    expect(lap.sectors[0]).toBeCloseTo(300 / 0.4 / 120, 9);
    expect(lap.counts).toBe(true);
  });

  test('leaving the track spoils this lap but not the next one', () => {
    const timer = new LapTimer(1000, [300, 700]);
    timer.begin(990);
    const { events } = roll(timer, 990, 1, 2100, (i) => i > 400 && i < 420);
    expect(events.filter((e) => e.type === 'spoiled')).toHaveLength(1);
    expect(events.filter((e) => e.type === 'lap').map((e) => e.counts)).toEqual([false, true]);
  });

  test('driving back and forth over the line does not make a lap', () => {
    const timer = new LapTimer(1000, [300, 700]);
    timer.begin(990);
    let at = 990;
    const all: LapEvent[] = [];
    for (const direction of [1, -1, 1, -1, 1]) {
      const r = roll(timer, at, direction, 40);
      at = r.at;
      all.push(...r.events);
    }
    expect(all.filter((e) => e.type === 'lap')).toHaveLength(0);
    expect(all.filter((e) => e.type === 'start')).toHaveLength(1);
  });

  test('a reset spoils the lap, and the next lap counts again', () => {
    const timer = new LapTimer(1000, [300, 700]);
    timer.begin(990);
    const a = roll(timer, 990, 1, 510);
    expect(kinds(timer.moved(480))).toBe('spoiled');
    const b = roll(timer, 480, 1, 1600);
    expect([...a.events, ...b.events].filter((e) => e.type === 'lap').map((e) => e.counts)).toEqual([false, true]);
  });
});

class FakeStore implements Storage {
  private map = new Map<string, string>();
  full = false;
  get length() { return this.map.size; }
  clear() { this.map.clear(); }
  getItem(k: string) { return this.map.get(k) ?? null; }
  key(i: number) { return [...this.map.keys()][i] ?? null; }
  removeItem(k: string) { this.map.delete(k); }
  setItem(k: string, v: string) { if (this.full) throw new Error('full'); this.map.set(k, v); }
}

const data: GhostData = { first: 0.004, x: [0, 1, 2], y: [0, 0, 0], heading: [0, 0, 0], steer: [0, 0, 0], progress: [0, 10, 20] };
const lap = (time: number): BestLap => ({ time, sectors: [time / 3, time / 3, time / 3], ghost: data });

describe('best lap storage', () => {
  test('survives a visit', () => {
    const store = new FakeStore();
    const c = defaultConfig();
    expect(new Records(store, 'pinewood', 'abc').save(c, lap(70))).toBe(true);
    expect(new Records(store, 'pinewood', 'abc').load(c)?.time).toBe(70);
  });

  test('a changed track or changed car has its own record', () => {
    const store = new FakeStore();
    const c = defaultConfig();
    new Records(store, 'pinewood', 'abc').save(c, lap(70));
    expect(new Records(store, 'pinewood', 'xyz').load(c)).toBeNull();
    const strong = defaultConfig();
    strong.car.power *= 1.2;
    expect(new Records(store, 'pinewood', 'abc').load(strong)).toBeNull();
    const camera = defaultConfig();
    camera.camera.distance += 2;
    expect(tuningName(camera)).toBe('standard');
  });

  test('old experiments are dropped, the standard record never is', () => {
    const store = new FakeStore();
    const records = new Records(store, 'pinewood', 'abc');
    records.save(defaultConfig(), lap(70));
    for (let i = 1; i <= 20; i++) {
      const c = defaultConfig();
      c.car.power += i * 1000;
      records.save(c, lap(60));
    }
    expect(store.length).toBeLessThanOrEqual(7);
    expect(records.load(defaultConfig())?.time).toBe(70);
  });

  test('damaged or missing storage never breaks the game', () => {
    const store = new FakeStore();
    const c = defaultConfig();
    const records = new Records(store, 'pinewood', 'abc');
    records.save(c, lap(70));
    store.setItem(store.key(0)!, '{"time": 12');
    expect(records.load(c)).toBeNull();
    store.full = true;
    expect(records.save(c, lap(69))).toBe(false);
  });

  test('a ghost with too little data is ignored', () => {
    expect(new Ghost({ ...data, x: [0], progress: [0] }, 70).at(0)).toBeNull();
  });
});
