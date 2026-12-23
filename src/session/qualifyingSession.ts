/** Qualifying for a championship race: an out lap and two timed laps on a clear road, against everyone's times. */
import type * as THREE from 'three';
import { raceSkillFor, wetSkillFor } from '../ai/learned';
import { STEP } from '../config';
import { PLAYER } from '../race/entrants';
import { SEASON_FIELD, saveSeason, type Season } from '../race/championship';
import { Qualifying, TIMED_LAPS, type Runner } from '../race/qualifying';
import type { CarPlace } from '../render/carModel';
import type { RivalView } from '../render/rivals';
import { Stage, type Sky } from '../render/stage';
import { TrackWorld } from '../render/track';
import { go } from '../route';
import { speedOf, type Controls } from '../sim/car';
import type { RawInput } from '../sim/controls';
import { Ghost, GhostRecorder } from '../sim/ghost';
import type { TrackGround } from '../track/ground';
import { paint, placeText } from '../ui/race';
import { tireBadge } from '../ui/raceInfo';
import type { PauseChoice } from '../ui/pauseMenu';
import { TrackMap, gapText, lapText, make } from '../ui/timing';
import { RACE_LEVELS } from './raceSession';
import type { Cast, Game, Session } from './session';

export class QualifyingSession implements Session {
  readonly world: TrackWorld;
  readonly map: TrackMap;
  readonly tests: Session['tests'];
  private readonly stage: Stage;
  private readonly q: Qualifying;
  private readonly top: HTMLElement;
  private readonly cells: Record<'lap' | 'place' | 'now' | 'best', HTMLElement>;
  private readonly tower: HTMLElement;
  private readonly rows: { row: HTMLElement; code: HTMLElement; time: HTMLElement; team: HTMLElement }[];
  private readonly recorder = new GhostRecorder();
  private ghost: Ghost | null = null;
  private card: HTMLElement | null = null;
  private phase: 'waiting' | 'driving' | 'catching up' | 'done' = 'waiting';
  private seenLaps = 0;
  private lap = 0;
  private stuckFor = 0;

  constructor(private readonly game: Game, private readonly ground: TrackGround, renderer: THREE.WebGLRenderer, private readonly ui: HTMLElement, private readonly season: Season) {
    const { track } = ground;
    this.world = new TrackWorld(renderer, track, []);
    this.stage = new Stage(this.world, game.config);
    this.stage.cast([], SEASON_FIELD);
    this.map = new TrackMap(ui, track);
    const round = season.rounds[season.results.length];
    const limit = (RACE_LEVELS.find((l) => l.name === season.level) ?? RACE_LEVELS[1]).limit;
    const skill = raceSkillFor(track);
    if (!skill) throw new Error('The track has changed since the AI learned it');
    // Nobody can change tires here, so the showers wait for the race.
    const weather = round.weather === 'mixed' ? 'dry' : round.weather;
    this.q = new Qualifying(ground, game.config, { field: SEASON_FIELD, limit, seed: round.seed, weather, wetSkill: wetSkillFor(track) }, skill,
      { slot: SEASON_FIELD.indexOf(PLAYER), sim: game.sim, place: (s) => game.place(s) });
    this.top = make('timing race-top', ui);
    const cell = (title: string) => { const box = make('timing-side', this.top); box.append(title); return make('', box, 'b'); };
    this.cells = { place: cell('Position'), lap: cell('Lap'), now: cell('This lap'), best: cell('Your best') };
    this.tower = make('tower', ui, 'ol');
    this.rows = SEASON_FIELD.map(() => {
      const row = make('', this.tower, 'li');
      return { row, place: make('tower-place', row, 'span'), team: make('', row, 'span'), code: make('', row, 'b'), gap: make('', row, 'span'), time: make('tower-gap', row, 'span') };
    });
    this.rows.forEach(({ row }, k) => { row.firstElementChild!.textContent = String(k + 1); });
    this.tests = [{ name: 'Let the AI drive your car', run: () => this.autopilot() }];
  }

  begin(): void {
    const { me } = this.q;
    this.top.hidden = this.tower.hidden = true;
    const kind = me!.car.tires!.kind;
    this.show(`Qualifying at ${this.ground.track.name}`, `<p class="card-note">One lap to warm up, then ${TIMED_LAPS} timed laps. The best one decides where you start. Everyone has a clear road.</p><p class="card-note">You are on new ${tireBadge(kind)} tires.</p>`, 'Go out', () => this.restart());
  }

