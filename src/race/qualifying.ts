/**
 * Qualifying: an out lap, then two timed laps, and the best one counts.
 *
 * Everybody has a clear road. The other cars are out at the same time in the
 * same weather, but each one drives alone, with no slipstream and no traffic.
 * Like a race, this has no graphics and no clock.
 */
import { RACE_HELP } from '../ai/driver';
import { makePlan, type Plan, type Skill } from '../ai/line';
import { RacingDriver } from '../ai/racingDriver';
import { STEP, type Config } from '../config';
import { lapGap } from '../sim/air';
import { ROAD } from '../sim/ground';
import { wrapAngle } from '../sim/math';
import { Simulation, type Start } from '../sim/simulation';
import { freshTires, type Compound } from '../sim/tires';
import { speedOf } from '../sim/car';
import { Wetness } from '../sim/wetness';
import { randomFrom } from '../track/forest';
import type { TrackGround } from '../track/ground';
import type { Entrant } from './entrants';
import { Racer, planLap } from './race';
import { Weather, type WeatherKind } from './weather';

export const TIMED_LAPS = 2;
/** One good lap brings out a little more than a long race does. */
const QUALIFYING_PUSH = 1.015;
/** Seconds between cars leaving the pits. */
const RELEASE = 3;

export interface QualifyingSetup {
  /** In the order of the pit boxes. */
  field: Entrant[];
  limit: number;
  seed: number;
  weather?: WeatherKind;
  wetSkill?: Skill | null;
}

export class Runner extends Racer {
  /** 0 on the out lap, then the number of the timed lap. */
  lapNumber = 0;
  /** Finished laps: time, and whether it counted. */
  readonly laps: { time: number; counts: boolean }[] = [];
  /** Why the lap in progress will not count. */
  spoiled = false;
  done = false;
  /** When this car leaves the pits. */
  release = 0;

  get best(): number | null {
    const good = this.laps.filter((l) => l.counts).map((l) => l.time);
    return good.length ? Math.min(...good) : null;
  }
}

export class Qualifying {
  readonly runners: Runner[];
  /** Fastest first. Those without a time are last. */
  order: Runner[];
  time = 0;
  readonly weather: Weather;
  readonly wet: Wetness | null;
  rain = 0;
  water = 0;
  readonly lapTime: number;
  private steps = 0;
  private readonly length: number;
  private readonly line: Plan;

  constructor(readonly ground: TrackGround, readonly config: Config, readonly setup: QualifyingSetup, private readonly skill: Skill,
    readonly player: { slot: number; sim: Simulation; place: (start: Start) => void } | null = null) {
    const t = ground.track;
    this.length = t.count * t.gap;
    this.line = makePlan(t, skill, config, setup.limit * 0.985);
    this.lapTime = planLap(t, this.line);
    this.weather = new Weather(setup.weather ?? 'dry', this.lapTime * (TIMED_LAPS + 1.4), setup.seed + 5);
    this.wet = ground.wet = this.weather.showers.length > 0 ? new Wetness(t) : null;
    this.rain = this.weather.rain(0);
    if (this.rain > 0) this.wet!.fill(this.rain * 0.8);
    this.look();
    this.runners = setup.field.map((entrant, k) => {
      const start = this.exit();
      const mine = player?.slot === k;
      const sim = mine ? player!.sim : new Simulation(config, start, RACE_HELP, ground);
      if (mine) player!.place(start);
      const r = new Runner(k, entrant, sim, k);
      this.see(r);
      // Until the start line the distance is negative, so crossing it starts the first timed lap.
      r.total = r.along - this.length;
      r.release = mine ? 0 : RELEASE * (k + 1) * 0.5;
      sim.car.tires = freshTires(this.tiresNow(), config);
      if (!mine) this.giveDriver(r);
      return r;
    });
    this.order = [...this.runners];
  }

  get me(): Runner | null {
    return this.player ? this.runners[this.player.slot] : null;
  }

  get over(): boolean {
    return this.runners.every((r) => r.done);
  }

  /** Everyone starts on the tires that suit the road now. */
  tiresNow(): Compound {
    return this.water > 0.38 ? 'wet' : this.water > 0.12 || this.rain > 0.25 ? 'inter' : 'soft';
  }

  giveDriver(r: Runner): void {
    const { traits } = r.entrant;
    const random = randomFrom(this.setup.seed * 53 + r.entrant.number);
    // A good or a bad day matters more on a single lap.
    const limit = Math.min(1, this.setup.limit * QUALIFYING_PUSH) * (1 - traits.pace * 0.8 - 0.018 * random());
    r.driver = new RacingDriver(this.ground, this.skill, this.config, limit, traits, random, r.id * 3, this.setup.wetSkill ?? null);
    r.driver.settle(r);
  }

