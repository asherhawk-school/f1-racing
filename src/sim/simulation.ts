import { type Config } from '../config';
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
    shapeControls(this.controls, raw, speedOf(this.car), this.config);
    this.stepShaped();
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
