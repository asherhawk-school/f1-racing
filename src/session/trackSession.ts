/** Hot laps on a track, against the ghost of your best one. */
import type * as THREE from 'three';
import { AiDriver, LEVELS } from '../ai/driver';
import { learnedFor } from '../ai/learned';
import { STEP } from '../config';
import { Records, tuningName, type BestLap } from '../records';
import { CarModel, type CarPlace } from '../render/carModel';
import { TrackWorld } from '../render/track';
import { speedOf, type CarState, type Controls } from '../sim/car';
import type { RawInput } from '../sim/controls';
import { Ghost, GhostRecorder, type GhostPose } from '../sim/ghost';
import { ROAD, newPoint } from '../sim/ground';
import { LapTimer } from '../sim/lapTimer';
import { clamp } from '../sim/math';
import { TrackDriver } from '../sim/trackDriver';
import type { Start } from '../sim/simulation';
import type { Track } from '../track/build';
import type { TrackGround } from '../track/ground';
import { speedPlan } from '../track/pace';
import { TimingPanel, TrackMap, gapText, lapText } from '../ui/timing';
import type { PauseChoice } from '../ui/pauseMenu';
import { go } from '../route';
import type { Cast, Game, Session } from './session';

export class TrackSession implements Session {
  readonly world: TrackWorld;
  readonly tests: Session['tests'];
  readonly map: TrackMap;
  private readonly track: Track;
  private readonly timer: LapTimer;
  private readonly recorder = new GhostRecorder();
  private readonly records: Records;
  private readonly panel: TimingPanel;
  private readonly ghostCar: CarModel;
  private readonly point = newPoint();
  private best: BestLap | null = null;
  private ghost: Ghost | null = null;
  private ghostPose: GhostPose | null = null;
  private ghostPlace = 0;
  private last: { time: number; counts: boolean } | null = null;
  private waiting = true;
  private driver: { drive(car: CarState): Controls } | null = null;
  private stuckFor = 0;
  private wrongFor = 0;
  private gap: number | null = null;
  private gapAge = 1;
  private tuning: string;

  constructor(private readonly game: Game, private readonly ground: TrackGround, renderer: THREE.WebGLRenderer, ui: HTMLElement) {
    const track = (this.track = ground.track);
    // Brake boards go where the car has to lose a lot of speed.
    const plan = speedPlan(track, game.config, 0.95);
    const boards = track.corners.flatMap((c, k) => {
      const before = plan[(c.from - Math.round(170 / track.gap) + track.count) % track.count];
      return plan[c.apex] < before * 0.62 ? [k] : [];
    });
    this.world = new TrackWorld(renderer, track, boards);
    this.timer = new LapTimer(track.length, track.sectorEnds);
    this.records = new Records(localStorage, track.id, track.shape);
    this.panel = new TimingPanel(ui);
    this.map = new TrackMap(ui, track);
    this.ghostCar = new CarModel(game.config, true);
    this.ghostCar.root.visible = false;
    this.world.scene.add(this.ghostCar.root);
    this.tests = [{ name: 'Middle of the road', run: () => this.watch(new TrackDriver(ground, game.config, 0.9), 'Test driver') }];
    const learned = learnedFor(track);
    if (learned) {
      const { skill } = learned.snapshots[learned.snapshots.length - 1];
      LEVELS.forEach((limit, k) => this.tests.push({
        name: `AI, level ${k + 1}`,
        run: () => { const ai = new AiDriver(ground, skill, game.config, limit); this.watch(ai, `AI, level ${k + 1}`, ai.startAt(this.startSample())); },
      }));
    }
    this.tuning = tuningName(game.config);
    this.loadBest();
  }

  private loadBest(): void {
    this.best = this.records.load(this.game.config);
    this.ghost = this.best ? new Ghost(this.best.ghost, this.best.time) : null;
  }

