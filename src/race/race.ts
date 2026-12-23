/**
 * One race: grid, lights, positions, gaps and results.
 *
 * No graphics and no clock, so the browser and the automatic races run exactly
 * the same thing. Every car goes through the same physics with the same rules.
 */
import { RACE_HELP } from '../ai/driver';
import type { Skill } from '../ai/line';
import { RacingDriver, type Seen } from '../ai/racingDriver';
import { STEP, type Config } from '../config';
import { lapGap, updateAir } from '../sim/air';
import { speedOf, type CarState, type Controls } from '../sim/car';
import { collide } from '../sim/contact';
import { wrapAngle } from '../sim/math';
import { Simulation, type Start } from '../sim/simulation';
import { randomFrom } from '../track/forest';
import type { TrackGround } from '../track/ground';
import type { Entrant } from './entrants';

export interface RaceSetup {
  laps: number;
  /** In grid order, front first. */
  grid: Entrant[];
  /** How close to the limit the AI drives, 0 to 1. */
  limit: number;
  seed: number;
}

/** A contact or wall hit at this speed or more, or a car that needs putting back, is a big crash. m/s */
export const BIG_CRASH = 7;
/** Meters between timing points used for gaps. */
const SPLIT = 25;
/** Nobody drives equally well every day. The most a bad day costs, as a share of grip. */
const FORM = 0.012;
const GRID_GAP = 8;
const GRID_SIDE = 3.1;

export interface Incident {
  time: number;
  along: number;
  who: Set<number>;
  kind: 'contact' | 'wall' | 'stuck';
  speed: number;
}

export class Racer implements Seen {
  along = 0;
  side = 0;
  pace = 0;
  drift = 0;
  /** Meters since the start line. Negative on the grid. */
  total = 0;
  lapsDone = 0;
  lapStart = 0;
  lastLap: number | null = null;
  bestLap: number | null = null;
  /** Race time at the finish, or null while still racing. */
  finish: number | null = null;
  /** Finished a lap or more down, or never reached the line. */
  lapsDown = 0;
  position: number;
  /** Race time at each timing point. */
  readonly reached: number[] = [];
  driver: RacingDriver | null = null;
  controls: Controls = { steer: 0, throttle: 0, brake: 0 };
  stuckFor = 0;
  rescues = 0;
  /** Seconds this driver takes to react to the lights. */
  reaction = 0.2;

  constructor(readonly id: number, readonly entrant: Entrant, readonly sim: Simulation, readonly gridSlot: number) {
    this.position = gridSlot + 1;
  }

  get car(): CarState {
    return this.sim.car;
  }
}

export class Race {
  readonly racers: Racer[];
  /** In race order, leader first. */
  order: Racer[];
  /** Seconds since the lights went out. Negative before. */
  time: number;
  /** When the lights go out after the last one comes on. */
  private readonly hold: number;
  private steps = 0;
  over = false;
  leaderFinish: number | null = null;
  readonly incidents: Incident[] = [];
  /** Passes that lasted, by time. */
  passes = 0;
  private readonly random: () => number;
  private readonly length: number;

  /** `player` drives the car of the entrant with this index in the grid. Its Simulation can be the one on screen. */
  constructor(readonly ground: TrackGround, readonly config: Config, readonly setup: RaceSetup, private readonly skill: Skill,
    readonly player: { slot: number; sim: Simulation; place: (start: Start) => void } | null = null) {
    const t = ground.track;
    this.length = t.count * t.gap;
    this.random = randomFrom(setup.seed);
    this.hold = 0.6 + 1.6 * this.random();
    this.time = -(5 + this.hold);
    this.racers = setup.grid.map((entrant, k) => {
      const start = this.gridSlot(k);
      const mine = player?.slot === k;
      const sim = mine ? player!.sim : new Simulation(config, start, RACE_HELP, ground);
      if (mine) player!.place(start);
      return new Racer(k, entrant, sim, k);
    });
    this.order = [...this.racers];
    for (const r of this.racers) {
      this.look(r);
      r.total = lapGap(0, r.along, this.length);
      r.reaction = 0.16 + 0.16 * this.random();
      if (player?.slot !== r.id) this.giveDriver(r);
    }
  }