  private show(title: string, body: string, next: string, press: () => void): void {
    this.card?.remove();
    this.card = make('race-card quali-card', this.ui, 'section');
    this.card.innerHTML = `<h1>${title}</h1>${body}`;
    const b = make('go', this.card, 'button') as HTMLButtonElement;
    b.type = 'button';
    b.innerHTML = `<kbd>Enter</kbd> ${next}`;
    b.addEventListener('click', () => { b.blur(); press(); });
  }

  restart(): void {
    if (this.phase === 'waiting') {
      this.card?.remove();
      this.card = null;
      this.phase = 'driving';
      this.top.hidden = this.tower.hidden = false;
      this.game.hud.toast('Out lap', 'Warm up the tires. The clock starts at the line', 4);
    } else if (this.phase === 'done') this.toGrid();
  }

  private toGrid(): void {
    this.season.grid = this.q.order.map((r) => r.entrant.code);
    saveSeason(localStorage, this.season);
    go('weekend');
  }

  reset(): void {
    if (this.phase !== 'driving') return;
    this.q.putBack(this.q.me!);
    this.game.hud.toast('Back on the road', this.q.me!.lapNumber > 0 ? 'This lap will not count' : '', 2);
  }

  private autopilot(): void {
    if (this.phase === 'waiting') this.restart();
    if (this.phase !== 'driving' || this.q.me!.driver) return;
    this.game.testing(true);
    this.q.giveDriver(this.q.me!);
  }

  takeOver(): void {
    const me = this.q.me!;
    if (!me.driver || this.phase !== 'driving') return;
    me.driver = null;
    this.game.testing(false);
  }

  control(_raw: RawInput): Controls | 'wait' | null {
    if (this.phase === 'waiting' || this.phase === 'done') return 'wait';
    this.q.before();
    const me = this.q.me!;
    if (this.phase === 'catching up') return { steer: 0, throttle: 0, brake: 1 };
    return me.driver ? me.controls : null;
  }

  stepped(): void {
    const { q, game } = this;
    const me = q.me!;
    q.after();
    if (this.phase !== 'driving') return;
    if (me.lapNumber !== this.lap) {
      this.lap = me.lapNumber;
      if (this.lap >= 1 && this.lap <= TIMED_LAPS) this.recorder.begin();
    }
    if (me.laps.length !== this.seenLaps) {
      this.seenLaps = me.laps.length;
      const { time, counts } = me.laps[me.laps.length - 1];
      if (counts && me.best === time) this.ghost = new Ghost(this.recorder.take(), time);
      game.hud.toast(lapText(time), counts ? `${placeText(me.position)} so far` : 'Did not count: all four wheels left the road', 4);
    }
    if (me.lapNumber > 0 && !me.done) this.recorder.record(me.car, q.time - me.lapStart, Math.max(0, me.total - (me.lapNumber - 1) * this.ground.track.length));
    this.stuckFor = !me.driver && speedOf(me.car) < 2 && q.time > 4 ? this.stuckFor + STEP : 0;
    if (this.stuckFor > 2.5) { game.hud.toast('Stuck?', 'Press R to get back on the road', 3); this.stuckFor = -6; }
    if (me.done) {
      this.phase = 'catching up';
      if (me.driver) { me.driver = null; game.testing(false); }
      this.show('That was your last lap', '<p class="card-note">Waiting for the others to finish theirs.</p>', 'See the grid', () => undefined);
      this.catchUp();
    }
  }

  /** Run the laps the others still have to drive, a little in every frame. */
  private catchUp(): void {
    const { q } = this;
    const until = performance.now() + 12;
    const me = q.me!;
    while (!q.over && performance.now() < until) { q.before(); this.game.sim.stepWith({ steer: 0, throttle: 0, brake: 1 }); q.after(); }
    void me;
    if (!q.over) return void setTimeout(() => this.catchUp(), 0);
    this.phase = 'done';
    const best = q.order[0].best;
    const line = (r: Runner, k: number) => `<tr class="${r === me ? 'you' : ''}"><td>${k + 1}</td><td>${paint(r.entrant)}</td><td>${r.entrant.name}</td><td>${r.best === null ? 'No time' : lapText(r.best)}</td><td>${r.best === null || best === null || k === 0 ? '' : gapText(r.best - best)}</td></tr>`;
    this.show(`You start ${placeText(me.position)}`, `<div class="results"><table><thead><tr><th></th><th></th><th>Driver</th><th>Best lap</th><th>Gap</th></tr></thead><tbody>${q.order.map(line).join('')}</tbody></table></div>`, 'Continue', () => this.toGrid());
  }

