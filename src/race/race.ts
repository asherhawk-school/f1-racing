/**
 * One race: grid, lights, positions, gaps and results.
 *
 * No graphics and no clock, so the browser and the automatic races run exactly
 * the same thing. Every car goes through the same physics with the same rules.
 */
import { RACE_HELP } from '../ai/driver';
import { makePlan, type Plan, type Skill } from '../ai/line';
import { RacingDriver, type Seen } from '../ai/racingDriver';
import { STEP, type Config } from '../config';
import { lapGap, updateAir } from '../sim/air';
import { speedOf, type CarState, type Controls } from '../sim/car';
import { collide } from '../sim/contact';
import { PIT, ROAD } from '../sim/ground';
import { wrapAngle } from '../sim/math';
import { Simulation, type Start } from '../sim/simulation';
import { COMPOUNDS, freshTires, isSlick, meanWear, type Compound } from '../sim/tires';
import { Wetness } from '../sim/wetness';
import { randomFrom } from '../track/forest';
import type { Track } from '../track/build';
import type { TrackGround } from '../track/ground';
import type { Entrant } from './entrants';
import { LONG_STOP, PitLane, TURN_IN, type PitVisit } from './pits';
import { expectWater, options, startingTires, type Option, type Situation } from './strategy';
import { Weather, type WeatherKind } from './weather';

export interface RaceSetup {
  laps: number;
  /** In grid order, front first. */
  grid: Entrant[];
  /** How close to the limit the AI drives, 0 to 1. */
  limit: number;
  seed: number;
  weather?: WeatherKind;
  /** Tires the player starts on. Without it, the team picks. */
  tires?: Compound;
  /** Line and speeds learned in the rain. */
  wetSkill?: Skill | null;
}

export interface Stop { lap: number; time: number; from: Compound; to: Compound; stood: number }
export interface Penalty { seconds: number; reason: string; time: number }

/** Things the race tells whoever is watching. */
export type RaceEvent =
  | { type: 'penalty'; who: Racer; penalty: Penalty }
  | { type: 'warning'; who: Racer; count: number }
  | { type: 'pit-in' | 'pit-stop' | 'pit-out'; who: Racer };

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

