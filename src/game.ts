import * as THREE from 'three';
import { Coach } from './ai/coach';
import { AI_HELP, RACE_HELP } from './ai/driver';
import { raceSkillFor } from './ai/learned';
import { Sounds } from './audio/sounds';
import { STEP } from './config';
import { GamepadInput, type PadButton } from './input/gamepad';
import { KeyTimeline, actionOf } from './input/keyboard';
import { WheelInput } from './input/wheel';
import { loadSeason } from './race/championship';
import { CarModel, type CarPlace } from './render/carModel';
import { ChaseCamera } from './render/chaseCamera';
import { Cockpit } from './render/cockpit';
import { Governor } from './render/governor';
import { RacingLine } from './render/racingLine';
import { fitRenderer, makeRenderer } from './render/renderer';
import type { RivalView } from './render/rivals';
import { SkidMarks, Smoke, slideLevel } from './render/tireMarks';
import { TvCameras } from './render/tvCamera';
import { RidingCamera, type RidingView } from './render/views';
import { Tape } from './replay/tape';
import { ReplayViewer } from './replay/viewer';
import { go, readRoute } from './route';
import { PadSession } from './session/padSession';
import { QualifyingSession } from './session/qualifyingSession';
import { RaceSession } from './session/raceSession';
import type { Cast, Game, Session } from './session/session';
import { TrackSession } from './session/trackSession';
import { VIEWS, VIEW_NAMES, onSettings, saveSettings, settings, type Action } from './settings';
import { FL, FR, RL, RR, WHEELS, type CarState, type Help, type TractionLevel } from './sim/car';
import { FixedClock } from './sim/clock';
import { IDLE, type RawInput } from './sim/controls';
import { rpmOf } from './sim/gears';
import { FLAT, ROAD } from './sim/ground';
import { clamp, lerp, wrapAngle } from './sim/math';
import { Simulation, type Start } from './sim/simulation';
import { TIRE_COLORS, TIRE_LETTERS, meanWear } from './sim/tires';
import { buildTrack } from './track/build';
import { TrackGround } from './track/ground';
import { DevMenu, loadConfig } from './ui/devMenu';
import { LiveGraphs } from './ui/graphs';
import { Hud } from './ui/hud';
import { PauseMenu } from './ui/pauseMenu';
import { SettingsPanel } from './ui/settingsPanel';

// --- Which place, and what to do there ---
const route = readRoute(location.hash);
const season = route.screen === 'round' || route.screen === 'qualifying' ? loadSeason(localStorage) : null;
const round = season?.rounds[season.results.length];
// A championship page only makes sense in the middle of one.
if ((route.screen === 'round' && !season?.grid) || (route.screen === 'qualifying' && (!round || season?.grid))) go('weekend');
const onPad = route.screen === 'pad';
const racing = route.screen === 'race' || route.screen === 'round';
const config = loadConfig();
const ground = onPad ? null : new TrackGround(buildTrack(round ? readRoute(`#laps/${round.track}`).track : route.track));

const playerHelpNow = (): Help => {
  const { traction, brakes, slide, manual } = settings.help;
  return { traction, brakes, slide, manual };
};
const sim = new Simulation(config, { x: 0, y: 0, heading: 0 }, playerHelpNow(), ground ?? FLAT);
const clock = new FixedClock();
const keys = new KeyTimeline();
const pad = new GamepadInput();
const wheel = new WheelInput();

const view = document.querySelector<HTMLCanvasElement>('#view')!;
const ui = document.querySelector<HTMLElement>('#ui')!;
const renderer = makeRenderer(view);
const camera = new THREE.PerspectiveCamera(58, 1, 0.16, 6000);