  /** Lets an AI drive this car. */
  giveDriver(r: Racer): void {
    const { traits } = r.entrant;
    // Each driver has its own luck, so adding a car does not change the others'.
    const random = randomFrom(this.setup.seed * 131 + r.entrant.number);
    r.driver = new RacingDriver(this.ground, this.skill, this.config, this.setup.limit * (1 - traits.pace - FORM * random()), traits, random, r.id * 3);
    r.driver.settle(r);
  }

  private gridSlot(k: number): Start {
    const t = this.ground.track;
    const place = (Math.round(-(10 + k * GRID_GAP) / t.gap) + 2 * t.count) % t.count;
    const side = k % 2 === 0 ? GRID_SIDE : -GRID_SIDE;
    return {
      x: t.x[place] - Math.sin(t.heading[place]) * side, y: t.y[place] + Math.cos(t.heading[place]) * side,
      heading: t.heading[place], speed: 0, place,
    };
  }

  /** How many of the five red lights are on. 0 means go. */
  get lights(): number {
    return this.time >= 0 ? 0 : Math.min(5, Math.max(0, Math.floor(this.time + 5 + this.hold) + 1));
  }

  get racing(): boolean {
    return this.time >= 0;
  }

  /** Everyone looks at the same moment and decides what to do. Call before moving any car. */
  before(): void {
    updateAir(this.racers, this.length, this.config);
    for (const r of this.racers) {
      if (!r.driver) continue;
      if (this.time < r.reaction) Object.assign(r.controls, { steer: 0, throttle: 0, brake: 1 });
      else r.controls = r.driver.drive(r, this.racers);
    }
  }

  /** The car on screen, moved by the game itself whoever is driving it. */
  get me(): Racer | null {
    return this.player ? this.racers[this.player.slot] : null;
  }

  /** Move the other cars, then sort out contact and timing. The car on screen must have moved already. */
  after(): void {
    for (const r of this.racers) if (r !== this.me) r.sim.stepWith(r.controls);
    const { racers } = this;
    for (let a = 0; a < racers.length; a++) {
      for (let b = a + 1; b < racers.length; b++) {
        const hit = collide(racers[a].car, racers[b].car, this.config);
        if (hit > 0.5) this.note('contact', hit, racers[a], racers[b]);
      }
    }
    this.steps++;
    const before = this.time;
    this.time = this.steps * STEP - 5 - this.hold;
    for (const r of racers) {
      const was = r.total;
      const last = r.along;
      this.look(r);
      r.total += lapGap(last, r.along, this.length);
      if (r.car.impact > 1) this.note('wall', r.car.impact, r);
      if (this.time < 0) continue;
      while (r.total >= r.reached.length * SPLIT) r.reached.push(this.crossed(was, r.total, r.reached.length * SPLIT, before));
      this.countLap(r, was, before);
      this.watchStuck(r);
    }
    this.sort();
  }

  /** The whole field, with nobody at the controls but AI. */
  step(): void {
    this.before();
    this.after();
  }

