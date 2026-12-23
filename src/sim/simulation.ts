import { STEP, type Config } from '../config';
import { GEARS, REVERSE, revs } from './gears';
import { createCar, speedOf, stepCar, type CarState, type Controls, type Help } from './car';
import { shapeControls, type RawInput } from './controls';
import { FLAT, type Ground } from './ground';

export interface Start {
  x: number;
  y: number;
  heading: number;
  speed?: number;
  /** Where on the track this is, from Track.nearest. */
  place?: number;
}

/** One car plus its controls. The browser and the tests both drive the car through this. */
export class Simulation {
  car: CarState;
  readonly controls: Controls = { steer: 0, throttle: 0, brake: 0 };
  readonly help: Help;
  steps = 0;

  constructor(readonly config: Config, private start: Start, help: Partial<Help> = {},
    readonly ground: Ground = FLAT) {
    this.help = { traction: 1, brakes: true, slide: true, ...help };
    this.car = createCar(config, start.x, start.y, start.heading, start.speed ?? 0, ground, start.place ?? 0);
  }

  /** One fixed step from raw keys or sticks. */
  stepRaw(raw: RawInput): void {
    const { car } = this;
    if (!this.help.manual) this.reverseWhenAsked(raw);
    // In reverse the brake pedal drives backward and the throttle stops the car, unless gears are shifted by hand.
    const swap = car.gear === REVERSE && !this.help.manual;
    shapeControls(this.controls, swap ? { ...raw, throttle: raw.brake, brake: raw.throttle } : raw, speedOf(car), this.config);
    this.stepShaped();
  }

  private heldFor = 0;

  /** Holding the brake at a standstill picks reverse. Pressing the throttle goes forward again. */
  private reverseWhenAsked(raw: RawInput): void {
    const { car } = this;
    const speed = speedOf(car);
    if (car.gear === REVERSE) {
      if (raw.throttle > 0.1 && speed < 1.5) car.gear = 1;
      return;
    }
    this.heldFor = speed < 0.5 && raw.brake > 0.5 && raw.throttle < 0.1 ? this.heldFor + STEP : 0;
    if (this.heldFor > 0.45) { car.gear = REVERSE; this.heldFor = 0; }
  }

  /** One gear up or down by hand. The gearbox refuses a gear that would over-rev the engine. */
  shift(by: 1 | -1): boolean {
    const { car, config } = this;
    if (!this.help.manual) return false;
    const rolling = ((car.wheels[2].spin + car.wheels[3].spin) / 2) * config.tire.radius;
    const next = car.gear === REVERSE ? 1 : car.gear === 1 && by < 0 ? REVERSE : car.gear + by;
    if (next > GEARS || (next === REVERSE && speedOf(car) > 2)) return false;
    if (by < 0 && next > 0 && revs(next, rolling, config) > 1.02) return false;
    car.gear = next;
    return true;
  }

  /** One fixed step from controls that are already smooth, such as an AI driver's. */
  stepWith(controls: Controls): void {
    Object.assign(this.controls, controls);
    this.stepShaped();
  }

  private stepShaped(): void {
    stepCar(this.car, this.controls, this.help, this.config, this.ground);
    this.steps++;
  }

  reset(start: Start = this.start): void {
    this.start = start;
    const { tires } = this.car; // moving a car does not change its tires
    this.car = createCar(this.config, start.x, start.y, start.heading, start.speed ?? 0, this.ground, start.place ?? 0);
    this.car.tires = tires;
    Object.assign(this.controls, { steer: 0, throttle: 0, brake: 0 });
    this.steps = 0;
  }
}
