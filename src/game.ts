import * as THREE from 'three';
import { AI_HELP, RACE_HELP } from './ai/driver';
import { GroundSounds } from './audio/groundSounds';
import { STEP } from './config';
import { GamepadInput, type PadButton } from './input/gamepad';
import { KeyTimeline } from './input/keyboard';
import { CarModel, type CarPlace } from './render/carModel';
import { ChaseCamera } from './render/chaseCamera';
import { fitRenderer, makeRenderer } from './render/renderer';
import { SkidMarks, Smoke, slideLevel } from './render/tireMarks';
import { PadSession } from './session/padSession';
import type { Game, Session } from './session/session';
import { RaceSession } from './session/raceSession';
import { TrackSession } from './session/trackSession';
import { FL, FR, RL, RR, WHEELS, type Help, type TractionLevel } from './sim/car';
import { FixedClock } from './sim/clock';
import { IDLE, type RawInput } from './sim/controls';
import { FLAT, ROAD } from './sim/ground';
import { clamp, lerp, wrapAngle } from './sim/math';
import { Simulation, type Start } from './sim/simulation';
import { buildTrack } from './track/build';
import { TrackGround } from './track/ground';
import { go, readRoute } from './route';
import { DevMenu, loadConfig } from './ui/devMenu';
import { LiveGraphs } from './ui/graphs';
import { Hud } from './ui/hud';

const HELP_KEY = 'f1-racing.help.v1';

function loadHelp(): Partial<Help> {
  try {
    const saved = JSON.parse(localStorage.getItem(HELP_KEY) ?? '{}') as Partial<Help>;
    return {
      ...([0, 1, 2].includes(saved.traction as number) && { traction: saved.traction }),
      ...(typeof saved.brakes === 'boolean' && { brakes: saved.brakes }),
      ...(typeof saved.slide === 'boolean' && { slide: saved.slide }),
    };
  } catch {
    return {};
  }
}

const route = readRoute(location.hash);
const onPad = route.screen === 'pad';
const racing = route.screen === 'race';
const config = loadConfig();
const ground = onPad ? null : new TrackGround(buildTrack(route.track));
const sim = new Simulation(config, { x: 0, y: 0, heading: 0 }, loadHelp(), ground ?? FLAT);
const clock = new FixedClock();
const keys = new KeyTimeline();
const pad = new GamepadInput();

const view = document.querySelector<HTMLCanvasElement>('#view')!;
const ui = document.querySelector<HTMLElement>('#ui')!;
const renderer = makeRenderer(view);

const model = new CarModel(config);
const chase = new ChaseCamera();
const marks = new SkidMarks();
const smoke = new Smoke();
const sounds = new GroundSounds();
const hud = new Hud(ui, onPad
  ? [['R', 'Back to start'], ['L', 'Go to Pinewood']]
  : racing
    ? [['B', 'Pit stop'], ['X', 'Choose tires'], ['R', 'Back on the road'], ['Enter', 'New race'], ['N', 'Back to hot laps']]
    : [['R', 'Back on the road'], ['Enter', 'New lap'], ['N', 'Race the AI'], ['V', 'Watch the AI learn'], ['L', 'Go to the test pad']]);
const graphs = new LiveGraphs(ui);

let playerHelp: Help | null = null;
const game: Game = {
  config, sim, hud,
  place(start: Start) {
    sim.reset(start);
    previous = placeOf();
    marks.lift();
    smoke.clear();
    chase.snap();
  },
  testing(on) {
    if (on) {
      playerHelp ??= { ...sim.help };
      Object.assign(sim.help, racing ? RACE_HELP : AI_HELP);
    } else if (playerHelp) {
      Object.assign(sim.help, playerHelp);
      playerHelp = null;
    }
  },
};

const placeOf = (): CarPlace => {
  const { x, y, z, heading, slopeX, slopeY } = sim.car;
  return { x, y, z, heading, slopeX, slopeY };
};
let previous = placeOf();

const session: Session = !ground ? new PadSession(game, renderer, ui)
  : racing ? new RaceSession(game, ground, renderer, ui) : new TrackSession(game, ground, renderer, ui);