/** Time to drive a plan, s. */
export function planLap(track: Track, plan: Plan): number {
  let time = 0;
  for (let i = 0; i < track.count; i++) time += (track.gap * (1 - track.curve[i] * plan.side[i])) / plan.speed[i];
  return time;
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
  // --- Pits ---
  inPit = false;
  pit: PitVisit | null = null;
  /** Tires to fit at the next chance. Null stays out. */
  call: Compound | null = null;
  readonly stops: Stop[] = [];
  /** Laps on this set of tires when it was fitted, to work out its age. */
  fittedAt = 0;
  usedWet = false;
  /** Stops come only from `call`, set from outside. The team keeps quiet. */
  ownCalls = false;
  taste: Partial<Record<Compound, number>> = {};
  /** Extra seconds of advantage this team wants to see before it stops. */
  patience = 0;
  thought = -1;
  // --- Rules ---
  readonly penalties: Penalty[] = [];
  warnings = 0;
  off = 0;
  jumped = false;

  constructor(readonly id: number, readonly entrant: Entrant, readonly sim: Simulation, readonly gridSlot: number) {
    this.position = gridSlot + 1;
  }

  get car(): CarState {
    return this.sim.car;
  }

  get penalty(): number {
    return this.penalties.reduce((sum, p) => sum + p.seconds, 0);
  }

  /** Finish time with penalties, or null while still racing. */
  get result(): number | null {
    return this.finish === null ? null : this.finish + this.penalty;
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
  readonly events: RaceEvent[] = [];
  readonly weather: Weather;
  readonly wet: Wetness | null;
  readonly lane: PitLane;
  readonly mustStop: boolean;
  /** Lap time on perfect tires in the dry at this level, about. */
  readonly lapTime: number;
  readonly pitLoss: number;
  /** Rain right now, 0 to 1, and water on the racing line, both looked at four times a second. */
  rain = 0;
  water = 0;
  /** Whether the pit crew drives the player's car through the pits. */
  pitHelp = true;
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
    this.line = makePlan(t, skill, config, setup.limit * 0.985);
    this.lapTime = planLap(t, this.line);
    this.weather = new Weather(setup.weather ?? 'dry', this.lapTime * setup.laps * 1.08, setup.seed);
    this.wet = ground.wet = this.weather.showers.length > 0 ? new Wetness(t) : null;
    this.rain = this.weather.rain(this.time);
    if (this.rain > 0) this.wet!.fill(this.rain * 0.8);
    this.water = this.wet?.mean((i) => this.line.side[i]) ?? 0;
    this.lane = new PitLane(ground, config);
    this.pitLoss = this.lane.loss(Math.max(...this.line.speed) * 0.85);
    this.mustStop = setup.laps >= config.rules.stopFrom;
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
      this.fitFirstTires(r);
    }
  }

  /** Lets an AI drive this car. */
  giveDriver(r: Racer): void {
    const { traits } = r.entrant;
    // Each driver has its own luck, so adding a car does not change the others'.
    const random = randomFrom(this.setup.seed * 131 + r.entrant.number);
    r.driver = new RacingDriver(this.ground, this.skill, this.config, this.setup.limit * (1 - traits.pace - FORM * random()), traits, random, r.id * 3, this.setup.wetSkill ?? null);
    r.driver.settle(r);
  }

  private readonly line: Plan;

  // --- Tires and strategy ---

  private fitFirstTires(r: Racer): void {
    const random = randomFrom(this.setup.seed * 977 + r.entrant.number * 3);
    for (const kind of COMPOUNDS) r.taste[kind] = (random() - 0.5) * (isSlick(kind) ? 5 : 2.5);
    r.patience = (random() - 0.35) * 2;
    const start = startingTires({ ...this.situation(r), lapsLeft: this.setup.laps, toPits: this.toPits(0) }, this.config, random);
    const kind = (r === this.me && this.setup.tires) || start.kind;
    r.sim.car.tires = freshTires(kind, this.config);
    r.usedWet = !isSlick(kind);
  }

  /** Laps from a spot to the next pit entry. */
  private toPits(along: number): number {
    const { pit, gap } = this.ground.track;
    const way = (((pit.from - TURN_IN) * gap - along) % this.length + this.length) % this.length;
    return way / this.length;
  }

  /** What the pit wall knows about this car's race from here on. */
  situation(r: Racer): Situation {
    const { tires } = r.car;
    const { water, rain, config } = this;
    const age = Math.max(0.5, Math.max(0, r.total) / this.length - r.fittedAt);
    const wear = tires ? meanWear(tires) : 0;
    const kind = tires?.kind ?? 'medium';
    // After a while the tires show how hard this driver is on them.
    const usual = { soft: config.compounds.softLaps, medium: config.compounds.mediumLaps, hard: config.compounds.hardLaps, inter: config.compounds.interLaps, wet: config.compounds.wetLaps }[kind];
    const wearing = age > 1.5 && isSlick(kind) ? Math.min(1.6, Math.max(0.6, (wear * usual) / age)) : 1;
    return {
      kind, wear, wearing, taste: r.taste, lapTime: this.lapTime, pitLoss: this.pitLoss,
      lapsLeft: Math.max(0, this.setup.laps - Math.max(0, r.total) / this.length),
      mustStop: this.mustStop && r.stops.length === 0 && !r.usedWet && water < 0.05,
      toPits: this.toPits(r.along),
      water: this.wet ? (lap) => expectWater(water, rain, lap * this.lapTime, config) : () => 0,
    };
  }

  /** Decide whether to stop at the end of this lap. Called on the way to the pit entry. */
  private strategy(r: Racer): void {
    const all = options(this.situation(r), this.config);
    if (!all.length) return;
    const soon = all.find((o) => o.when < 1);
    const later = all.find((o) => o.when >= 1);
    if (!soon) return;
    let eager = -r.patience;
    // Cover a rival who just stopped behind, or get ahead of one who is stuck in front, if a stop is due soon anyway.
    if (later && later.when < 4) {
      for (const o of this.racers) {
        if (o === r || o.finish !== null) continue;
        const gap = (o.total - r.total) / Math.max(20, this.length / this.lapTime);
        const justStopped = o.stops.length > 0 && this.time - o.stops[o.stops.length - 1].time < this.lapTime;
        if (justStopped && gap < 0 && gap > -this.pitLoss - 4) eager += 1.2;
        if (!justStopped && gap > 0 && gap < 1.6) eager += 0.7 * r.entrant.traits.attack;
      }
    }
    r.call = !later || soon.time < later.time + eager ? soon.stop : null;
  }

  /** The best plan from here, for the player's radio. */
  advice(r: Racer): Option | null {
    return options({ ...this.situation(r), taste: {} }, this.config)[0] ?? null;
  }

  private fit(r: Racer, kind: Compound, stood: number): void {
    r.stops.push({ lap: r.lapsDone + 1, time: this.time, from: r.car.tires!.kind, to: kind, stood });
    r.sim.car.tires = freshTires(kind, this.config);
    r.usedWet ||= !isSlick(kind);
    r.fittedAt = Math.max(0, r.total) / this.length;
    r.call = null;
  }

  // --- Pit lane ---

  /** Who decides where this car goes in the pits: the driver in the pits file, or the player. */
  private pitDriven(r: Racer): boolean {
    return r.driver !== null || this.pitHelp;
  }

  /** Someone is in the way of turning in now. Whoever misses the entry tries again next lap. */
  private pitBlocked(r: Racer): boolean {
    const { sign } = this.ground.track.pit;
    // Two cars cannot turn in side by side, unless there is no other lap to do it.
    const lastChance = this.setup.laps - r.total / this.length <= 1.4;
    return this.racers.some((o) => {
      if (o === r || o.inPit) return false;
      const gap = lapGap(r.along, o.along, this.length);
      if (o.pit?.phase === 'in') return !lastChance && gap > -2 && gap < 7;
      // Nor may anyone cut across a car on the pit side, or brake in front of one that is about to come past there.
      return (o.side - r.side) * sign > -1.2 && gap < 6.5 && gap > -6.5 - Math.max(0, o.pace - r.pace) * 0.7;
    });
  }

  private watchPits(r: Racer): void {
    const { lane } = this;
    const { pit } = this.ground.track;
    const past = lane.past(r.along);
    r.inPit = lane.inside(past, r.side);
    if (!r.pit) {
      const turnsIn = r.call !== null && r.finish === null && this.time > 5 && past >= -TURN_IN && past < 8 && this.pitDriven(r) && !this.pitBlocked(r);
      if (!turnsIn && !(r.inPit && past < pit.wallTo)) return;
      const wants = r.call ?? r.car.tires!.kind;
      r.pit = { phase: r.finish === null ? 'in' : 'out', past, startPast: past, startSide: r.side, box: lane.boxOf(r.id), tires: wants, wait: 0, stood: 0, speeding: false };
      this.events.push({ type: 'pit-in', who: r });
      return;
    }
    const v = r.pit;
    v.past = past;
    if (r.call) v.tires = r.call;
    const speed = speedOf(r.car);
    if (!v.speeding && lane.limited(past, r.side) && speed > lane.speedLimit * 1.04) {
      v.speeding = true;
      this.punish(r, this.config.rules.pitSpeed, 'Speeding in the pit lane');
    }
    this.watchPitJam(r, v, past, speed);
    const long = (past - v.box) * this.ground.track.gap;
    const atBox = long > -2.6 && long < LONG_STOP && Math.abs(r.side * pit.sign - pit.box) < 3;
    if (v.phase === 'in' && speed < 0.6 && atBox) {
      const { fastest, slowest } = this.config.pits;
      const luck = this.random();
      v.phase = 'stopped';
      // A car that stopped too far on costs the crew a few steps.
      v.wait = fastest + (slowest - fastest) * luck * luck + Math.max(0, long - 2.6) * 0.3;
      this.events.push({ type: 'pit-stop', who: r });
    } else if (v.phase === 'stopped') {
      v.wait -= STEP;
      v.stood += STEP;
      if (v.wait <= 0 && (!this.pitDriven(r) || lane.clearToGo(r, v, this.racers))) {
        this.fit(r, v.tires, v.stood);
        v.phase = 'out';
      }
    } else if (v.phase === 'in' && (long > LONG_STOP || (long > 2.6 && speed < 0.6))) v.phase = 'out'; // missed the box
    // Back on the road, or never went in.
    if (past > pit.span - 8 || past < -TURN_IN - 30 || (past > pit.wallFrom + 6 && !r.inPit)) {
      r.pit = null;
      r.driver?.settle(r);
      this.events.push({ type: 'pit-out', who: r });
    }
  }

  /** Someone who is stuck in the pit lane and is not just waiting in line gets pushed straight by the crews. */
  private watchPitJam(r: Racer, v: PitVisit, past: number, speed: number): void {
    const { track } = this.ground;
    const { pit, gap } = track;
    const queue = this.racers.some((o) => {
      const ahead = (this.lane.past(o.along) - past) * gap;
      return o !== r && o.pit !== null && ahead > 0 && ahead < 9 && Math.abs(o.side - r.side) < 2.5;
    });
    const crooked = Math.abs(wrapAngle(r.car.heading - track.heading[r.car.place])) > 0.5;
    r.stuckFor = this.pitDriven(r) && v.phase !== 'stopped' && speed < 1 && (!queue || crooked) ? r.stuckFor + STEP : 0;
    if (r.stuckFor < 3) return;
    const inside = past > pit.wallFrom - 14 && past < pit.wallTo + 14;
    const side = inside ? pit.sign * pit.lane : r.side;
    const clear = this.racers.every((o) => o === r || o.pit?.phase === 'stopped' || Math.abs(lapGap(o.along, r.along, this.length)) > 7 || Math.abs(o.side - side) > 2.4);
    if (!clear && r.stuckFor < 8) return;
    const i = r.car.place;
    this.move(r, { x: track.x[i] - Math.sin(track.heading[i]) * side, y: track.y[i] + Math.cos(track.heading[i]) * side, heading: track.heading[i], speed: 0, place: i });
    this.note('stuck', 0, r);
  }

  // --- Rules ---

  private punish(r: Racer, seconds: number, reason: string): void {
    if (seconds <= 0 || r.finish !== null) return;
    const penalty = { seconds, reason, time: this.time };
    r.penalties.push(penalty);
    this.events.push({ type: 'penalty', who: r, penalty });
  }

  private watchLimits(r: Racer): void {
    const off = !r.inPit && !r.pit && r.car.wheels.every((w) => w.surface !== ROAD && w.surface !== PIT);
    if (!off) { if (r.off > 0) r.off = Math.max(0, r.off - STEP); return; }
    // One trip off the road counts once, however long it takes.
    if (r.off === 0 && r.finish === null) {
      r.warnings++;
      const { warnings, trackLimits } = this.config.rules;
      if (r.warnings > warnings) this.punish(r, trackLimits, 'Track limits');
      else this.events.push({ type: 'warning', who: r, count: r.warnings });
    }
    r.off = 2;
  }

  /** Whoever drove into the other from behind, or moved across into them, is to blame. */
  private blame(a: Racer, b: Racer): Racer | null {
    const gap = lapGap(a.along, b.along, this.length);
    if (Math.abs(gap) > 3.2) {
      const [behind, ahead] = gap > 0 ? [a, b] : [b, a];
      // Nobody could avoid a car that was nearly stopped or already spinning.
      return ahead.pace < behind.pace * 0.55 ? null : behind;
    }
    const closing = (r: Racer, o: Racer) => (r.drift - this.lineDrift(r)) * Math.sign(o.side - r.side);
    const [da, db] = [closing(a, b), closing(b, a)];
    return Math.abs(da - db) < 1.5 ? null : da > db ? a : b;
  }

  private lineDrift(r: Racer): number {
    const { side } = this.line;
    const i = r.car.place;
    return ((side[(i + 3) % side.length] - side[i]) / (3 * this.ground.track.gap)) * r.pace;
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
      if (r.pit && this.pitDriven(r)) { r.controls = this.lane.drive(r, r.pit, this.racers); continue; }
      if (!r.driver) continue;
      if (this.time < r.reaction) Object.assign(r.controls, { steer: 0, throttle: 0, brake: 1 });
      else r.controls = r.driver.drive(r, this.racers);
      // On the way to a stop with a car alongside on the pit side: ease off and slot in behind it.
      if (r.call && r.finish === null) {
        const meters = this.lane.past(r.along) * this.ground.track.gap;
        if (meters > -200 && meters < 8 && this.pitBlocked(r)) r.controls = { ...r.controls, throttle: r.controls.throttle * 0.3 };
      }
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
        if (racers[a].inPit !== racers[b].inPit) continue; // the pit wall is between them
        if (racers[a].inPit) continue; // crews keep cars apart in the lane
        const hit = collide(racers[a].car, racers[b].car, this.config);
        if (hit > 0.5) this.note('contact', hit, racers[a], racers[b]);
      }
    }
    this.steps++;
    const before = this.time;
    this.time = this.steps * STEP - 5 - this.hold;
    if (this.wet) this.rainOn(this.wet);
    for (const r of racers) {
      const was = r.total;
      const last = r.along;
      this.look(r);
      r.total += lapGap(last, r.along, this.length);
      if (r.car.impact > 1) this.note('wall', r.car.impact, r);
      if (this.time < 0) {
        // The brakes hold the car on the grid, so moving means someone let go of them.
        if (!r.jumped && Math.abs(r.total - was) > 0 && r.total - lapGap(0, this.gridAlong(r.gridSlot), this.length) > 0.25) {
          r.jumped = true;
          this.punish(r, this.config.rules.falseStart, 'False start');
        }
        continue;
      }
      this.watchPits(r);
      this.watchLimits(r);
      // Think about stopping three times a lap, the last time just before the pits.
      const third = Math.floor((((r.total / this.length) % 1) + 1 - 0.02) * 3) + 3 * r.lapsDone;
      const close = this.toPits(r.along) < 0.04 && r.pit === null;
      if (r.driver && !r.ownCalls && r.finish === null && !r.pit && (third !== r.thought || (close && this.steps % 120 === 0))) {
        r.thought = third;
        this.strategy(r);
      }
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

  private gridAlong(k: number): number {
    const t = this.ground.track;
    return ((Math.round(-(10 + k * GRID_GAP) / t.gap) + 2 * t.count) % t.count) * t.gap;
  }

  private rainOn(wet: Wetness): void {
    if (this.steps % 6 === 0) for (const r of this.racers) wet.drive(r.car.place, r.side, Math.abs(r.pace) * 6 * STEP, this.config);
    if (this.steps % 30 !== 0) return;
    this.rain = this.weather.rain(this.time);
    wet.weather(this.rain, 30 * STEP, this.config);
    this.water = wet.mean((i) => this.line.side[i]);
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
    if (this.mustStop && !r.stops.length && !r.usedWet) r.penalties.push({ seconds: this.config.rules.noStop, reason: 'No tire change', time: at });
    this.leaderFinish ??= at;
    r.lapsDown = this.setup.laps - r.lapsDone;
    if (this.racers.every((x) => x.finish !== null)) this.over = true;
  }

  private sort(): void {
    // Nobody waits forever for a car that cannot make it home.
    if (this.leaderFinish !== null && this.time > this.leaderFinish + 100) this.over = true;
    const rank = (a: Racer, b: Racer) => {
      if (a.finish !== null && b.finish !== null) return a.lapsDown - b.lapsDown || a.result! - b.result!;
      if (a.finish !== null || b.finish !== null) return a.finish !== null ? -1 : 1;
      return b.total - a.total || a.id - b.id;
    };
    this.order = [...this.racers].sort(rank);
    this.order.forEach((r, k) => { r.position = k + 1; });
  }

  /** Seconds behind another car, measured where this one is now. */
  gapTo(r: Racer, ahead: Racer): number | null {
    if (r.finish !== null && ahead.finish !== null) return r.result! - ahead.result!;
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
    if (kind === 'contact' && speed >= this.config.rules.contactSpeed && this.time > 8) {
      const guilty = this.blame(who[0], who[1]);
      if (guilty) this.punish(guilty, this.config.rules.contact, `Hitting ${who.find((r) => r !== guilty)!.entrant.name}`);
    }
    this.incidents.push({ time: this.time, along: who[0].along, who: new Set(who.map((r) => r.id)), kind, speed });
  }

  get bigCrashes(): Incident[] {
    return this.incidents.filter((i) => i.speed >= BIG_CRASH || i.kind === 'stuck');
  }

  /** An AI car that is stopped or facing the wrong way is put back on the road, the same way as the player's R key. */
  private watchStuck(r: Racer): void {
    if (!r.driver || r.pit) return;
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
    this.move(r, start);
    return true;
  }

  private move(r: Racer, start: Start): void {
    if (r === this.me) this.player!.place(start);
    else r.sim.reset(start);
    const last = r.along;
    this.look(r);
    r.total += lapGap(last, r.along, this.length);
    r.stuckFor = 0;
    r.rescues++;
    r.driver?.settle(r);
  }
}
