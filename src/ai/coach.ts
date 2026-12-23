/**
 * Help that knows the track: the racing line on the road, braking for you, and
 * steering that follows the road.
 *
 * It only turns the wheel, lifts the throttle and presses the brake. The car
 * itself stays the same, and none of this makes it faster.
 */
import { GRAVITY, type Config } from '../config';
import { speedOf, type CarState } from '../sim/car';
import type { RawInput } from '../sim/controls';
import { REVERSE } from '../sim/gears';
import { clamp, wrapAngle } from '../sim/math';
import { steerForForce } from '../sim/testDriver';
import type { TrackGround } from '../track/ground';
import { makePlan, type Plan, type Skill } from './line';

/** The line is drawn for this much of the grip. The braking help leaves more room. */
const LINE_EFFORT = 0.84;
const SAFE_EFFORT = 0.6;
/** The steering help keeps the middle of the car this far inside the white line, m. */
const EDGE = 1.6;
/** How fast a full press moves the car across the road, m/s. */
const ACROSS = 5;
/** Not everyone finds the racing line, so the braking help expects a car in the middle of the road. */
const MIDDLE: Skill = { line: [0, 0, 0, 0], corner: [1, 1, 1, 1], brake: [1, 1, 1, 1], drive: [1, 1, 1, 1] };

export class Coach {
  readonly plan: Plan;
  private readonly safe: Plan;

  constructor(private readonly ground: TrackGround, skill: Skill, private readonly c: Config, effort = SAFE_EFFORT) {
    this.plan = makePlan(ground.track, skill, c, LINE_EFFORT);
    this.safe = makePlan(ground.track, MIDDLE, c, effort);
  }

  /** Share of a dry road's grip under the car, which lowers every speed. */
  private hold(car: CarState): number {
    return clamp((car.gripFront + car.gripRear) / 2, 0.3, 1);
  }

  /** The fastest the braking help lets the car go right now, m/s. */
  allowed(car: CarState): number {
    const { track } = this.ground;
    const speed = speedOf(car);
    const hold = this.hold(car);
    const { index } = this.ground.locate(car.x, car.y, car.place);
    // With less grip the braking has to start earlier.
    const reach = 0.12 + (1 - hold) * 1.6;
    let most = Infinity;
    for (let s = 0; s <= reach; s += 0.12) most = Math.min(most, this.safe.speed[(index + Math.round((speed * s) / track.gap)) % track.count]);
    return most * Math.sqrt(hold);
  }

  /** What the driver asked for, with the brakes added where the car is too fast. */
  assist(raw: RawInput, car: CarState): RawInput {
    const over = speedOf(car) - this.allowed(car);
    if (over <= -0.5 || speedOf(car) < 9) return raw;
    const brake = clamp((over + 0.2) / 3.5, 0, 0.9);
    return { ...raw, throttle: over > 0 ? 0 : raw.throttle * clamp(-over * 2, 0, 1), brake: Math.max(raw.brake, brake) };
  }

  /**
   * Steering that follows the road. Left and right move the car across the road
   * instead of turning the wheel, and fade out toward the edge. It hands the wheel
   * back in reverse, when nearly stopped, and to anyone far off the road. With
   * `pitsByHand` it also lets go of a car that steers into the pits.
   */
  guide(raw: RawInput, car: CarState, pitsByHand = false): RawInput {
    const t = this.ground.track;
    const speed = speedOf(car);
    if (speed < 4 || car.gear === REVERSE) return raw;
    const { index, side } = this.ground.locate(car.x, car.y, car.place);
    const lean = wrapAngle(car.heading - t.heading[index]);
    const room = t.half[index] - EDGE;
    if (Math.abs(side) > t.half[index] + 5 || Math.abs(lean) > 1) return raw;
    if (pitsByHand) {
      const past = (index - t.pit.from + 25 + t.count) % t.count;
      if (past < t.pit.span + 25 && (raw.steer * t.pit.sign > 0 || side * t.pit.sign > t.half[index] - 1)) return raw;
    }
    // Too far over: come back, at a speed that depends on how far.
    const back = Math.abs(side) > room ? -Math.sign(side) * Math.min(4, 1.5 * (Math.abs(side) - room)) : 0;
    const outward = raw.steer * side > 0;
    const across = back + ACROSS * raw.steer * (outward ? clamp((room - Math.abs(side)) / 1.5, 0, 1) : 1);
    const cos = Math.cos(t.heading[index]);
    const sin = Math.sin(t.heading[index]);
    const drift = car.vy * cos - car.vx * sin;
    // The bend a moment ahead, because the car takes a moment to answer.
    const bend = t.curve[(index + Math.round((speed * 0.12) / t.gap)) % t.count];
    const push = (speed * speed * bend) / Math.max(0.5, 1 - side * bend) + 3.5 * (across - drift) + GRAVITY * t.tilt[index];
    return { ...raw, guided: true, steer: steerForForce(car, push, this.c) };
  }
}