const { world } = session;
world.scene.add(model.root, marks.mesh, smoke.points);

function showGraphs(on: boolean): void {
  graphs.root.hidden = !on;
  // The graphs and the map share a corner.
  if (session instanceof TrackSession || session instanceof RaceSession) session.map.root.hidden = on;
}
showGraphs(onPad);

const frameLimit = { fps: 0 };
const menu = new DevMenu(ui, config, { frameLimit, tests: session.tests, changed: () => session.numbersChanged() });

// --- Commands ---
let paused = false;
let bannerBeforePause: [string, string] | null = null;

function setPaused(on: boolean): void {
  if (on === paused) return;
  paused = on;
  clock.restart();
  if (on) {
    bannerBeforePause = hud.banner();
    hud.message('Paused', 'Press P to keep driving');
  } else if (bannerBeforePause) hud.message(...bannerBeforePause);
  else hud.message(null);
}

function changeHelp(change: () => void): void {
  if (playerHelp) return; // the test driver is at the wheel
  change();
  localStorage.setItem(HELP_KEY, JSON.stringify(sim.help));
}

const commands: Record<PadButton | 'graphs' | 'menu' | 'sound' | 'keys' | 'place' | 'learn' | 'race' | 'box' | 'tires', () => void> = {
  reset: () => { if (!paused) session.reset(); },
  restart: () => { setPaused(false); session.restart(); },
  pause: () => setPaused(!paused),
  traction: () => changeHelp(() => { sim.help.traction = ((sim.help.traction + 1) % 3) as TractionLevel; }),
  brakes: () => changeHelp(() => { sim.help.brakes = !sim.help.brakes; }),
  slide: () => changeHelp(() => { sim.help.slide = !sim.help.slide; }),
  graphs: () => showGraphs(Boolean(graphs.root.hidden)),
  menu: () => menu.toggle(),
  sound: () => { sounds.muted = !sounds.muted; hud.toast(sounds.muted ? 'Sound off' : 'Sound on', '', 1); },
  keys: () => hud.toggleKeys(),
  learn: () => { if (!onPad && !racing) go('learn', route.track.id); },
  race: () => { if (!onPad) go(racing ? 'laps' : 'race', route.track.id); },
  box: () => session.box?.(),
  tires: () => session.nextTires?.(),
  place: () => { if (!racing) go(onPad ? 'laps' : 'pad'); },
};
const KEY_COMMANDS: Record<string, keyof typeof commands> = {
  KeyR: 'reset', Enter: 'restart', KeyP: 'pause', Escape: 'pause', Digit1: 'traction', Digit2: 'brakes', Digit3: 'slide',
  KeyG: 'graphs', KeyT: 'menu', KeyM: 'sound', KeyH: 'keys', KeyL: 'place', KeyV: 'learn', KeyN: 'race',
  KeyB: 'box', KeyX: 'tires',
};

const typing = (e: Event) => e.target instanceof HTMLInputElement && e.target.type !== 'range' && e.target.type !== 'checkbox';

window.addEventListener('keydown', (e) => {
  if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
  sounds.start();
  if (KeyTimeline.handles(e.code)) {
    e.preventDefault();
    if (e.repeat) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    session.takeOver();
    keys.push(e.timeStamp, e.code, true);
  } else if (!e.repeat && KEY_COMMANDS[e.code]) commands[KEY_COMMANDS[e.code]]();
});
window.addEventListener('keyup', (e) => keys.push(e.timeStamp, e.code, false));
window.addEventListener('blur', () => keys.releaseAll());
window.addEventListener('pointerdown', () => sounds.start());

// --- Driving ---
let padRaw: RawInput | null = null;
let source: 'keys' | 'pad' = 'keys';
let hardestHit = 0;

