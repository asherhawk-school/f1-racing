/**
 * Drives a learned line. It only ever turns the wheel and presses the pedals of
 * the same car the player has, with every driving help switched off.
 */
import { GRAVITY, type Config } from '../config';
import { speedOf, type CarState, type Controls, type Help } from '../sim/car';
import { clamp, wrapAngle } from '../sim/math';
import type { Start } from '../sim/simulation';
import { steerForForce } from '../sim/testDriver';
import type { TrackGround } from '../track/ground';
import { makePlan, type Plan, type Skill } from './line';

export const AI_HELP: Help = { traction: 0, brakes: false, slide: false };
/** In traffic it may use slide help, which the player has on from the start. */
export const RACE_HELP: Help = { traction: 0, brakes: false, slide: true };

/** How close to its limit the driver goes. The physics is the same at every level. */
export const LEVELS = [0.72, 0.8, 0.87, 0.94, 1] as const;

/** The pedals that push the car this hard, N. Low gears limit the push at low speed, power limits it at high speed. */
export function pedals(force: number, speed: number, c: Config): { throttle: number; brake: number } {
  const most = Math.min(c.car.maxDriveForce, c.car.power / Math.max(speed, 1));
  // Lifting off already slows the car a little, so the brake only does the rest.
  if (force >= -c.car.coastForce) return { throttle: clamp((force + c.car.coastForce) / (most + c.car.coastForce), 0, 1), brake: 0 };
  return { throttle: 0, brake: clamp((-force - c.car.coastForce) / c.brakes.maxForce, 0, 1) };
}

export class AiDriver {
  readonly plan: Plan;

  constructor(private readonly ground: TrackGround, skill: Skill, private readonly c: Config, limit = 1) {
    this.plan = makePlan(ground.track, skill, c, limit);
  }

  /** Already up to speed and on the line at this sample. */
  startAt(i: number): Start {
    const t = this.ground.track;
    const side = this.plan.side[i];
    return {
      x: t.x[i] - Math.sin(t.heading[i]) * side, y: t.y[i] + Math.cos(t.heading[i]) * side,
      heading: this.plan.heading[i], speed: this.plan.speed[i], place: i,
    };
  }

  drive(car: CarState): Controls {
    const { plan, c } = this;
    const t = this.ground.track;
    const speed = speedOf(car);
    const { index, part, side } = this.ground.locate(car.x, car.y, car.place);
    const ahead = (seconds: number) => (index + Math.round(part + (speed * seconds) / t.gap)) % t.count;

    const near = ahead(0.05);
    const off = side - (plan.side[index] + (plan.side[(index + 1) % t.count] - plan.side[index]) * part);
    const drifting = speed * Math.sin(wrapAngle(Math.atan2(car.vy, car.vx) - plan.heading[index]));
    const wanted = speed * speed * plan.curve[near] + GRAVITY * t.tilt[near] - 5 * off - 4.5 * drifting;
    const steer = steerForForce(car, wanted, c);

    const soon = ahead(0.03);
    const drag = 0.5 * c.aero.airDensity * c.aero.dragArea * speed * speed;
    const accel = plan.accel[soon] + 5 * (plan.speed[soon] - speed);
    const force = c.car.mass * (accel + GRAVITY * t.slope[index]) + drag;
    return { steer, ...pedals(force, speed, c) };
  }
}