  private look(r: Racer): void {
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

  /** The moment inside the last step when a point was passed. */
  private crossed(was: number, now: number, line: number, before: number): number {
    return now > was ? before + STEP * Math.min(1, Math.max(0, (line - was) / (now - was))) : this.time;
  }

  private countLap(r: Racer, was: number, before: number): void {
    const line = (r.lapsDone + 1) * this.length;
    if (r.finish !== null || r.total < line) return;
    const at = this.crossed(was, r.total, line, before);
    r.lapsDone++;
    r.lastLap = at - r.lapStart;
    r.lapStart = at;
    r.bestLap = Math.min(r.bestLap ?? Infinity, r.lastLap);
    // Once the leader is home, everyone else finishes the next time they cross the line.
    if (r.lapsDone < this.setup.laps && this.leaderFinish === null) return;
    r.finish = at;
    this.leaderFinish ??= at;
    r.lapsDown = this.setup.laps - r.lapsDone;
    if (this.racers.every((x) => x.finish !== null)) this.over = true;
  }

  private sort(): void {
    // Nobody waits forever for a car that cannot make it home.
    if (this.leaderFinish !== null && this.time > this.leaderFinish + 100) this.over = true;
    const rank = (a: Racer, b: Racer) => {
      if (a.finish !== null && b.finish !== null) return a.lapsDown - b.lapsDown || a.finish - b.finish;
      if (a.finish !== null || b.finish !== null) return a.finish !== null ? -1 : 1;
      return b.total - a.total || a.id - b.id;
    };
    this.order = [...this.racers].sort(rank);
    this.order.forEach((r, k) => { r.position = k + 1; });
  }

  /** Seconds behind another car, measured where this one is now. */
  gapTo(r: Racer, ahead: Racer): number | null {
    if (r.finish !== null && ahead.finish !== null) return r.finish - ahead.finish;
    const k = r.reached.length - 1;
    if (k < 0 || ahead.reached[k] === undefined) return null;
    return r.reached[k] - ahead.reached[k];
  }

  private note(kind: Incident['kind'], speed: number, ...who: Racer[]): void {
    if (this.time < 0) return;
    // Cars often touch several times in one crash. That is one incident.
    const same = this.incidents.find((i) => this.time - i.time < 4 && Math.abs(lapGap(i.along, who[0].along, this.length)) < 120
      && (who.some((r) => i.who.has(r.id)) || Math.max(i.speed, speed) >= BIG_CRASH));
    if (same) {
      same.time = this.time;
      same.along = who[0].along;
      for (const r of who) same.who.add(r.id);
      if (speed > same.speed) { same.speed = speed; same.kind = kind; }
      return;
    }
    this.incidents.push({ time: this.time, along: who[0].along, who: new Set(who.map((r) => r.id)), kind, speed });
  }

  get bigCrashes(): Incident[] {
    return this.incidents.filter((i) => i.speed >= BIG_CRASH || i.kind === 'stuck');
  }

  /** An AI car that is stopped or facing the wrong way is put back on the road, the same way as the player's R key. */
  private watchStuck(r: Racer): void {
    if (!r.driver) return;
    const { car } = r;
    const t = this.ground.track;
    const wrong = Math.abs(wrapAngle(car.heading - t.heading[car.place])) > 1.9;
    const slow = speedOf(car) < 2.5 && this.time > 6;
    r.stuckFor = slow || (wrong && speedOf(car) < 12) ? r.stuckFor + STEP : 0;
    if (r.stuckFor > 2 && this.putBack(r)) this.note('stuck', 0, r);
  }

  /** Stand a car on the road where it is. Returns false while other cars are too close. */
  putBack(r: Racer): boolean {
    const t = this.ground.track;
    const clear = this.racers.every((o) => {
      const gap = lapGap(o.along, r.along, this.length);
      return o === r || gap < -8 || gap > Math.max(10, o.pace * 1.6);
    });
    if (!clear && r.stuckFor < 8) return false;
    const { index } = this.ground.locate(r.car.x, r.car.y, r.car.place);
    // At the edge it left by, out of the way.
    const side = Math.sign(r.side || 1) * Math.max(0, t.half[index] - 1.6);
    const start = {
      x: t.x[index] - Math.sin(t.heading[index]) * side, y: t.y[index] + Math.cos(t.heading[index]) * side,
      heading: t.heading[index], speed: 0, place: index,
    };
    if (r === this.me) this.player!.place(start);
    else r.sim.reset(start);
    const last = r.along;
    this.look(r);
    r.total += lapGap(last, r.along, this.length);
    r.stuckFor = 0;
    r.rescues++;
    r.driver?.settle(r);
    return true;
  }
}
