/**
 * Pit stops: the way in, the speed limit, the box, the tire change and the way out.
 *
 * AI cars always use the driver in this file. The player can too, or drive the
 * pit lane by hand. Either way it is a normal car with a wheel and two pedals.
 */
import { pedals } from '../ai/driver';
import type { Seen } from '../ai/racingDriver';
import { GRAVITY, type Config } from '../config';
import { BODY, speedOf, steeringLimit, type Controls } from '../sim/car';
import { KMH, clamp, wrapAngle } from '../sim/math';
import { steerForForce } from '../sim/testDriver';
import type { Compound } from '../sim/tires';
import type { TrackGround } from '../track/ground';

const LONG = BODY.front + BODY.rear;
/** Samples before the paving where a car that wants to stop starts to turn in. */
export const TURN_IN = 25;

export interface PitVisit {
  phase: 'in' | 'stopped' | 'out';
  /** Position in the pits, in samples past where the paving starts. Negative before it. */
  past: number;
  readonly startPast: number;
  readonly startSide: number;
  /** Where this car's box is, in the same samples. */
  readonly box: number;
  tires: Compound;
  /** Seconds of work left while stopped. */
  wait: number;
  /** How long the stop took so far. */
  stood: number;
  speeding: boolean;
}

/** The crew still reaches a car that slid this far past its box, m. */
export const LONG_STOP = 8;

/** A car as the pit lane sees it. */
export type PitCar = Seen & { pit: PitVisit | null };

const smooth = (t: number) => { const x = clamp(t, 0, 1); return x * x * x * (x * (6 * x - 15) + 10); };

export class PitLane {
  constructor(private readonly ground: TrackGround, private readonly c: Config) {}

  /** Samples past the start of the pit paving, negative on the way there. */
  past(along: number): number {
    const t = this.ground.track;
    const past = (along / t.gap - t.pit.from + 2 * t.count) % t.count;
    return past > t.count / 2 ? past - t.count : past;
  }

  /** Behind the wall. */
  inside(past: number, side: number): boolean {
    const { pit } = this.ground.track;
    return past > pit.wallFrom - 12 && past < pit.wallTo + 12 && side * pit.sign > pit.wallNear;
  }

  get speedLimit(): number { return this.c.pits.limit / KMH; }

  /** Inside the part of the lane where the limit counts. */
  limited(past: number, side: number): boolean {
    const { pit } = this.ground.track;
    return past > pit.limitFrom && past < pit.limitTo && side * pit.sign > pit.wallFar;
  }

  boxOf(k: number): number {
    const { pit } = this.ground.track;
    return this.past(pit.boxes[k % pit.boxes.length] * this.ground.track.gap);
  }

  /** About how much longer a lap with a stop takes, s. */
  loss(pace: number): number {
    const { pit, gap } = this.ground.track;
    const { fastest, slowest } = this.c.pits;
    const limited = (pit.limitTo - pit.limitFrom) * gap;
    return limited / this.speedLimit - (pit.span * gap) / pace + ((pit.span - (pit.limitTo - pit.limitFrom)) * gap) / 32 + (fastest + slowest) / 2 + 3.5;
  }

  /** The way through, as a distance from the middle of the road. */
  private way(v: PitVisit, past: number): number {
    const { pit, half } = this.ground.track;
    const lane = pit.sign * pit.lane;
    const inBy = pit.wallFrom - 6;
    if (past < inBy) return v.startSide + (lane - v.startSide) * smooth((past - v.startPast) / (inBy - v.startPast));
    const outFrom = pit.wallTo + 3;
    if (past > outFrom) return lane + (pit.sign * (half[pit.from] - 1.7) - lane) * smooth((past - outFrom) / (pit.span - 8 - outFrom));
    const to = v.phase === 'out' && past < v.box ? 1 : smooth((past - (v.box - 17)) / 15);
    return lane + pit.sign * (pit.box - pit.lane) * (v.stood === 0 && v.phase === 'out' ? 0 : to * (1 - smooth((past - v.box - 1) / 14)));
  }

