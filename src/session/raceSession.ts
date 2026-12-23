/** A race against AI cars. */
import type * as THREE from 'three';
import { makePlan, type Skill } from '../ai/line';
import { LEVELS } from '../ai/driver';
import { raceSkillFor, wetSkillFor } from '../ai/learned';
import { STEP } from '../config';
import { Records, tuningName } from '../records';
import type { CarPlace } from '../render/carModel';
import { Rivals } from '../render/rivals';
import { TrackWorld } from '../render/track';
import { FIELD, PLAYER } from '../race/entrants';
import { Race, planLap, type Racer } from '../race/race';
import { Radio } from '../race/radio';
import { WEATHER_KINDS } from '../race/weather';
import { go } from '../route';
import { lapGap } from '../sim/air';
import { BODY, speedOf, type Controls } from '../sim/car';
import type { RawInput } from '../sim/controls';
import { lerp, wrapAngle } from '../sim/math';
import { COMPOUNDS, DRY_COMPOUNDS, TIRE_NAMES, type Compound } from '../sim/tires';
import type { TrackGround } from '../track/ground';
import { RACE_LAPS, RacePanel, SetupCard, placeText, type RaceChoices } from '../ui/race';
import { RadioPanel, TirePanel } from '../ui/raceInfo';
import { TrackMap, lapText } from '../ui/timing';
import type { Game, Session } from './session';

const CHOICES_KEY = 'f1-racing.race.v2';

/** Slower levels than the hot-lap ones, for a first race. */
const RACE_LEVELS: { name: string; limit: number }[] = [
  { name: 'Rookie', limit: 0.5 }, { name: 'Easy', limit: 0.6 }, ...LEVELS.map((limit, k) => ({ name: `Level ${k + 1}`, limit })),
];

const placeOf = (r: Racer): CarPlace => {
  const { x, y, z, heading, slopeX, slopeY } = r.car;
  return { x, y, z, heading, slopeX, slopeY };
};

export class RaceSession implements Session {
  readonly world: TrackWorld;
  readonly map: TrackMap;
  readonly tests: Session['tests'];
  private readonly skill: Skill | null;
  private readonly panel: RacePanel;
  private readonly tires: TirePanel;
  private readonly radioPanel: RadioPanel;
  private radio: Radio | null = null;
  private next: Compound = 'medium';
  private card: SetupCard | null = null;
  private race: Race | null = null;
  private rivals: Rivals | null = null;
  private others: Racer[] = [];
  private previous: CarPlace[] = [];
  private phase: 'setup' | 'racing' | 'done' = 'setup';
  private seed = Math.floor(Math.random() * 1e6);
  private wantsBack = 0;
  private stuckFor = 0;
  private lastPosition = 0;
  private shownResults = 0;
  private readonly laps: number[]; // about what each level laps in
  private readonly best: number | null;
  private tuning: string;

  constructor(private readonly game: Game, private readonly ground: TrackGround, renderer: THREE.WebGLRenderer, private readonly ui: HTMLElement) {
    const { track } = ground;
    this.skill = raceSkillFor(track);
    this.tuning = tuningName(game.config);
    this.world = new TrackWorld(renderer, track, []);
    this.panel = new RacePanel(ui);
    this.tires = new TirePanel(ui);
    this.radioPanel = new RadioPanel(ui);
    this.map = new TrackMap(ui, track);
    this.best = new Records(localStorage, track.id, track.shape).load(game.config)?.time ?? null;
    this.laps = RACE_LEVELS.map(({ limit }) => {
      if (!this.skill) return 0;
      return planLap(track, makePlan(track, this.skill, game.config, limit * 0.97)); // race tires are never quite perfect
    });
    this.tests = [{ name: 'Let the AI drive your car', run: () => this.autopilot() }];
  }

  private loadChoices(): RaceChoices {
    // Without an earlier choice, suggest the level closest to your own best lap.
    let level = RACE_LEVELS[1].name;
    if (this.best !== null) {
      const off = this.laps.map((t) => Math.abs(t - this.best!));
      level = RACE_LEVELS[off.indexOf(Math.min(...off))].name;
    }
    const usual: RaceChoices = { cars: 12, laps: 5, level, start: 'back', weather: 'dry', tires: 'team' };
    try {
      const saved = { ...usual, ...JSON.parse(localStorage.getItem(CHOICES_KEY) ?? '{}') } as RaceChoices;
      const valid = [4, 8, 12].includes(saved.cars) && RACE_LAPS.includes(saved.laps) && WEATHER_KINDS.includes(saved.weather) && ['team', ...COMPOUNDS].includes(saved.tires) && RACE_LEVELS.some((l) => l.name === saved.level) && ['front', 'middle', 'back'].includes(saved.start);
      return valid ? saved : usual;
    } catch {
      return usual;
    }
  }