  /** At the end of the pit lane, on the way out. */
  private exit(): Start {
    const t = this.ground.track;
    const { pit } = t;
    const place = (pit.from + pit.wallTo + 14) % t.count;
    const side = pit.sign * pit.lane * 0.9;
    return {
      x: t.x[place] - Math.sin(t.heading[place]) * side, y: t.y[place] + Math.cos(t.heading[place]) * side,
      heading: t.heading[place], speed: 15, place,
    };
  }

  /** Decide what everyone does. Call before moving any car. */
  before(): void {
    for (const r of this.runners) {
      if (!r.driver) continue;
      if (this.time < r.release) Object.assign(r.controls, { steer: 0, throttle: 0, brake: 1 });
      else r.controls = r.driver.drive(r, []);
    }
  }

  /** Move the others and keep time. The car on screen must have moved already. */
  after(): void {
    const { me } = this;
    for (const r of this.runners) if (r !== me && !r.done) r.sim.stepWith(r.controls);
    this.steps++;
    const before = this.time;
    this.time = this.steps * STEP;
    if (this.wet) {
      if (this.steps % 6 === 0) for (const r of this.runners) if (!r.done) this.wet.drive(r.car.place, r.side, Math.abs(r.pace) * 6 * STEP, this.config);
      if (this.steps % 30 === 0) { this.wet.weather(this.weather.rain(this.time), 30 * STEP, this.config); this.look(); }
    }
    for (const r of this.runners) {
      const last = r.along;
      this.see(r);
      if (r.done) continue;
      const was = r.total;
      r.total += lapGap(last, r.along, this.length);
      if (r.car.wheels.every((w) => w.surface !== ROAD) && r.lapNumber > 0) r.spoiled = true;
      const line = r.lapNumber * this.length;
      if (r.total >= line && r.total > was) this.crossLine(r, before + STEP * Math.min(1, Math.max(0, (line - was) / (r.total - was))));
      this.watchStuck(r);
    }
    this.sort();
  }

  step(): void {
    this.before();
    this.after();
  }

  /** The player gives up the laps that are left. */
  retire(r: Runner): void {
    r.done = true;
  }

  private look(): void {
    this.rain = this.weather.rain(this.time);
    this.water = this.wet?.mean((i) => this.line.side[i]) ?? 0;
  }

  private crossLine(r: Runner, at: number): void {
    if (r.lapNumber > 0) {
      const time = at - r.lapStart;
      r.laps.push({ time, counts: !r.spoiled });
      r.lastLap = time;
      r.bestLap = r.best;
    }
    r.lapNumber++;
    r.lapsDone = r.lapNumber - 1;
    r.lapStart = at;
    r.spoiled = false;
    if (r.lapNumber > TIMED_LAPS) r.done = true;
  }

  private see(r: Runner): void {
    const { car } = r.sim;
    const t = this.ground.track;
    const spot = this.ground.locate(car.x, car.y, car.place);
    const cos = Math.cos(t.heading[spot.index]);
    const sin = Math.sin(t.heading[spot.index]);
    r.along = spot.along;
    r.side = spot.side;
    r.pace = car.vx * cos + car.vy * sin;
    r.drift = -car.vx * sin + car.vy * cos;
  }

  private sort(): void {
    this.order = [...this.runners].sort((a, b) => (a.best ?? Infinity) - (b.best ?? Infinity) || a.entrant.traits.pace - b.entrant.traits.pace);
    this.order.forEach((r, k) => { r.position = k + 1; });
  }

  private watchStuck(r: Runner): void {
    if (!r.driver || this.time < r.release + 5) return;
    const { car } = r;
    const wrong = Math.abs(wrapAngle(car.heading - this.ground.track.heading[car.place])) > 1.9;
    r.stuckFor = speedOf(car) < 2.5 || (wrong && speedOf(car) < 12) ? r.stuckFor + STEP : 0;
    if (r.stuckFor > 2) this.putBack(r);
  }

  /** Stand a car on the road where it is. The lap no longer counts. */
  putBack(r: Runner): void {
    const t = this.ground.track;
    const { index } = this.ground.locate(r.car.x, r.car.y, r.car.place);
    const start = { x: t.x[index], y: t.y[index], heading: t.heading[index], speed: 0, place: index };
    if (r === this.me) this.player!.place(start);
    else r.sim.reset(start);
    const last = r.along;
    this.see(r);
    r.total += lapGap(last, r.along, this.length);
    r.stuckFor = 0;
    r.spoiled = true;
    r.driver?.settle(r);
  }
}

/** A grid without driving qualifying: the others in order of speed with some luck, and the player at the back. */
export function gridWithoutQualifying(field: Entrant[], player: Entrant, seed: number): Entrant[] {
  const random = randomFrom(seed * 7 + 3);
  const form = new Map(field.map((e) => [e, e.traits.pace + 0.014 * random()]));
  return [...field.filter((e) => e !== player).sort((a, b) => form.get(a)! - form.get(b)!), player];
}