  frame(here: CarPlace, _behind: number, dt: number): void {
    const me = this.q.me!;
    this.stage.update([], { car: me.car, x: here.x, y: here.y, z: here.z }, this.q, dt);
    this.stage.crews(SEASON_FIELD.map((e, k) => ({ box: k % this.world.pits.count, working: false, color: e.team.main })), null);
  }

  showTape(others: RivalView[], mine: RivalView, sky: Sky, dt: number): void {
    this.stage.update(others, { car: mine.car, x: mine.at.x, y: mine.at.y, z: mine.at.z }, sky, dt);
  }

  cast(): Cast {
    return { names: ['You'], mine: 0, sky: () => this.q, now: () => [{ car: this.game.sim.car, ...this.game.sim.controls }] };
  }

  resized(heightPixels: number, fov: number): void {
    this.stage.resize(heightPixels, fov);
  }

  driving(): boolean {
    return this.phase === 'driving';
  }

  choices(): PauseChoice[] {
    const me = this.q.me!;
    return [
      ...(this.phase === 'driving' ? [{ label: me.best === null ? 'End qualifying without a time' : 'End qualifying with this time', run: () => { this.q.retire(me); } }] : []),
      { label: 'Leave qualifying', run: () => go('weekend') },
    ];
  }

  /** Behind (+) or ahead of the lap to beat, s. */
  private gap(): number | null {
    const me = this.q.me!;
    if (!this.ghost || me.lapNumber < 1 || me.done) return null;
    const then = this.ghost.timeAt(Math.max(0, me.total - (me.lapNumber - 1) * this.ground.track.length));
    return then === null ? null : this.q.time - me.lapStart - then;
  }

  dash(): { left: [string, string]; right: [string, string]; delta: string; good: boolean } {
    const me = this.q.me!;
    const gap = this.gap();
    return {
      left: ['LAP', me.lapNumber < 1 ? 'OUT' : `${Math.min(TIMED_LAPS, me.lapNumber)}/${TIMED_LAPS}`], right: ['PLACE', me.best === null ? '–' : String(me.position)],
      delta: me.lapNumber < 1 ? 'OUT LAP' : gap === null ? lapText(this.q.time - me.lapStart).slice(0, -2) : gapText(gap, 2), good: gap === null || gap < 0,
    };
  }

  readouts(): void {
    const { q, cells } = this;
    const me = q.me!;
    const color = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
    if (!this.map.root.hidden) {
      this.map.drawDots([...q.runners.filter((r) => r !== me && !r.done && q.time > r.release), me].map((r) => ({
        x: r.car.x, y: r.car.y, color: r === me ? '#d4ff3a' : color(r.entrant.team.main), size: r === me ? 6 : 4,
      })));
    }
    if (this.phase === 'waiting') return;
    cells.place.innerHTML = me.best === null ? '–' : `${me.position}<small>/${q.order.length}</small>`;
    cells.lap.innerHTML = me.lapNumber < 1 ? 'Out lap' : `${Math.min(TIMED_LAPS, me.lapNumber)}<small>/${TIMED_LAPS}</small>`;
    cells.now.textContent = me.lapNumber < 1 || me.done ? '–' : lapText(q.time - me.lapStart);
    cells.now.classList.toggle('void', me.spoiled && me.lapNumber > 0);
    cells.best.textContent = me.best === null ? '–' : lapText(me.best);
    const best = q.order[0].best;
    q.order.forEach((r, k) => {
      const { row, code, time, team } = this.rows[k];
      row.classList.toggle('you', r === me);
      row.classList.toggle('far', k > 2 && r !== me);
      if (code.textContent !== r.entrant.code) { code.textContent = r.entrant.code; team.innerHTML = paint(r.entrant); row.title = r.entrant.name; }
      time.textContent = r.best === null ? (r.lapNumber < 1 ? 'Out lap' : 'On a lap') : k === 0 ? lapText(r.best) : gapText(r.best - best!, 3);
    });
  }

  numbersChanged(): void {}
}
