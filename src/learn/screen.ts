/** Watch it learn: the driver's first lap next to a later one, both driven live by the same physics. */
import { learnedFor } from '../ai/learned';
import { STEP, defaultConfig } from '../config';
import { Records } from '../records';
import { CarModel } from '../render/carModel';
import { ChaseCamera } from '../render/chaseCamera';
import { fitRenderer, makeRenderer } from '../render/renderer';
import { TrackWorld } from '../render/track';
import { speedOf } from '../sim/car';
import { FixedClock } from '../sim/clock';
import { KMH, clamp } from '../sim/math';
import { buildTrack } from '../track/build';
import { TrackGround } from '../track/ground';
import { go, readRoute } from '../route';
import { TrackMap, lapText } from '../ui/timing';
import { LearningCurve } from './curve';
import { Racer } from './racer';

const config = defaultConfig(); // the numbers it practiced with, whatever the sliders say
const route = readRoute(location.hash);
const track = buildTrack(route.track);
const ground = new TrackGround(track);
const learned = learnedFor(track);
const ui = document.querySelector<HTMLElement>('#ui')!;

const leave = () => go('laps', route.track.id);
window.addEventListener('keydown', (e) => { if (e.code === 'Escape' || e.code === 'KeyV') leave(); });

function element(className: string, parent: HTMLElement, text = '', tag = 'div'): HTMLElement {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  parent.append(el);
  return el;
}

if (learned) run(learned);
else {
  const banner = element('banner', ui, 'The track has changed since the AI learned it');
  element('', banner, 'Run "npm run practice" to teach it again. Press Esc to go back', 'small');
}

function run(learned: NonNullable<ReturnType<typeof learnedFor>>): void {
  const { snapshots } = learned;
  const renderer = makeRenderer(document.querySelector<HTMLCanvasElement>('#view')!);
  const world = new TrackWorld(renderer, track, []);
  let picked = snapshots.length - 1;

  const half = (side: 'early' | 'late') => {
    const root = element(`half ${side}`, ui);
    const title = element('half-title', root);
    const time = element('half-time', root, '', 'b');
    const speed = element('half-speed', root);
    const model = new CarModel(config);
    world.scene.add(model.root);
    return { title, time, speed, model, chase: new ChaseCamera(), side };
  };
  const halves = [half('early'), half('late')];
  const drivers = () => [snapshots[0], snapshots[picked]];
  let racers: Racer[] = [];
  let doneFor = 0;

  element('divider', ui);
  const middle = element('middle', ui);
  const map = new TrackMap(middle, track);
  const gap = element('middle-gap', middle);
  const sheet = element('sheet', ui);
  const head = element('sheet-head', sheet);
  element('', head, 'Best lap time as it practiced', 'b');
  const buttons = element('sheet-buttons', head);
  const button = (text: string, key: string, what: () => void) => {
    const el = element('', buttons, '', 'button') as HTMLButtonElement;
    el.append(Object.assign(document.createElement('kbd'), { textContent: key }), ` ${text}`);
    el.addEventListener('click', () => { what(); el.blur(); });
  };

  const yours = new Records(localStorage, track.id, track.shape).load(config)?.time ?? null;
  const curve = new LearningCurve(learned, yours, choose);
  sheet.append(curve.root);

  const clock = new FixedClock();
  let paused = false;

  function start(): void {
    racers = drivers().map((d) => new Racer(ground, d.skill, config));
    drivers().forEach((d, k) => { halves[k].title.textContent = d.lap === 1 ? 'Its first lap' : `After ${d.lap.toLocaleString('en')} laps of practice`; });
    halves.forEach((h) => h.chase.snap());
    doneFor = 0;
    clock.restart();
  }

  function choose(snapshot: number): void {
    const next = clamp(snapshot, 0, snapshots.length - 1);
    curve.show(next);
    if (next === picked) return;
    picked = next;
    start();
  }

  const pause = () => { paused = !paused; clock.restart(); };
  button('Earlier', '←', () => choose(picked - 1));
  button('Later', '→', () => choose(picked + 1));
  button('Start again', 'R', start);
  button('Pause', 'P', pause);
  button('Back to driving', 'Esc', leave);
  window.addEventListener('keydown', (e) => {
    if (e.code === 'ArrowLeft') choose(picked - 1);
    else if (e.code === 'ArrowRight') choose(picked + 1);
    else if (e.code === 'KeyR') start();
    else if (e.code === 'KeyP') pause();
    else return;
    e.preventDefault();
  });

  let size = { w: 1, h: 1 };
  let under = 0; // height of the panel, which the 3D views stay above
  const resize = () => {
    const { w, h } = fitRenderer(renderer, config.graphics.megapixels);
    under = Math.min(sheet.offsetHeight, h - 100);
    size = { w, h: h - under };
    for (const { chase } of halves) {
      chase.camera.aspect = size.w / 2 / size.h;
      chase.camera.updateProjectionMatrix();
    }
  };
  new ResizeObserver(resize).observe(sheet);
  window.addEventListener('resize', resize);
  resize();
  renderer.setScissorTest(true);

  /** Seconds the first one there is ahead, measured where the one behind is now. */
  const lead = (): string => {
    const [early, late] = racers;
    const ahead = late.progress >= early.progress ? late : early;
    const behind = ahead === late ? early : late;
    const there = ahead.timeAt(behind.progress);
    if (there === null) return '';
    const seconds = behind.time - there;
    if (seconds < 0.05) return 'Side by side';
    return `${ahead === late ? 'Right' : 'Left'} car ${seconds.toFixed(1)} s ahead`;
  };

  let last = performance.now();
  let lastText = 0;
  const frame = (now: number) => {
    requestAnimationFrame(frame);
    const dt = clamp((now - last) / 1000, 0, 0.1);
    last = now;
    const blend = paused ? 1 : clock.advance(now, () => racers.forEach((r) => r.step()));
    if (!paused && racers.every((r) => r.finish !== null) && (doneFor += dt) > 5) start();

    const places = racers.map((r) => r.at(blend));
    halves.forEach(({ model, chase }, k) => {
      const { car, controls } = racers[k].sim;
      model.update(car, places[k], paused ? 0 : dt, controls.brake, world.sunAt(places[k].x, places[k].y));
      if (!paused) chase.update(car, places[k], 0, Math.max(dt, STEP), config);
    });
    halves.forEach(({ model, chase }, k) => {
      halves.forEach((h) => { h.model.root.visible = h.model === model; });
      const wide = Math.floor(size.w / 2);
      renderer.setViewport(k * wide, under, wide, size.h);
      renderer.setScissor(k * wide, under, wide, size.h);
      world.follow(model.root.position, chase.camera);
      renderer.render(world.scene, chase.camera);
    });

    if (now - lastText > 40) {
      lastText = now;
      halves.forEach(({ time, speed }, k) => {
        time.textContent = lapText(racers[k].time);
        time.classList.toggle('done', racers[k].finish !== null);
        speed.textContent = `${Math.round(speedOf(racers[k].sim.car) * KMH)} km/h`;
      });
      gap.textContent = [paused && 'Paused', lead()].filter(Boolean).join(' · ');
      map.draw(places[1], places[0]);
    }
  };
  curve.show(picked);
  start();
  requestAnimationFrame(frame);
  if (import.meta.env.DEV) Object.assign(window, { learn: { get racers() { return racers; }, renderer, world, clock, choose } });
}
