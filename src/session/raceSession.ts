/** A race against AI cars. */
import type * as THREE from 'three';
import { makePlan, type Skill } from '../ai/line';
import { LEVELS } from '../ai/driver';
import { raceSkillFor, wetSkillFor } from '../ai/learned';
import { STEP } from '../config';
import { entrantByCode, resultOf, saveSeason, type Season } from '../race/championship';
import type { RivalView } from '../render/rivals';
import type { Taped } from '../replay/tape';
import { settings } from '../settings';
import type { PauseChoice } from '../ui/pauseMenu';
import { Records, tuningName } from '../records';
import type { CarPlace } from '../render/carModel';
import { Stage, type Sky } from '../render/stage';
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
import { RACE_LAPS, RacePanel, SetupCard, gridCard, placeText, type RaceChoices } from '../ui/race';
import { RadioPanel, TirePanel } from '../ui/raceInfo';
import { TrackMap, lapText } from '../ui/timing';
import type { Cast, Game, Session } from './session';

const CHOICES_KEY = 'f1-racing.race.v2';

/** Slower levels than the hot-lap ones, for a first race. */
export const RACE_LEVELS: { name: string; limit: number }[] = [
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
  /** The player picked these tires, so stop suggesting others. */
  private picked = false;
  private card: SetupCard | null = null;
  private gridCard: HTMLElement | null = null;
  private race: Race | null = null;
  private readonly stage: Stage;
  private others: Racer[] = [];
  private previous: CarPlace[] = [];
  private phase: 'setup' | 'racing' | 'done' = 'setup';
  private seed = Math.floor(Math.random() * 1e6);
  private wantsBack = 0;
  private stuckFor = 0;
  private lastPosition = 0;
  private shownResults = 0;
  private stopsSeen = 0;

  private readonly laps: number[]; // about what each level laps in
  private readonly best: number | null;
  private tuning: string;

  /** With a season, this is one of its races: the grid, laps and weather are already decided. */
  constructor(private readonly game: Game, private readonly ground: TrackGround, renderer: THREE.WebGLRenderer, private readonly ui: HTMLElement, private readonly season: Season | null = null) {
    const { track } = ground;
    this.skill = raceSkillFor(track);
    this.tuning = tuningName(game.config);
    this.world = new TrackWorld(renderer, track, []);
    this.stage = new Stage(this.world, game.config);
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
    if (this.season) this.showGrid();
    else this.showSetup();
  }

  /** A race of the championship: show the grid and wait for the player. */
  private showGrid(): void {
    this.phase = 'setup';
    this.line();
    this.panel.show(false);
    this.tires.root.hidden = true;
    if (!this.skill) return;
    const { laps, grid } = this.race!.setup;
    const round = this.season!.results.length + 1;
    this.gridCard?.remove();
    this.gridCard = gridCard(this.ui, `Round ${round}: ${this.ground.track.name}`, `${laps} laps. You start ${placeText(grid.indexOf(PLAYER) + 1)}.`, grid, () => this.start());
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
    this.picked = true;
    if (me.call && me.pit?.phase !== 'stopped') me.call = this.next;
  }

  /** What the team would fit if you stopped now. */
  private suggestion(): Compound {
    const race = this.race!;
    const { water } = race;
    return race.advice(race.me!)?.stop ?? (water > 0.4 ? 'wet' : water > 0.12 ? 'inter' : race.setup.laps - race.me!.lapsDone > 6 ? 'hard' : 'medium');
  }

  /** Put everyone on the grid. */
  private line(): void {
    const { game, ground } = this;
    const { season } = this;
    const round = season?.rounds[season.results.length];
    const { cars, laps, level, start, weather, tires } = season && round
      ? { cars: season.grid!.length, laps: season.laps, level: season.level, start: 'back' as const, weather: round.weather, tires: 'team' as const } : this.card!.choices;
    this.seed = round ? round.seed : (this.seed * 48271 + 11) % 2147483647;
    // Quicker drivers tend to start further forward, with some luck mixed in.
    const luck = (n: number) => { const v = Math.sin(this.seed * 0.001 + n * 78.233) * 43758.5453; return v - Math.floor(v); };
    const field = FIELD.slice(0, cars - 1).map((e) => ({ e, form: e.traits.pace + 0.014 * luck(e.number) })).sort((a, b) => a.form - b.form).map(({ e }) => e);
    const place = start === 'front' ? 0 : start === 'middle' ? Math.floor(cars / 2) - 1 : cars - 1;
    const grid = season ? season.grid!.map(entrantByCode) : [...field.slice(0, place), PLAYER, ...field.slice(place)];
    const slot = grid.indexOf(PLAYER);
    const { limit } = RACE_LEVELS.find((l) => l.name === level) ?? RACE_LEVELS[1];
    this.race = new Race(ground, game.config, { laps, grid, limit, seed: this.seed, weather, tires: tires === 'team' ? undefined : tires, wetSkill: wetSkillFor(ground.track) }, this.skill!, { slot, sim: game.sim, place: (s) => game.place(s) });
    this.race.pitHelp = settings.help.pits;
    this.radio = new Radio(this.race, this.race.me!, game.config);
    this.next = this.suggestion();
    this.picked = false;
    this.radioPanel.clear();
    this.others = this.race.racers.filter((r) => r !== this.race!.me);
    this.previous = this.others.map(placeOf);
    this.stage.cast(this.others.map((r) => r.entrant), grid);
    this.panel.begin(cars);
    this.stuckFor = this.wantsBack = this.shownResults = this.stopsSeen = 0;
    this.lastPosition = slot + 1;
  }

  private start(): void {
    if (this.phase !== 'setup' || !this.race) return;
    this.card?.root.remove();
    this.gridCard?.remove();
    this.card = this.gridCard = null;
    this.phase = 'racing';
    this.panel.show(true);
    this.tires.root.hidden = false;
  }

  restart(): void {
    if (this.phase === 'setup') return this.start();
    // In a championship the result stands.
    if (this.season && this.phase === 'done') {
      if (this.leaving) return;
      this.leaving = true;
      if (!this.race!.over) this.game.hud.toast('One moment', 'The last cars are finishing', 30);
      // Give the note time to appear first.
      setTimeout(() => this.toWeekend(), 60);
      return;
    }
    this.endAutopilot();
    if (this.season) this.showGrid();
    else this.showSetup();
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

  // --- For the pause menu, the replay and the steering wheel's display ---

  driving(): boolean {
    return this.phase === 'racing';
  }

  choices(): PauseChoice[] {
    if (!this.season) return [{ label: 'Drive hot laps here', run: () => go('laps', this.ground.track.id) }];
    return this.phase === 'done' ? [] : [{ label: 'Leave this race', run: () => go('weekend') }];
  }

  /** Save the result once everyone it depends on is home, then go to the standings. */
  private leaving = false;

  private toWeekend(): void {
    const { race, season } = this;
    if (!race || !season) return;
    // Let the cars still on the road finish, without drawing it.
    for (let n = 0; !race.over && n < 120 * 130; n++) {
      race.before();
      const me = race.me!;
      this.game.sim.stepWith(me.controls);
      race.after();
    }
    season.results.push(resultOf(race));
    season.grid = null;
    saveSeason(localStorage, season);
    go('weekend');
  }

  cast(): Cast {
    const { race } = this;
    const now = (): Taped[] => race!.racers.map((r) => ({ car: r.car, ...(r === race!.me ? this.game.sim.controls : r.controls) }));
    return { names: race!.racers.map((r) => r.entrant.name), mine: race!.me!.id, sky: () => race!, now };
  }

  heard(): { car: Racer['car']; throttle: number }[] {
    return this.phase === 'setup' ? [] : this.others.map((r) => ({ car: r.car, throttle: r.controls.throttle }));
  }

  showTape(others: RivalView[], mine: RivalView, sky: Sky, dt: number): void {
    this.stage.update(others, { car: mine.car, x: mine.at.x, y: mine.at.y, z: mine.at.z }, sky, dt);
    this.stage.crews(others.length ? this.race!.racers.map((r) => ({ box: r.id % this.world.pits.count, working: false, color: r.entrant.team.main })) : [], null);
  }

  dash(): { left: [string, string]; right: [string, string]; delta: string; good: boolean } {
    const { race } = this;
    const me = race?.me;
    if (!race || !me) return { left: ['', ''], right: ['', ''], delta: '', good: true };
    const ahead = race.order[me.position - 2];
    const behind = race.order[me.position];
    const gap = race.time > 3 ? (ahead ? race.gapTo(me, ahead) : behind ? race.gapTo(behind, me) : null) : null;
    return {
      left: ['LAP', `${Math.min(me.lapsDone + 1, race.setup.laps)}/${race.setup.laps}`], right: ['PLACE', `${me.position}/${race.order.length}`],
      delta: gap === null ? (race.racing ? '' : 'WAIT FOR THE LIGHTS') : ahead ? `+${gap.toFixed(1)}  ${ahead.entrant.code}` : `${behind.entrant.code} ${gap.toFixed(1)} BEHIND`, good: !ahead,
    };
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
    race.pitHelp = settings.help.pits;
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
      this.panel.showResults(race, me, this.after);
      this.shownResults = race.racers.filter((r) => r.finish !== null).length;
    }
  }

  frame(here: CarPlace, behind: number, dt: number): void {
    const { race, stage } = this;
    if (!race) return;
    const blend = 1 - behind / STEP;
    const me = race.me!;
    stage.update(this.others.map((r, k) => {
      const a = this.previous[k];
      const b = placeOf(r);
      // A car that was just put back should jump, not slide across the scene.
      const t = Math.hypot(a.x - b.x, a.y - b.y) > 3 ? 1 : blend;
      const mix = (key: 'x' | 'y' | 'z' | 'slopeX' | 'slopeY') => lerp(a[key], b[key], t);
      const at = { x: mix('x'), y: mix('y'), z: mix('z'), slopeX: mix('slopeX'), slopeY: mix('slopeY'), heading: a.heading + wrapAngle(b.heading - a.heading) * t };
      return { car: r.car, at, braking: r.controls.brake, sun: this.world.sunAt(at.x, at.y) };
    }), { car: me.car, x: here.x, y: here.y, z: here.z }, race, dt);
    stage.crews(race.racers.map((r) => ({ box: r.id % this.world.pits.count, working: r.pit?.phase === 'stopped', color: r.entrant.team.main })),
      me.call !== null || me.pit?.phase === 'in' || me.pit?.phase === 'stopped' ? me.id % this.world.pits.count : null);
  }

  resized(heightPixels: number, fov: number): void {
    this.stage.resize(heightPixels, fov);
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
    if (me.stops.length !== this.stopsSeen) { this.stopsSeen = me.stops.length; this.picked = false; }
    if (!this.picked && me.call === null) this.next = this.suggestion();
    const message = this.radio!.update();
    if (message) this.radioPanel.show(message);
    this.radioPanel.tick();
    this.drawMap(race);
    if (this.phase === 'done') {
      const home = race.racers.filter((r) => r.finish !== null).length;
      if (home !== this.shownResults) { this.shownResults = home; this.panel.showResults(race, me, this.after); }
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

  private get after(): string {
    return this.season ? 'Standings' : 'New race';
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
    if (this.phase !== 'setup' && !this.season) { this.game.hud.toast('Numbers changed', 'The race starts over so everyone has the same car', 3); this.restart(); }
  }
}
