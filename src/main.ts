import './style.css';
import * as THREE from 'three';
import { Squeal } from './audio/squeal';
import { STEP } from './config';
import { GamepadInput, type PadButton } from './input/gamepad';
import { KeyTimeline } from './input/keyboard';
import { CIRCLES, START } from './pad';
import { CarModel } from './render/carModel';
import { ChaseCamera } from './render/chaseCamera';
import { PadScene } from './render/pad';
import { SkidMarks, Smoke, slideLevel } from './render/tireMarks';
import { FL, FR, RL, RR, WHEELS, type Controls, type Help, type TractionLevel } from './sim/car';
import { CircleWatch } from './sim/circleWatch';
import { FixedClock } from './sim/clock';
import { IDLE, type RawInput } from './sim/controls';
import { clamp, lerp } from './sim/math';
import { Simulation } from './sim/simulation';
import { CircleDriver, circleStart, formulaCornerSpeed } from './sim/testDriver';
import { DevMenu, loadConfig } from './ui/devMenu';
import { LiveGraphs } from './ui/graphs';
import { Hud } from './ui/hud';

const config = loadConfig();
const sim = new Simulation(config, START);
const clock = new FixedClock();
const keys = new KeyTimeline();
const pad = new GamepadInput();
let watch = new CircleWatch(CIRCLES);

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const ui = document.querySelector<HTMLElement>('#ui')!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.92;

const world = new PadScene(renderer);
const model = new CarModel(config);
const chase = new ChaseCamera();
const marks = new SkidMarks();
const smoke = new Smoke();
world.scene.add(model.root, marks.mesh, smoke.points);

const hud = new Hud(ui);
const graphs = new LiveGraphs(ui);
const squeal = new Squeal();

// --- Test driver ---
interface Test { label: string; drive: () => Controls; done?: () => boolean; result?: () => string }
let test: Test | null = null;
let playerHelp: Help | null = null;

function startTest(next: Test, from: Parameters<Simulation['reset']>[0]): void {
  playerHelp ??= { ...sim.help };
  Object.assign(sim.help, { traction: 0, brakes: false, slide: false });
  watch = new CircleWatch(CIRCLES);
  placeCar(from);
  test = next;
}

function endTest(): void {
  if (!test) return;
  test = null;
  if (playerHelp) Object.assign(sim.help, playerHelp);
  playerHelp = null;
  watch = new CircleWatch(CIRCLES);
}

const frameLimit = { fps: 0 };
const menu = new DevMenu(ui, config, {
  frameLimit,
  circleNames: CIRCLES.map((c) => c.name),
  runCircle(index) {
    const circle = CIRCLES[index];
    const limit = Math.min(formulaCornerSpeed(config, circle.radius), 85);
    const driver = new CircleDriver(circle, config, limit * 0.85, 0.5);
    startTest({ label: `Test driver: ${circle.name} circle`, drive: () => driver.drive(sim.car), done: () => driver.lost, result: () => `Held ${(driver.best * 3.6).toFixed(0)} km/h, target ${circle.target} km/h` }, circleStart(circle, limit * 0.85));
  },
  runTopSpeed() {
    startTest({ label: 'Test driver: top speed', drive: () => ({ steer: 0, throttle: 1, brake: 0 }) }, { ...START, speed: 0 });
  },
});

// --- Commands ---
let paused = false;

function placeCar(at: Parameters<Simulation['reset']>[0] = START): void {
  sim.reset(at);
  previous = pose();
  marks.lift();
  smoke.clear();
  chase.snap();
}

function setPaused(on: boolean): void {
  paused = on;
  clock.restart();
  hud.message(on ? 'Paused' : null, 'Press P to keep driving');
}

const commands: Record<PadButton | 'graphs' | 'menu' | 'sound' | 'keys', () => void> = {
  reset: () => { endTest(); placeCar(); },
  pause: () => setPaused(!paused),
  traction: () => { if (!test) sim.help.traction = ((sim.help.traction + 1) % 3) as TractionLevel; },
  brakes: () => { if (!test) sim.help.brakes = !sim.help.brakes; },
  slide: () => { if (!test) sim.help.slide = !sim.help.slide; },
  graphs: () => { graphs.root.hidden = !graphs.root.hidden; },
  menu: () => menu.toggle(),
  sound: () => { squeal.muted = !squeal.muted; },
  keys: () => hud.toggleKeys(),
};
const KEY_COMMANDS: Record<string, keyof typeof commands> = {
  KeyR: 'reset', KeyP: 'pause', Escape: 'pause', Digit1: 'traction', Digit2: 'brakes', Digit3: 'slide',
  KeyG: 'graphs', KeyT: 'menu', KeyM: 'sound', KeyH: 'keys',
};