  /** Just out of the last corner. */
  private startSample(): number {
    const t = this.track;
    return (t.corners[t.corners.length - 1].to + Math.round(12 / t.gap)) % t.count;
  }

  private rollingStart(from?: Start): void {
    const t = this.track;
    const i = this.startSample();
    this.game.place(from ?? { x: t.x[i], y: t.y[i], heading: t.heading[i], speed: speedPlan(t, this.game.config, 0.85)[i], place: i });
    this.timer.begin(i * t.gap);
    this.panel.clearSectors();
    this.gap = null;
    this.stuckFor = this.wrongFor = 0;
  }

  begin(): void {
    this.restart();
  }

  /** A fresh lap from a rolling start out of the last corner. */
  restart(): void {
    this.takeOver();
    this.rollingStart();
    this.waiting = true;
    this.game.hud.message('Press throttle to go', this.best ? `Rolling start. Beat ${lapText(this.best.time)}` : 'Rolling start. The clock starts at the line');
  }

  /** Back on the road where you are, standing still. */
  reset(): void {
    if (this.waiting) return;
    this.takeOver();
    const t = this.track;
    const { index, along } = this.ground.locate(this.game.sim.car.x, this.game.sim.car.y, this.game.sim.car.place);
    this.game.place({ x: t.x[index], y: t.y[index], heading: t.heading[index], place: index });
    this.timer.moved(along);
    this.stuckFor = this.wrongFor = 0;
  }

  private watch(driver: NonNullable<typeof this.driver>, name: string, from?: Start): void {
    this.game.testing(true);
    this.driver = driver;
    this.rollingStart(from);
    this.waiting = false;
    this.game.hud.message(null);
    this.game.hud.toast(name, 'Press any driving key to take over', 4);
  }

  takeOver(): void {
    if (!this.driver) return;
    this.driver = null;
    this.game.testing(false);
    this.timer.spoil('Test driver');
  }

  control(raw: RawInput): Controls | 'wait' | null {
    if (this.driver) return this.driver.drive(this.game.sim.car);
    if (!this.waiting) return null;
    if (raw.throttle < 0.1) return 'wait';
    this.waiting = false;
    this.game.hud.message(null);
    return null;
  }

  stepped(): void {
    const { car } = this.game.sim;
    const { hud } = this.game;
    const spot = this.ground.locate(car.x, car.y, car.place);
    const off = car.wheels.every((w) => w.surface !== ROAD);
    for (const event of this.timer.update(spot.along, off)) {
      if (event.type === 'start') {
        this.recorder.begin();
        if (this.driver) this.timer.spoil('Test driver');
      } else if (event.type === 'sector') {
        this.panel.sector(event.sector, event.time);
      } else if (event.type === 'spoiled') {
        hud.toast(event.reason, 'This lap will not count', 2);
      } else {
        this.last = { time: event.time, counts: event.counts };
        this.finishLap(event.time, event.sectors, event.counts);
        this.recorder.begin();
        if (this.driver) this.timer.spoil('Test driver');
      }
    }
    if (this.timer.running) this.recorder.record(car, this.timer.time, this.timer.progress);

    // Offer a way out when the car is going nowhere or the wrong way.
    const speed = speedOf(car);
    this.stuckFor = speed < 2 ? this.stuckFor + STEP : 0;
    if (this.stuckFor > 2.5) {
      hud.toast('Stuck?', 'Press R to get back on the road, or Enter for a new lap', 3);
      this.stuckFor = -6;
    }
    const along = car.vx * Math.cos(this.track.heading[spot.index]) + car.vy * Math.sin(this.track.heading[spot.index]);
    this.wrongFor = along < -5 ? this.wrongFor + STEP : 0;
    if (this.wrongFor > 1.2) {
      hud.toast('Wrong way', '', 1);
      this.wrongFor = 0.4;
    }
  }