  begin(): void {
    this.showSetup();
  }

  private showSetup(): void {
    this.phase = 'setup';
    this.card?.root.remove();
    this.game.hud.message(null);
    if (!this.skill) {
      this.game.hud.message('The track has changed since the AI learned it', 'Run "npm run practice -- --race" to teach it again');
      return;
    }
    const levels = RACE_LEVELS.map(({ name }, k) => ({ label: name, value: name, note: lapText(this.laps[k]).slice(0, 4) }));
    this.card = new SetupCard(this.ui, levels, this.loadChoices(), this.best === null ? 'You have no best lap yet' : `Your best is ${lapText(this.best)}`,
      this.ground.track.id, (id) => { localStorage.setItem(CHOICES_KEY, JSON.stringify(this.card!.choices)); go('race', id); }, () => { localStorage.setItem(CHOICES_KEY, JSON.stringify(this.card!.choices)); this.line(); }, () => this.start());
    this.line();
    this.panel.show(false);
    this.tires.root.hidden = true;
  }

  box(): void {
    const me = this.race?.me;
    if (this.phase !== 'racing' || !me || me.driver || me.pit) return;
    me.call = me.call ? null : this.next;
    this.radioPanel.show({ text: me.call ? `Copy, box this lap. ${TIRE_NAMES[this.next]} tires ready.` : 'Copy, staying out.', tone: 'info' });
  }

  nextTires(): void {
    const { race } = this;
    const me = race?.me;
    if (!race || !me || this.phase !== 'racing') return;
    const kinds = race.weather.kind === 'dry' ? DRY_COMPOUNDS : COMPOUNDS;
    this.next = kinds[(kinds.indexOf(this.next) + 1) % kinds.length];
    if (me.call && me.pit?.phase !== 'stopped') me.call = this.next;
  }

  /** Put everyone on the grid. */
  private line(): void {
    const { game, ground } = this;
    const { cars, laps, level, start, weather, tires } = this.card!.choices;
    this.seed = (this.seed * 48271 + 11) % 2147483647;
    // Quicker drivers tend to start further forward, with some luck mixed in.
    const luck = (n: number) => { const v = Math.sin(this.seed * 0.001 + n * 78.233) * 43758.5453; return v - Math.floor(v); };
    const field = FIELD.slice(0, cars - 1).map((e) => ({ e, form: e.traits.pace + 0.014 * luck(e.number) })).sort((a, b) => a.form - b.form).map(({ e }) => e);
    const slot = start === 'front' ? 0 : start === 'middle' ? Math.floor(cars / 2) - 1 : cars - 1;
    const grid = [...field.slice(0, slot), PLAYER, ...field.slice(slot)];
    const { limit } = RACE_LEVELS.find((l) => l.name === level)!;
    this.race = new Race(ground, game.config, { laps, grid, limit, seed: this.seed, weather, tires: tires === 'team' ? undefined : tires, wetSkill: wetSkillFor(ground.track) }, this.skill!, { slot, sim: game.sim, place: (s) => game.place(s) });
    this.radio = new Radio(this.race, this.race.me!, game.config);
    this.next = this.race.advice(this.race.me!)?.stop ?? 'medium';
    this.radioPanel.clear();
    this.others = this.race.racers.filter((r) => r !== this.race!.me);
    this.previous = this.others.map(placeOf);
    this.rivals?.dispose();
    this.rivals = new Rivals(game.config, this.others.map((r) => r.entrant));
    this.world.scene.add(this.rivals.root);
    this.panel.begin(cars);
    this.stuckFor = this.wantsBack = this.shownResults = 0;
    this.lastPosition = slot + 1;
  }

  private start(): void {
    if (this.phase !== 'setup' || !this.race) return;
    this.card!.root.remove();
    this.card = null;
    this.phase = 'racing';
    this.panel.show(true);
    this.tires.root.hidden = false;
  }

  restart(): void {
    if (this.phase === 'setup') return this.start();
    this.endAutopilot();
    this.showSetup();
  }

  /** Back on the road, as soon as there is a gap in the traffic. */
  reset(): void {
    if (this.phase === 'racing' && this.race!.racing && !this.race!.me!.driver) this.wantsBack = 6;
  }

  private autopilot(): void {
    if (this.phase === 'setup') this.start();
    if (this.phase !== 'racing' || this.race!.me!.driver) return;
    this.game.testing(true);
    this.race!.giveDriver(this.race!.me!);
    this.game.hud.toast('The AI is driving your car', 'Press any driving key to take over', 4);
  }

  private endAutopilot(): void {
    const me = this.race?.me;
    if (!me?.driver) return;
    me.driver = null;
    this.game.testing(false);
  }

  takeOver(): void {
    if (this.phase === 'racing') this.endAutopilot();
  }

