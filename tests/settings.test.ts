import { describe, expect, test } from 'vitest';
import { engineLoop, firingRate, LOOP_RPM } from '../src/audio/engineLoop';
import { WheelWizard, travel } from '../src/input/wheel';
import { Governor } from '../src/render/governor';
import { HELP_SETS, USUAL_KEYS, helpSetName, keyName, readSettings, usualSettings } from '../src/settings';

describe('settings', () => {
  test('a first visit gets the usual ones, and damaged ones are repaired one by one', () => {
    expect(readSettings(null)).toEqual(usualSettings());
    expect(readSettings('{oops')).toEqual(usualSettings());
    const s = readSettings(JSON.stringify({ view: 'cockpit', quality: 'ultra', volume: { all: 9, engine: 0.2 }, keys: { box: ['KeyP'], left: 'x' }, help: { traction: 7, autoBrake: true }, wheel: { id: 'w' } }));
    expect(s.view).toBe('cockpit');
    expect(s.quality).toBe('auto');
    expect(s.volume).toMatchObject({ all: 1, engine: 0.2, tires: 0.8 });
    expect(s.keys.box).toEqual(['KeyP']);
    expect(s.keys.left).toEqual(USUAL_KEYS.left);
    expect(s.help).toMatchObject({ traction: 1, autoBrake: true });
    expect(s.wheel).toBeNull();
  });

  test('what is saved comes back the same, and the old driving help is kept', () => {
    const s = usualSettings();
    s.help = { ...HELP_SETS['No help'] };
    s.wheel = { id: 'x', steer: { index: 0, from: -1, to: 1 }, throttle: { index: 2, from: 1, to: -1 }, brake: { index: 101, from: 0, to: 1 }, up: 5, down: null };
    expect(readSettings(JSON.stringify(s))).toEqual(s);
    expect(readSettings(null, '{"traction":2,"brakes":false,"slide":true}').help).toMatchObject({ traction: 2, brakes: false, slide: true });
  });

  test('every ready-made set of driving help is recognized', () => {
    for (const [name, set] of Object.entries(HELP_SETS)) expect(helpSetName(set)).toBe(name);
    expect(helpSetName({ ...HELP_SETS['No help'], slide: true })).toBeNull();
  });

  test('keys have names a person would use', () => {
    expect(['KeyA', 'ArrowLeft', 'Digit4', 'Space', 'ShiftLeft', 'Numpad3'].map(keyName)).toEqual(['A', '←', '4', 'Space', 'Shift Left', 'Num 3']);
  });
});

describe('steering wheel', () => {
  test('setup finds each control, whichever way round it reports', () => {
    const rest = { axes: [0.02, 0, 1, 0, 0, 1], pressed: -1 };
    const pad = (axes: number[], pressed = -1) => [{ id: 'Test wheel', axes, buttons: Array.from({ length: 12 }, (_, k) => ({ pressed: k === pressed, value: k === pressed ? 1 : 0, touched: false })) } as unknown as Gamepad];
    const w = new WheelWizard();
    const hold = (axes: number[], pressed = -1, frames = 40) => { for (let k = 0; k < frames; k++) w.look(pad(axes, pressed)); };
    const set = (index: number, value: number) => rest.axes.map((v, k) => (k === index ? value : v));
    hold(rest.axes);
    expect(w.words).toMatch(/Plug in/);
    hold(rest.axes, 3, 3);
    hold(rest.axes);
    hold(set(0, -0.98));
    expect(w.words).toMatch(/right/);
    hold(set(0, 0.97));
    hold(rest.axes);
    hold(set(2, -1)); // the throttle rests at 1
    hold(rest.axes);
    hold(set(5, -1));
    hold(rest.axes);
    hold(rest.axes, 5, 2);
    hold(rest.axes);
    expect(w.optional).toBe(true);
    hold(rest.axes, 4, 2);
    expect(w.done).toMatchObject({ id: 'Test wheel', steer: { index: 0, from: -0.98, to: 0.97 }, throttle: { index: 2, from: 1, to: -1 }, brake: { index: 5, from: 1, to: -1 }, up: 5, down: 4 });
    expect(travel(w.done!.throttle, 1)).toBeCloseTo(0);
    expect(travel(w.done!.throttle, 0)).toBeCloseTo(0.5);
    expect(travel(w.done!.throttle, -1)).toBe(1);
  });
});

describe('engine sound', () => {
  test('repeats at the firing rate, is never silent and never clips', () => {
    const rate = 24000;
    for (const load of [0, 1]) {
      const loop = engineLoop(rate, load);
      const peak = loop.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      expect(peak).toBeCloseTo(1, 5);
      expect(Math.sqrt(loop.reduce((s, v) => s + v * v, 0) / loop.length)).toBeGreaterThan(0.08);
      // The best match with itself comes one pulse later.
      const period = rate / firingRate(LOOP_RPM);
      const match = (lag: number) => { let s = 0; for (let k = 0; k < loop.length; k++) s += loop[k] * loop[(k + lag) % loop.length]; return s; };
      let best = 0;
      let at = 0;
      for (let lag = Math.round(period * 0.6); lag < period * 1.5; lag++) if (match(lag) > best) { best = match(lag); at = lag; }
      expect(Math.abs(at - period)).toBeLessThan(period * 0.08);
    }
  });
});

describe('automatic picture quality', () => {
  const run = (g: Governor, ms: number, seconds: number) => { let changes = 0; for (let t = 0; t < seconds; t += ms / 1000) if (g.frame(ms / 1000)) changes++; return changes; };
  test('keeps full detail while the game is smooth', () => {
    const g = new Governor();
    expect(run(g, 16.7, 60)).toBe(0);
    expect(g.scale).toBe(1);
  });
  test('draws fewer pixels when it is not, down to a limit', () => {
    const g = new Governor();
    expect(run(g, 28, 12)).toBeGreaterThan(1);
    expect(g.scale).toBeLessThan(0.9);
    run(g, 28, 120);
    expect(g.scale).toBe(0.5);
  });
  test('one long pause, such as a hidden window, changes nothing', () => {
    const g = new Governor();
    run(g, 16.7, 5);
    g.frame(8);
    expect(run(g, 16.7, 10)).toBe(0);
  });
});