const model = new CarModel(config);
const cockpit = new Cockpit();
model.body.add(cockpit.root);
const chase = new ChaseCamera(camera);
const riding = new RidingCamera();
const marks = new SkidMarks();
const smoke = new Smoke();
const sounds = new Sounds();
const governor = new Governor();
const hud = new Hud(ui, onPad ? ['reset', 'view'] : racing ? ['box', 'tires', 'reset', 'view', 'lookBack'] : ['reset', 'view'],
  onPad ? [] : racing ? [['Y', 'Replay']] : route.screen === 'qualifying' ? [] : [['Enter', 'New lap'], ['Y', 'Replay'], ['N', 'Race the AI'], ['V', 'Watch the AI learn']]);
const graphs = new LiveGraphs(ui);
const pauseMenu = new PauseMenu(ui);

// --- The session decides what happens on track ---
let testing = false;
const game: Game = {
  config, sim, hud,
  place(start: Start) {
    sim.reset(start);
    previous = placeOf(sim.car);
    marks.lift();
    smoke.clear();
    chase.snap();
    riding.snap();
  },
  testing(on) {
    testing = on;
    Object.assign(sim.help, on ? { ...(racing || route.screen === 'qualifying' ? RACE_HELP : AI_HELP), manual: false } : playerHelpNow());
  },
};

const placeOf = ({ x, y, z, heading, slopeX, slopeY }: CarState): CarPlace => ({ x, y, z, heading, slopeX, slopeY });
let previous = placeOf(sim.car);

const session: Session = !ground ? new PadSession(game, renderer, ui)
  : route.screen === 'qualifying' && season ? new QualifyingSession(game, ground, renderer, ui, season)
    : racing ? new RaceSession(game, ground, renderer, ui, season) : new TrackSession(game, ground, renderer, ui);
const { world } = session;
world.scene.add(model.root, marks.mesh, smoke.points);

// Help that knows the track.
const skill = ground && raceSkillFor(ground.track);
let coach = ground && skill ? new Coach(ground, skill, config) : null;
const line = ground && coach ? new RacingLine(ground, coach, config) : null;
if (line) world.scene.add(line.mesh);
let coaching = false; // the brakes are being pressed for the player right now

function showGraphs(on: boolean): void {
  graphs.root.hidden = !on;
  // The graphs and the map share a corner.
  if ('map' in session) (session.map as { root: HTMLElement }).root.hidden = on;
}
showGraphs(onPad);

const frameLimit = { fps: 0 };
const menu = new DevMenu(ui, config, {
  frameLimit, tests: session.tests,
  changed: () => { session.numbersChanged(); if (ground && skill) { coach = new Coach(ground, skill, config); line?.follow(coach); } },
});

// --- Watching again ---
let cast: Cast | null = null;
let tape: Tape | null = null;
let replay: ReplayViewer | null = null;
let tv: TvCameras | null = null;

function openReplay(): void {
  if (replay || !cast || !tape || tape.seconds < 2) {
    if (!replay) hud.toast('Nothing to watch yet', 'Drive for a few seconds first', 2);
    return;
  }
  setPaused(true, false);
  document.body.classList.add('watching');
  if (ground) tv ??= new TvCameras(ground, config);
  marks.mesh.visible = false;
  smoke.clear();
  replay = new ReplayViewer(ui, tape, cast.names, cast.mine, config, ground?.track ?? null, closeReplay);
  if (!ground) replay.view = 'chase';
}

function closeReplay(): void {
  replay?.close();
  replay = null;
  document.body.classList.remove('watching');
  marks.mesh.visible = true;
  smoke.clear();
  chase.snap();
  setPaused(false);
}

// --- Pause and commands ---
let paused = false;
let settingsCard: SettingsPanel | null = null;

function setPaused(on: boolean, menuToo = on): void {
  pauseMenu.hide();
  if (menuToo) {
    const { choices } = session;
    pauseMenu.show('Paused', [
      { label: 'Keep driving', key: 'Esc', run: () => setPaused(false) },
      { label: racing ? 'Start over' : 'New lap', key: 'Enter', run: () => commands.restart() },
      ...(cast ? [{ label: 'Watch the replay', key: 'Y', run: openReplay }] : []),
      { label: 'Settings', run: openSettings },
      ...(choices ? choices.call(session).map((c) => ({ ...c, run: () => { setPaused(false); c.run(); } })) : []),
      { label: 'Main menu', run: () => go('menu') },
    ]);
  }
  if (on === paused) return;
  paused = on;
  clock.restart();
}