function step(stepTime: number): void {
  previous = placeOf();
  const keyRaw = keys.sampleAt(stepTime);
  if (keyRaw.steer || keyRaw.throttle || keyRaw.brake) source = 'keys';
  else if (padRaw && (padRaw.steer || padRaw.throttle || padRaw.brake)) source = 'pad';
  const raw = source === 'pad' ? (padRaw ?? IDLE) : keyRaw;

  const override = session.control(raw);
  if (override === 'wait') return;
  if (override) sim.stepWith(override);
  else sim.stepRaw(raw);

  const wall = sim.car.impact;
  session.stepped();
  hardestHit = Math.max(hardestHit, wall, sim.car.bump);
  graphs.record(sim.car);
  marks.update(sim.car, config);
}

// --- Drawing ---
function resize(): void {
  const { w, h } = fitRenderer(renderer, config.graphics.megapixels);
  chase.camera.aspect = w / h;
  chase.camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

let lastFrame = performance.now();
let lastUi = 0;
let lastRumble = 0;
let fps = 60;
let knock = 0; // camera shake left over from a wall hit
const buffer = new THREE.Vector2();

function frame(now: number): void {
  requestAnimationFrame(frame);
  if (frameLimit.fps > 0 && now - lastFrame < 1000 / frameLimit.fps - 2) return;
  const dt = clamp((now - lastFrame) / 1000, 0, 0.1);
  lastFrame = now;
  if (dt > 0) fps = lerp(fps, 1 / dt, 0.05);

  padRaw = pad.poll((button) => commands[button]());
  if (padRaw && (padRaw.throttle > 0.3 || padRaw.brake > 0.3)) session.takeOver();

  const blend = paused ? 1 : clock.advance(now, step);
  const car = sim.car;
  const mix = (key: 'x' | 'y' | 'z' | 'slopeX' | 'slopeY') => lerp(previous[key], car[key], blend);
  const at: CarPlace = {
    x: mix('x'), y: mix('y'), z: mix('z'), slopeX: mix('slopeX'), slopeY: mix('slopeY'),
    heading: previous.heading + wrapAngle(car.heading - previous.heading) * blend,
  };

  if (hardestHit > 1) {
    sounds.hit(hardestHit, config);
    if (source === 'pad') pad.rumble(1, 0.6);
    knock = Math.max(knock, clamp(hardestHit / 10, 0.2, 2.5));
  }
  hardestHit = 0;
  knock *= Math.exp(-dt / 0.12);

  let slide = 0;
  let rough = 0;
  for (const i of WHEELS) {
    slide = Math.max(slide, slideLevel(car, i, config, 1.3));
    if (car.wheels[i].surface !== ROAD) rough += 0.25;
  }
  const speed = Math.hypot(car.vx, car.vy);
  model.update(car, at, paused ? 0 : dt, sim.controls.brake, world.sunAt(at.x, at.y));
  if (!paused) {
    chase.update(car, at, slide + rough * clamp(speed / 30, 0, 1) + knock * 3, dt, config);
    smoke.update(car, config, dt);
  }
  session.frame(at, paused ? 0 : (1 - blend) * STEP, paused ? 0 : dt);
  renderer.getDrawingBufferSize(buffer);
  smoke.resize(buffer.y, chase.camera.fov);
  world.follow(model.root.position, chase.camera);
  renderer.render(world.scene, chase.camera);

  sounds.update(car, config, paused);
  if (now - lastRumble > 50 && source === 'pad' && !paused) {
    lastRumble = now;
    const rear = Math.max(slideLevel(car, RL, config), slideLevel(car, RR, config));
    const front = Math.max(slideLevel(car, FL, config, 0.95), slideLevel(car, FR, config, 0.95));
    const low = clamp(rear + rough * 0.6 * clamp(speed / 20, 0, 1), 0, 1) * config.gamepad.rumble;
    if (low + front > 0.05) pad.rumble(low, clamp(front * config.gamepad.rumble, 0, 1));
  }
  if (now - lastUi > 32) {
    lastUi = now;
    hud.update(sim);
    session.readouts();
    if (!graphs.root.hidden) graphs.draw(car, fps);
  }
}
session.begin();
requestAnimationFrame(frame);

// Handy for poking at the game from the browser console while developing.
if (import.meta.env.DEV) Object.assign(window, { game: { sim, config, chase, renderer, session, world, ground, step, clock } });