const typing = (e: Event) => e.target instanceof HTMLInputElement && e.target.type !== 'range' && e.target.type !== 'checkbox';

window.addEventListener('keydown', (e) => {
  if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
  squeal.start();
  if (KeyTimeline.handles(e.code)) {
    e.preventDefault();
    if (e.repeat) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    endTest();
    keys.push(e.timeStamp, e.code, true);
  } else if (!e.repeat && KEY_COMMANDS[e.code]) commands[KEY_COMMANDS[e.code]]();
});
window.addEventListener('keyup', (e) => keys.push(e.timeStamp, e.code, false));
window.addEventListener('blur', () => keys.releaseAll());
window.addEventListener('pointerdown', () => squeal.start());

// --- Drawing ---
interface Pose { x: number; y: number; heading: number }
function pose(): Pose {
  return { x: sim.car.x, y: sim.car.y, heading: sim.car.heading };
}
let previous = pose();
let padRaw: RawInput | null = null;
let source: 'keys' | 'pad' = 'keys';

function step(stepTime: number): void {
  previous = pose();
  const keyRaw = keys.sampleAt(stepTime);
  if (test) {
    sim.stepWith(test.drive());
    if (test.done?.()) {
      hud.message('Grip limit reached', test.result?.());
      messageUntil = stepTime + 3500;
      endTest();
    }
  } else {
    if (keyRaw.steer || keyRaw.throttle || keyRaw.brake) source = 'keys';
    else if (padRaw && (padRaw.steer || padRaw.throttle || padRaw.brake)) source = 'pad';
    sim.stepRaw(source === 'pad' ? (padRaw ?? IDLE) : keyRaw);
  }
  watch.update(sim.car);
  graphs.record(sim.car);
  marks.update(sim.car, config);
}

function resize(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const affordable = Math.sqrt((config.graphics.megapixels * 1e6) / (w * h));
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2, affordable));
  renderer.setSize(w, h, false);
  chase.camera.aspect = w / h;
  chase.camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

let lastFrame = performance.now();
let lastUi = 0;
let lastRumble = 0;
let fps = 60;
let messageUntil = 0;
const buffer = new THREE.Vector2();

function frame(now: number): void {
  requestAnimationFrame(frame);
  if (frameLimit.fps > 0 && now - lastFrame < 1000 / frameLimit.fps - 2) return;
  const dt = clamp((now - lastFrame) / 1000, 0, 0.1);
  lastFrame = now;
  if (dt > 0) fps = lerp(fps, 1 / dt, 0.05);

  padRaw = pad.poll((button) => commands[button]());
  if (test && padRaw && (padRaw.throttle > 0.3 || padRaw.brake > 0.3)) endTest();
  if (messageUntil && now > messageUntil) {
    messageUntil = 0;
    if (!paused) hud.message(null);
  }

  const blend = paused ? 1 : clock.advance(now, step);
  const car = sim.car;
  const x = lerp(previous.x, car.x, blend);
  const y = lerp(previous.y, car.y, blend);
  const heading = lerp(previous.heading, car.heading, blend);
  const moving = paused ? 0 : dt;

  let slide = 0;
  for (const i of WHEELS) slide = Math.max(slide, slideLevel(car, i, config, 1.3));
  model.update(car, x, y, heading, moving, sim.controls.brake);
  if (!paused) {
    chase.update(car, x, y, heading, slide, dt, config);
    smoke.update(car, config, dt);
  }
  renderer.getDrawingBufferSize(buffer);
  smoke.resize(buffer.y, chase.camera.fov);
  world.follow(model.root.position, chase.camera);
  renderer.render(world.scene, chase.camera);

  squeal.update(car, config, paused);
  if (now - lastRumble > 50 && source === 'pad' && !paused) {
    lastRumble = now;
    const rear = Math.max(slideLevel(car, RL, config), slideLevel(car, RR, config));
    const front = Math.max(slideLevel(car, FL, config, 0.95), slideLevel(car, FR, config, 0.95));
    if (rear + front > 0.05) pad.rumble(clamp(rear * config.gamepad.rumble, 0, 1), clamp(front * config.gamepad.rumble, 0, 1));
  }
  if (now - lastUi > 32) {
    lastUi = now;
    hud.update(sim, watch, test?.label ?? null);
    if (!graphs.root.hidden) graphs.draw(car, fps);
  }
}
requestAnimationFrame(frame);

// Handy for poking at the game from the browser console while developing.
if (import.meta.env.DEV) Object.assign(window, { game: { sim, config, step: STEP, chase, renderer, startCircle: (i: number) => CIRCLES[i] } });