function openSettings(): void {
  pauseMenu.hide();
  settingsCard = new SettingsPanel(ui, () => { settingsCard = null; setPaused(true); });
}

function changeHelp(change: () => void): void {
  if (testing) return; // the test driver is at the wheel
  change();
  saveSettings();
}

function shift(by: 1 | -1): void {
  if (!paused && !testing) sim.shift(by);
}

const { help } = settings;
type Command = PadButton | 'traction' | 'brakes' | 'slide' | 'graphs' | 'menu' | 'sound' | 'keys' | 'place' | 'learn' | 'race' | 'replay' | 'lookBack';
const commands: Record<Command, () => void> = {
  reset: () => { if (!paused) session.reset(); },
  restart: () => { if (replay) return; setPaused(false); session.restart(); },
  pause: () => { if (!settingsCard) setPaused(!paused); },
  gearUp: () => shift(1),
  gearDown: () => shift(-1),
  view: () => { settings.view = VIEWS[(VIEWS.indexOf(settings.view) + 1) % VIEWS.length]; saveSettings(); hud.toast(VIEW_NAMES[settings.view], '', 1.2); },
  lookBack: () => undefined, // held down, see looksBack
  traction: () => changeHelp(() => { help.traction = ((help.traction + 1) % 3) as TractionLevel; }),
  brakes: () => changeHelp(() => { help.brakes = !help.brakes; }),
  slide: () => changeHelp(() => { help.slide = !help.slide; }),
  graphs: () => showGraphs(Boolean(graphs.root.hidden)),
  menu: () => menu.toggle(),
  sound: () => { sounds.muted = !sounds.muted; hud.toast(sounds.muted ? 'Sound off' : 'Sound on', '', 1); },
  keys: () => { hud.toggleKeys(); keysFor = Infinity; },
  learn: () => { if (route.screen === 'laps') go('learn', route.track.id); },
  race: () => { if (route.screen === 'race' || route.screen === 'laps') go(route.screen === 'race' ? 'laps' : 'race', route.track.id); },
  replay: openReplay,
  box: () => session.box?.(),
  tires: () => session.nextTires?.(),
  place: () => { if (route.screen === 'laps' || onPad) go(onPad ? 'laps' : 'pad'); },
};
const FIXED_KEYS: Record<string, Command> = {
  Enter: 'restart', KeyP: 'pause', Escape: 'pause', Digit1: 'traction', Digit2: 'brakes', Digit3: 'slide',
  KeyG: 'graphs', KeyT: 'menu', KeyM: 'sound', KeyH: 'keys', KeyL: 'place', KeyV: 'learn', KeyN: 'race', KeyY: 'replay',
};
const DRIVING: readonly Action[] = ['left', 'right', 'throttle', 'brake'];

const typing = (e: Event) => e.target instanceof HTMLInputElement && e.target.type !== 'range' && e.target.type !== 'checkbox';
let looksBack = false;

window.addEventListener('keydown', (e) => {
  if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
  sounds.start();
  if (settingsCard) return;
  if (replay) { if (replay.key(e.code)) e.preventDefault(); return; }
  const action = actionOf(e.code);
  if (KeyTimeline.handles(e.code) && !paused) {
    e.preventDefault();
    if (e.repeat) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    session.takeOver();
    keys.push(e.timeStamp, e.code, true);
  } else if (e.repeat) return;
  else if (action === 'lookBack') looksBack = true;
  else if (action && !DRIVING.includes(action)) commands[action as Command]();
  else if (!action && FIXED_KEYS[e.code]) commands[FIXED_KEYS[e.code]]();
});
window.addEventListener('keyup', (e) => {
  if (actionOf(e.code) === 'lookBack') looksBack = false;
  keys.push(e.timeStamp, e.code, false);
});
window.addEventListener('blur', () => { keys.releaseAll(); looksBack = false; });
window.addEventListener('pointerdown', () => sounds.start());
// Nobody wants to come back to a crashed car.
document.addEventListener('visibilitychange', () => { if (document.hidden && !paused && !testing && session.driving?.()) setPaused(true); });