  control(_raw: RawInput): Controls | 'wait' | null {
    const { race } = this;
    if (!race || this.phase === 'setup') return 'wait';
    this.others.forEach((r, k) => { this.previous[k] = placeOf(r); });
    race.before();
    const me = race.me!;
    if (me.driver || (me.pit && race.pitHelp)) return me.controls;
    // Held on the brakes until the lights go out.
    if (!race.racing) return { steer: 0, throttle: 0, brake: 1 };
    return null;
  }

  stepped(): void {
    const { race, game } = this;
    if (!race) return;
    race.after();
    const me = race.me!;
    const { hud } = game;
    if (this.phase !== 'racing') return;
    if (this.wantsBack > 0) {
      this.wantsBack -= STEP;
      me.stuckFor = this.wantsBack <= STEP ? 9 : 0; // after waiting long enough, go anyway
      if (race.putBack(me)) this.wantsBack = 0;
      else hud.toast('Waiting for a gap', 'You will be put back on the road', 0.5);
    }
    this.stuckFor = !me.driver && race.time > 6 && speedOf(me.car) < 2 ? this.stuckFor + STEP : 0;
    if (this.stuckFor > 2.5) {
      hud.toast('Stuck?', 'Press R to get back on the road', 3);
      this.stuckFor = -6;
    }
    if (me.finish !== null) {
      this.phase = 'done';
      // The AI brings your car home while the results are up.
      if (!me.driver) { game.testing(true); race.giveDriver(me); }
      this.panel.beside(false, false);
      this.panel.showResults(race, me);
      this.shownResults = race.racers.filter((r) => r.finish !== null).length;
    }
  }

  frame(_at: CarPlace, behind: number, dt: number): void {
    const { race, rivals } = this;
    if (!race || !rivals) return;
    const blend = 1 - behind / STEP;
    rivals.update(this.others.map((r, k) => {
      const a = this.previous[k];
      const b = placeOf(r);
      // A car that was just put back should jump, not slide across the scene.
      const t = Math.hypot(a.x - b.x, a.y - b.y) > 3 ? 1 : blend;
      const mix = (key: 'x' | 'y' | 'z' | 'slopeX' | 'slopeY') => lerp(a[key], b[key], t);
      const at = { x: mix('x'), y: mix('y'), z: mix('z'), slopeX: mix('slopeX'), slopeY: mix('slopeY'), heading: a.heading + wrapAngle(b.heading - a.heading) * t };
      return { car: r.car, at, braking: r.controls.brake, sun: this.world.sunAt(at.x, at.y) };
    }), this.world.eye, dt);
  }

  readouts(): void {
    const { race } = this;
    if (!race || this.phase === 'setup') {
      if (race) this.drawMap(race);
      return;
    }
    const me = race.me!;
    this.panel.update(race, me);
    this.tires.update(race, me, this.next, this.game.config);
    const message = this.radio!.update();
    if (message) this.radioPanel.show(message);
    this.radioPanel.tick();
    this.drawMap(race);
    if (this.phase === 'done') {
      const home = race.racers.filter((r) => r.finish !== null).length;
      if (home !== this.shownResults) { this.shownResults = home; this.panel.showResults(race, me); }
      return;
    }
    const length = this.ground.track.count * this.ground.track.gap;
    let left = false;
    let right = false;
    for (const r of this.others) {
      const gap = lapGap(me.along, r.along, length);
      if (Math.abs(gap) > BODY.front + BODY.rear + 1 || Math.abs(r.side - me.side) > 5) continue;
      if (r.side - me.side > 1.2) left = true;
      if (r.side - me.side < -1.2) right = true;
    }
    this.panel.beside(left && race.racing, right && race.racing);
    if (me.position !== this.lastPosition && race.time > 12) {
      const up = me.position < this.lastPosition;
      const passed = race.order[me.position - 1 + (up ? 1 : -1)];
      this.game.hud.toast(placeText(me.position), up ? `Passed ${passed.entrant.name}` : `${passed.entrant.name} got past`, 2);
    }
    this.lastPosition = me.position;
  }

  private drawMap(race: Race): void {
    if (this.map.root.hidden) return;
    const color = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
    const back = [...this.others].sort((a, b) => b.position - a.position);
    this.map.drawDots([...back, race.me!].map((r) => ({
      x: r.car.x, y: r.car.y, color: r === race.me ? '#d4ff3a' : color(r.entrant.team.main), size: r === race.me ? 6 : 4,
    })));
  }

  numbersChanged(): void {
    const tuning = tuningName(this.game.config);
    if (tuning === this.tuning) return;
    this.tuning = tuning;
    // The others planned their lap with the old numbers, so start over.
    if (this.phase !== 'setup') { this.game.hud.toast('Numbers changed', 'The race starts over so everyone has the same car', 3); this.restart(); }
  }
}