  /** Fastest speed for this spot in the lane. With less grip, `hold` below 1, all braking starts earlier. */
  private pace(v: PitVisit, hold: number): number {
    const { pit, gap } = this.ground.track;
    const { past } = v;
    const limit = this.speedLimit * 0.985;
    let most = 90;
    if (past < pit.wallFrom) {
      // Slow enough to swing over, then down to the limit.
      const shift = Math.abs(pit.sign * pit.lane - v.startSide);
      most = Math.min(most, Math.max(20, (pit.wallFrom - 6 - v.startPast) * gap * Math.sqrt((11 * hold) / (6 * Math.max(1, shift)))));
    }
    if (past < pit.limitTo) most = Math.min(most, Math.sqrt(limit * limit + 2 * 14 * hold * Math.max(0, pit.limitFrom - 3 - past) * gap));
    else if (past < pit.span - 6) most = Math.min(most, 27);
    if (v.phase === 'in') most = Math.min(most, Math.sqrt(2 * 6.5 * hold * Math.max(0, (v.box - past) * gap - 0.15)));
    return most;
  }

  drive(me: Seen, v: PitVisit, others: readonly PitCar[]): Controls {
    if (v.phase === 'stopped') return { steer: 0, throttle: 0, brake: 1 };
    const { ground, c } = this;
    const t = ground.track;
    const { car } = me;
    const speed = speedOf(car);
    const place = ground.locate(car.x, car.y, car.place).index;

    // Aim at a point on the way ahead.
    const look = clamp(0.42 * speed, 4, 16);
    const across = this.way(v, v.past + look / t.gap) - me.side;
    const lean = wrapAngle(car.heading - t.heading[place]);
    const turn = (2 * Math.sin(Math.atan2(across, look) - lean)) / Math.hypot(look, across) + t.curve[place];
    // Stay inside what the tires have left, and brake with whatever turning does not need.
    const down = (0.5 * c.aero.airDensity * c.aero.downforceArea) / c.car.mass;
    const budget = 0.8 * c.tire.grip * Math.min(car.gripFront, car.gripRear) * (GRAVITY + down * speed * speed);
    const push = clamp(speed * speed * turn, -budget, budget);
    const braking = Math.sqrt(Math.max(0.09 * budget * budget, budget * budget - push * push));
    const steer = speed > 11
      ? steerForForce(car, push + GRAVITY * t.tilt[place], c)
      : clamp(Math.atan(c.car.wheelbase * turn) / steeringLimit(c, speed, car.gripFront), -1, 1);

    const grip = Math.min(car.gripFront, car.gripRear);
    const hold = clamp(1.15 * grip, 0.2, 1);
    let most = this.pace(v, hold);
    for (const o of others) {
      if (o.id === me.id) continue;
      const gap = (this.past(o.along) - v.past) * t.gap;
      if (gap < 0 || gap > 60 || (gap === 0 && o.id > me.id)) continue;
      // One at a time through the entry: whoever is ahead goes first, even when side by side.
      const merging = o.pit !== null && o.pit.phase === 'in' && v.phase === 'in' && v.past < 60;
      if (Math.abs(o.side - me.side) > 2.3 && !merging) continue;
      most = Math.min(most, Math.sqrt(2 * 6 * hold * Math.max(0, gap - LONG - 1.6)) + Math.max(0, o.pace) * 0.9);
    }
    const force = c.car.mass * (clamp(7 * (most - speed), -braking, Math.min(9, 9.5 * grip)) + GRAVITY * t.slope[place]);
    const pedal = pedals(force, speed, c);
    // Feel for a locking wheel and ease off.
    const lock = Math.max(...car.wheels.map((w) => -w.slipLong));
    return { steer, throttle: pedal.throttle, brake: pedal.brake * (speed > 3 ? clamp(2.1 - 1.1 * lock, 0.15, 1) : 1) };
  }

  /** Nobody in the lane is about to drive past the box. */
  clearToGo(me: Seen, v: PitVisit, others: readonly PitCar[]): boolean {
    const { pit, gap } = this.ground.track;
    return others.every((o) => {
      if (o.id === me.id || !this.inside(this.past(o.along), o.side) || Math.abs(o.side - pit.sign * pit.lane) > 2.2) return true;
      const behind = (v.past - this.past(o.along)) * gap;
      return behind < -LONG - 2 || behind > 4 + o.pace * 1.1;
    });
  }
}
