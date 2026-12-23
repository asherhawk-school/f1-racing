/**
 * A simple driver that runs the corner and top speed checks.
 *
 * It uses the same steering, throttle and brake as the player, with all help
 * switched off, so what it measures is the car and nothing else.
 */
import { GRAVITY, STEP, defaultConfig, type Config } from '../config';
import { cornerLimit, speedOf, steeringLimit, type CarState, type Controls } from './car';
import { DEG, KMH, clamp, wrapAngle } from './math';
import { Simulation } from './simulation';

export interface Circle {
  x: number;
  y: number;
  radius: number;
}

/** Meters outside (+) or inside (-) the painted line. */
export const circleError = (car: CarState, circle: Circle) =>
  Math.hypot(car.x - circle.x, car.y - circle.y) - circle.radius;

/** Where to put a car so it is already on the circle, going round to the left. */
export const circleStart = (circle: Circle, speed: number) => ({
  x: circle.x + circle.radius, y: circle.y, heading: Math.PI / 2, speed,
});

/** The steering that makes the front tires push sideways this hard, in m/s2, positive left. */
export function steerForForce(car: CarState, wanted: number, c: Config): number {
  const speed = speedOf(car);
  // Turn the wanted force into a front slip angle by running the grip curve backward.
  const share = clamp(wanted / cornerLimit(c, speed, car.gripFront), -0.999, 0.999);
  const peaks = Math.abs(share) < 1e-4 ? 0 : (1 - Math.sqrt(1 - share * share)) / share;
  const toFront = c.car.wheelbase * (1 - c.car.frontWeight);
  const cos = Math.cos(car.heading);
  const sin = Math.sin(car.heading);
  const forward = car.vx * cos + car.vy * sin;
  const side = -car.vx * sin + car.vy * cos;
  const travel = Math.atan2(side + car.yawRate * toFront, Math.max(forward, 1));
  return clamp((travel + peaks * c.tire.peakAngleFront * DEG) / steeringLimit(c, speed, car.gripFront), -1, 1);
}

/** Steering that follows a circle to the left. */
export function steerCircle(car: CarState, circle: Circle, c: Config): number {
  const speed = speedOf(car);
  const out = circleError(car, circle);
  const around = Math.atan2(car.y - circle.y, car.x - circle.x) + Math.PI / 2;
  const drift = speed * Math.sin(wrapAngle(around - Math.atan2(car.vy, car.vx))); // m/s outward
  const wanted = (speed * speed) / circle.radius + 6 * out + 5 * drift;

  return steerForForce(car, wanted, c);
}

/** Follows a circle while creeping up in speed until the car can no longer hold it. */
export class CircleDriver {
  private target: number;
  private trim = 0;
  /** Fastest speed so far with the car on the line, m/s. */
  best = 0;
  lost = false;

  constructor(readonly circle: Circle, private readonly c: Config, startSpeed: number, private readonly ramp = 0.25) {
    this.target = startSpeed;
  }

  drive(car: CarState): Controls {
    const speed = speedOf(car);
    const out = circleError(car, this.circle);
    if (Math.abs(out) < 1 && !this.lost) this.best = Math.max(this.best, speed);
    if (out > 4) this.lost = true;
    if (this.target - speed < 0.5) this.target += this.ramp * STEP;
    const error = this.target - speed;
    this.trim = clamp(this.trim + error * 0.6 * STEP, -0.2, 0.5);
    const drag = 0.5 * this.c.aero.airDensity * this.c.aero.dragArea * speed * speed;
    const push = drag + this.c.car.mass * error * 1.5;
    const throttle = (push * speed) / this.c.car.power + this.trim;
    return { steer: steerCircle(car, this.circle, this.c), throttle: clamp(throttle, 0, 1), brake: 0 };
  }
}

/** Speed from the plan's hand formula, before any losses. Infinity means flat out. */
export function formulaCornerSpeed(c: Config, radius: number): number {
  const m = c.car.mass;
  const k = 0.5 * c.aero.airDensity * c.aero.downforceArea;
  const left = m / radius - c.tire.grip * k;
  return left <= 0 ? Infinity : Math.sqrt((c.tire.grip * m * GRAVITY) / left);
}

/** Fastest the car really holds a circle, km/h. */
export function measureCorner(radius: number, c: Config = defaultConfig()): number {
  const circle = { x: 0, y: 0, radius };
  const from = Math.min(formulaCornerSpeed(c, radius), 60) * 0.75;
  const sim = new Simulation(c, circleStart(circle, from), { traction: 0, brakes: false, slide: false });
  const driver = new CircleDriver(circle, c, from);
  for (let i = 0; i < 120 * 240 && !driver.lost; i++) sim.stepWith(driver.drive(sim.car));
  return driver.best * KMH;
}

/** Hold the throttle wide open round a circle for a minute. */
export function measureFlatOut(radius: number, c: Config = defaultConfig()): { held: boolean; kmh: number } {
  const circle = { x: 0, y: 0, radius };
  const sim = new Simulation(c, circleStart(circle, 50), { traction: 0, brakes: false, slide: false });
  let worst = 0;
  for (let i = 0; i < 120 * 60; i++) {
    sim.stepWith({ steer: steerCircle(sim.car, circle, c), throttle: 1, brake: 0 });
    worst = Math.max(worst, Math.abs(circleError(sim.car, circle)));
  }
  return { held: worst < 2, kmh: speedOf(sim.car) * KMH };
}

/** Top speed on an endless straight, km/h. */
export function measureTopSpeed(c: Config = defaultConfig()): number {
  const sim = new Simulation(c, { x: 0, y: 0, heading: 0, speed: 60 }, { traction: 0, brakes: false, slide: false });
  for (let i = 0; i < 120 * 90; i++) sim.stepWith({ steer: 0, throttle: 1, brake: 0 });
  return speedOf(sim.car) * KMH;
}