// --- Settings ---
function applySettings(): void {
  if (!testing) Object.assign(sim.help, playerHelpNow());
  // Shifting by hand from here on starts in the gear the automatic was in.
  const { quality } = settings;
  const { low, high } = { low: quality === 'low', high: quality === 'high' };
  governor.reset();
  world.setQuality(low ? 'low' : high ? 'high' : 'medium');
  resize();
}

function resize(): void {
  const { quality } = settings;
  const most = quality === 'low' ? 1 : quality === 'medium' ? 1.9 : quality === 'high' ? 5 : config.graphics.megapixels;
  const { w, h } = fitRenderer(renderer, most * governor.scale * governor.scale);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
onSettings(applySettings);
applySettings();

// --- Driving ---
let padRaw: RawInput | null = null;
let wheelRaw: RawInput | null = null;
let source: RawInput['source'] = 'keys';
let hardestHit = 0;

const busy = (raw: RawInput | null) => raw !== null && (raw.steer !== 0 || raw.throttle > 0 || raw.brake > 0);

function step(stepTime: number): void {
  previous = placeOf(sim.car);
  const keyRaw = keys.sampleAt(stepTime);
  if (busy(keyRaw)) source = 'keys';
  else if (wheelRaw && (wheelRaw.throttle > 0.05 || wheelRaw.brake > 0.05)) source = 'wheel';
  else if (busy(padRaw)) source = 'pad';
  let raw = source === 'pad' ? (padRaw ?? IDLE) : source === 'wheel' ? (wheelRaw ?? IDLE) : keyRaw;
  raw = { ...raw, quick: settings.steering[source] };

  const override = session.control(raw);
  coaching = false;
  if (override === 'wait') return;
  if (override) sim.stepWith(override);
  else {
    if (coach && settings.help.steer) raw = coach.guide(raw, sim.car, !settings.help.pits);
    if (coach && settings.help.autoBrake) {
      const helped = coach.assist(raw, sim.car);
      coaching = helped.brake > raw.brake + 0.05;
      raw = helped;
    }
    sim.stepRaw(raw);
  }

  const wall = sim.car.impact;
  session.stepped();
  hardestHit = Math.max(hardestHit, wall, sim.car.bump);
  graphs.record(sim.car);
  marks.update(sim.car, config);
  record();
}

/** Keep the tape running, and start a new one when the drive starts over. */
let wasDriving = false;
function record(): void {
  const driving = session.driving?.() ?? false;
  if (driving && !wasDriving && session.cast) {
    cast = session.cast();
    tape = new Tape(cast.names.length);
  }
  wasDriving = driving;
  if (!cast || !tape) return;
  // After the finish the tape runs on for a moment, then stops.
  if (!driving && (afterwards += STEP) > 12) return;
  if (driving) afterwards = 0;
  const sky = cast.sky();
  tape.record(cast.now(), sky.rain, sky.wet);
}
let afterwards = 0;

// --- Drawing ---
let keysFor = 0; // how long the list of keys has been up while driving, s
let lastFrame = performance.now();
let lastUi = 0;
let lastRumble = 0;
let fps = 60;
let knock = 0; // camera shake left over from a wall hit
let mirrorTurn = 0;
const buffer = new THREE.Vector2();
const right = new THREE.Vector3();
const shaky = Object.create(config, { camera: { get: () => ({ ...config.camera, shake: config.camera.shake * settings.shake }) } }) as typeof config;

/** How much the ground and the slide shake things. */
function roughness(car: CarState): { slide: number; rough: number } {
  let slide = 0;
  let rough = 0;
  for (const i of WHEELS) {
    slide = Math.max(slide, slideLevel(car, i, config, 1.3));
    if (car.wheels[i].surface !== ROAD) rough += 0.25;
  }
  return { slide, rough };
}

/** Riding cameras hide the driver's head, and the seat views show the cockpit. */
function ride(which: RidingView | null, car: CarState, at: CarPlace, shake: number, dt: number): void {
  const seated = which === 'cockpit' || which === 'helmet';
  model.sit(seated);
  cockpit.root.visible = seated;
  document.body.classList.toggle('in-helmet', which === 'helmet');
  document.body.classList.toggle('seated', seated);
  document.body.classList.toggle('on-engine', which === 'onboard');
  if (which) riding.update(camera, which, car, at, shake, dt, shaky);
  camera.near = seated ? 0.12 : 0.2;
}

function drawReplay(viewer: ReplayViewer, dt: number): void {
  const passed = viewer.frame(dt);
  const views: RivalView[] = viewer.cars.map(({ car, brake }) => ({ car, at: placeOf(car), braking: brake, sun: world.sunAt(car.x, car.y) }));
  const mine = views[viewer.mine];
  const target = views[viewer.focus];
  const { car } = target;
  model.root.visible = true;
  if (mine.car.tires) model.setTires(mine.car.tires.kind);
  model.update(mine.car, mine.at, passed, mine.braking, mine.sun);
  const jump = viewer.jumped;
  viewer.jumped = false;
  if (jump) { chase.snap(); riding.snap(); tv?.snap(); }
  const { slide, rough } = roughness(car);
  if (viewer.view === 'tv' && tv && ground) {
    ride(null, car, target.at, 0, passed);
    tv.update(camera, { ...target.at, vx: car.vx, vy: car.vy }, ground.locate(car.x, car.y, ground.nearest(car.x, car.y)).along, passed);
  } else if (viewer.view === 'onboard') ride('onboard', car, target.at, slide + rough, passed);
  else { ride(null, car, target.at, 0, passed); chase.update(car, target.at, slide + rough, passed, shaky); }
  smoke.update(mine.car, config, passed);
  session.showTape?.(views.filter((_, k) => k !== viewer.mine), mine, { rain: viewer.rain, wet: viewer.wet }, passed);
  hear(viewer.cars[viewer.focus], viewer.cars.filter((_, k) => k !== viewer.focus), viewer.rain, viewer.view === 'tv', passed === 0);
}

function hear(me: { car: CarState; throttle: number }, others: { car: CarState; throttle: number }[], rain: number, outside: boolean, quiet: boolean): void {
  right.set(1, 0, 0).applyQuaternion(camera.quaternion);
  const start = ground?.track;
  const crowd = start ? clamp(1 - Math.hypot(camera.position.x - start.x[0], -camera.position.z - start.y[0]) / 240, 0, 1) : 0;
  sounds.update(me, others, { ear: camera.position, right, crowd, rain, outside }, config, quiet);
}

function drawDrive(now: number, dt: number): void {
  const blend = paused ? 1 : clock.advance(now, step);
  const { car } = sim;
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

  const { slide, rough } = roughness(car);
  const speed = Math.hypot(car.vx, car.vy);
  const going = paused ? 0 : dt;
  if (car.tires) model.setTires(car.tires.kind);
  model.update(car, at, going, sim.controls.brake, world.sunAt(at.x, at.y));
  const shake = slide + rough * clamp(speed / 30, 0, 1) + knock * 3;
  const back = looksBack || pad.holds('lookBack');
  const which: RidingView | null = back ? 'back' : settings.view === 'chase' ? null : settings.view;
  if (!paused || which) ride(which, car, at, shake, going);
  if (!which && !paused) chase.update(car, at, shake, dt, shaky);
  if (!paused) smoke.update(car, config, dt);
  session.frame(at, paused ? 0 : (1 - blend) * STEP, going);

  if (line) {
    line.mesh.visible = settings.help.line !== 'off' && !testing;
    if (line.mesh.visible) line.update(car, settings.help.line === 'corners');
  }
  const seated = which === 'cockpit' || which === 'helmet';
  hud.dress(!seated, true);
  if (seated) {
    const rolling = ((car.wheels[RL].spin + car.wheels[RR].spin) / 2) * config.tire.radius;
    const info = session.dash?.() ?? { left: ['', ''], right: ['', ''], delta: '', good: true };
    cockpit.update(car, {
      ...info, speed: speed * (settings.units === 'mph' ? 2.23694 : 3.6), units: settings.units, gear: car.gear,
      revs: rpmOf(car.gear, rolling, sim.controls.throttle, config) / config.gearbox.redline,
      tires: car.tires ? { color: TIRE_COLORS[car.tires.kind], letter: TIRE_LETTERS[car.tires.kind], left: Math.max(0, 1 - meanWear(car.tires)) } : null,
    } as Parameters<Cockpit['update']>[1], sim.controls.steer, going, now);
  }
  hear({ car, throttle: sim.controls.throttle }, session.heard?.() ?? [], cast?.sky().rain ?? 0, false, paused);

  if (now - lastRumble > 50 && source === 'pad' && !paused) {
    lastRumble = now;
    const rear = Math.max(slideLevel(car, RL, config), slideLevel(car, RR, config));
    const front = Math.max(slideLevel(car, FL, config, 0.95), slideLevel(car, FR, config, 0.95));
    const low = clamp(rear + rough * 0.6 * clamp(speed / 20, 0, 1), 0, 1) * config.gamepad.rumble;
    if (low + front > 0.05) pad.rumble(low, clamp(front * config.gamepad.rumble, 0, 1));
  }
  // Everyone has read the list of keys by now, and it covers the road.
  if (session.driving?.() && !paused && speed > 5 && (keysFor += dt) > 18) { hud.toggleKeys(false); keysFor = Infinity; }
  if (now - lastUi > 32) {
    lastUi = now;
    hud.update(sim, { braking: coaching });
    session.readouts();
    if (!graphs.root.hidden) graphs.draw(car, fps);
  }
}

function frame(now: number): void {
  requestAnimationFrame(frame);
  if (frameLimit.fps > 0 && now - lastFrame < 1000 / frameLimit.fps - 2) return;
  const taken = (now - lastFrame) / 1000;
  const dt = clamp(taken, 0, 0.1);
  lastFrame = now;
  if (dt > 0) fps = lerp(fps, 1 / dt, 0.05);
  if (settings.quality === 'auto' && frameLimit.fps === 0 && !document.hidden && governor.frame(taken)) resize();

  padRaw = pad.poll((button) => { if (replay) { if (button === 'pause') closeReplay(); else if (button === 'view') replay.key('KeyC'); } else if (!settingsCard) commands[button](); }, settings.wheel?.id ?? null);
  wheelRaw = wheel.poll(settings.wheel, settings.steering.wheel, shift);
  if (!paused && [padRaw, wheelRaw].some((raw) => raw && (raw.throttle > 0.3 || raw.brake > 0.3))) session.takeOver();

  if (replay) drawReplay(replay, dt);
  else drawDrive(now, dt);

  camera.updateProjectionMatrix();
  renderer.getDrawingBufferSize(buffer);
  smoke.resize(buffer.y, camera.fov);
  session.resized?.(buffer.y, camera.fov);
  world.follow(model.root.position, camera);
  if (cockpit.root.visible && (settings.quality !== 'low' || (mirrorTurn = (mirrorTurn + 1) % 3) === 0)) cockpit.reflect(renderer, world.scene, [cockpit.root, smoke.points, ...(line ? [line.mesh] : [])]);
  renderer.render(world.scene, camera);
}
session.begin();
requestAnimationFrame(frame);

// Handy for poking at the game from the browser console while developing.
if (import.meta.env.DEV) Object.assign(window, { game: { sim, config, chase, camera, renderer, session, world, ground, step, clock, sounds, settings, governor, commands, tape: () => tape, replay: () => replay, fps: () => fps } });