  private finishLap(time: number, sectors: number[], counts: boolean): void {
    const { hud, config } = this.game;
    if (this.driver) return;
    if (!counts) {
      hud.toast(lapText(time), 'Did not count', 3);
      return;
    }
    const old = this.best;
    if (old && time >= old.time) {
      hud.toast(lapText(time), `${gapText(time - old.time)} to your best`, 4);
      return;
    }
    this.best = { time, sectors, ghost: this.recorder.take() };
    this.ghost = new Ghost(this.best.ghost, time);
    const saved = this.records.save(config, this.best);
    const news = old ? `${gapText(time - old.time)}. Your ghost is now this lap` : 'Your first ghost is set. Now beat it';
    hud.toast(`Best lap ${lapText(time)}`, saved ? news : `${news}. The browser would not save it`, 5);
  }

  driving(): boolean {
    return !this.waiting;
  }

  choices(): PauseChoice[] {
    const { id } = this.track;
    return [
      { label: 'Race here', run: () => go('race', id) },
      ...(learnedFor(this.track) ? [{ label: 'Watch the AI learn', run: () => go('learn', id) }] : []),
      { label: 'Go to the test pad', run: () => go('pad') },
    ];
  }

  cast(): Cast {
    return { names: ['You'], mine: 0, sky: () => ({ rain: 0, wet: null }), now: () => [{ car: this.game.sim.car, ...this.game.sim.controls }] };
  }

  showTape(): void {
    this.ghostCar.root.visible = false;
  }

  dash(): { left: [string, string]; right: [string, string]; delta: string; good: boolean } {
    const { timer, best, gap } = this;
    return {
      left: ['SECTOR', timer.running ? String(1 + this.track.sectorEnds.filter((e) => timer.progress > e).length) : '–'], right: ['BEST', best ? best.time.toFixed(1) : '–'],
      delta: !timer.running ? 'OUT LAP' : gap === null ? lapText(timer.time).slice(0, -2) : gapText(gap, 2), good: gap === null || gap < 0,
    };
  }

  numbersChanged(): void {
    const tuning = tuningName(this.game.config);
    if (tuning === this.tuning) return;
    // Different physics has its own record, so the lap in progress belongs to neither.
    this.tuning = tuning;
    this.loadBest();
    this.timer.spoil('Numbers changed');
  }

  frame(at: CarPlace, behind: number, dt: number): void {
    const time = this.timer.time - behind;
    const pose = this.ghost && this.timer.running && !this.driver ? this.ghost.at(Math.max(0, time)) : null;
    this.ghostPose = pose;
    if (!pose) {
      this.ghostCar.root.visible = false;
    } else {
      // The ghost can be far from last frame's spot when a lap restarts, so start from its own progress.
      this.ghostPlace = Math.floor(clamp(pose.progress / this.track.gap, 0, this.track.count - 1));
      this.ground.sample(pose.x, pose.y, this.ghostPlace, this.game.config, this.point);
      const apart = Math.hypot(pose.x - at.x, pose.y - at.y);
      const later = this.ghost!.at(Math.max(0, time) + 0.1) ?? pose;
      const speed = Math.hypot(later.x - pose.x, later.y - pose.y) / 0.1;
      this.ghostCar.updateGhost(
        { x: pose.x, y: pose.y, z: this.point.height, heading: pose.heading, slopeX: this.point.slopeX, slopeY: this.point.slopeY },
        pose.steer, speed, dt, 0.25 + 0.75 * clamp((apart - 2) / 7, 0, 1), this.game.config.tire.radius,
      );
    }
    this.gapAge += dt;
  }

  readouts(): void {
    if (this.gapAge > 0.12) {
      this.gapAge = 0;
      const ghostTime = this.ghost && this.timer.running && !this.driver ? this.ghost.timeAt(this.timer.progress) : null;
      this.gap = ghostTime === null ? null : this.timer.time - ghostTime;
    }
    this.panel.update(this.timer, this.best, this.last, this.gap);
    if (!this.map.root.hidden) this.map.draw(this.game.sim.car, this.ghostPose);
  }
}
