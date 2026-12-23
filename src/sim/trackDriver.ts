/**
 * Drives laps down the middle of the road. Used to check that a track works,
 * not as an opponent: learning drivers come in stage 3.
 */
import { GRAVITY, STEP, type Config } from '../config';
import type { TrackGround } from '../track/ground';
import { speedPlan } from '../track/pace';
import { speedOf, type CarState, type Controls } from './car';
import type { RawInput } from './controls';
import { clamp, wrapAngle } from './math';
import { steerForForce } from './testDriver';

export class TrackDriver {
  private readonly plan: Float64Array;

  constructor(private readonly ground: TrackGround, private readonly c: Config, effort: number) {
    this.plan = speedPlan(ground.track, c, effort);
  }

  /** Planned speed at a sample, m/s. */
  speedAt(place: number): number {
    return this.plan[place];
  }

  drive(car: CarState): Controls {
    const t = this.ground.track;
    const speed = speedOf(car);
    const { index, side } = this.ground.locate(car.x, car.y, car.place);
    const ahead = (seconds: number) => (index + Math.round((speed * seconds) / t.gap)) % t.count;

    const near = ahead(0.05);
    const outward = speed * Math.sin(wrapAngle(Math.atan2(car.vy, car.vx) - t.heading[index])); // m/s to the left
    const wanted = speed * speed * t.curve[near] + GRAVITY * t.tilt[near] - 3 * side - 3.5 * outward;
    const steer = steerForForce(car, wanted, this.c);

    const target = Math.min(this.plan[ahead(0.04)], this.plan[ahead(0.1)] + 1.5);
    const error = target - speed;
    if (error < -0.4) return { steer, throttle: 0, brake: clamp(-error * 0.35, 0.05, 1) };
    const drag = 0.5 * this.c.aero.airDensity * this.c.aero.dragArea * speed * speed;
    const push = drag + this.c.car.mass * (GRAVITY * t.slope[index] + error * 5 + 1.5);
    return { steer, throttle: clamp((push * Math.max(speed, 8)) / this.c.car.power, 0, 1), brake: 0 };
  }
}

/** Plays a smooth driver through keys that are only ever fully up or down, looking 20 times a second. */
export class KeyboardHands {
  private held: RawInput = { source: 'keys', steer: 0, throttle: 0, brake: 0 };
  private wait = 0;

  press(wanted: Controls, now: Controls): RawInput {
    this.wait -= STEP;
    if (this.wait > 0) return this.held;
    this.wait = 0.05;
    const turn = wanted.steer - now.steer;
    this.held = {
      source: 'keys',
      steer: Math.abs(turn) > 0.08 ? Math.sign(turn) : Math.abs(wanted.steer) > 0.25 ? Math.sign(wanted.steer) : 0,
      throttle: wanted.throttle > 0.35 ? 1 : 0,
      brake: wanted.brake > 0.25 ? 1 : 0,
    };
    return this.held;
  }
}
