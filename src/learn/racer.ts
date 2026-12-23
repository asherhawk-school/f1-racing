/** One driver on the learning screen: a real car, really driven, from the start line. */
import { AI_HELP, AiDriver } from '../ai/driver';
import { runUp } from '../ai/attempt';
import type { Skill } from '../ai/line';
import type { Config } from '../config';
import type { CarPlace } from '../render/carModel';
import { LapTimer } from '../sim/lapTimer';
import { lerp, wrapAngle } from '../sim/math';
import { Simulation } from '../sim/simulation';
import type { TrackGround } from '../track/ground';

export class Racer {
  readonly sim: Simulation;
  finish: number | null = null;
  /** When each meter of the lap was reached, s. */
  private readonly reached: number[] = [];
  private readonly driver: AiDriver;
  private readonly timer: LapTimer;
  private previous: CarPlace;

  constructor(private readonly ground: TrackGround, skill: Skill, c: Config) {
    const { track } = ground;
    this.driver = new AiDriver(ground, skill, c);
    const from = runUp(ground);
    this.sim = new Simulation(c, this.driver.startAt(from), AI_HELP, ground);
    this.timer = new LapTimer(track.length, track.sectorEnds);
    this.timer.begin(from * track.gap);
    // Drive up to the line now, so every racer starts its lap at the same moment.
    for (let n = 0; n < 120 * 60 && !this.timer.running; n++) this.step();
    this.previous = this.place();
  }

  get time(): number {
    return this.finish ?? this.timer.time;
  }

  get progress(): number {
    return this.finish === null ? this.timer.progress : this.ground.track.length;
  }

  step(): void {
    this.previous = this.place();
    this.sim.stepWith(this.driver.drive(this.sim.car));
    const { car } = this.sim;
    for (const e of this.timer.update(this.ground.locate(car.x, car.y, car.place).along, false)) {
      if (e.type === 'lap') this.finish ??= e.time;
    }
    if (this.finish === null) while (this.reached.length <= this.timer.progress) this.reached.push(this.timer.time);
  }

  /** Seconds this racer needed to get this far into the lap, or null if it has not been there yet. */
  timeAt(progress: number): number | null {
    if (this.finish !== null && progress >= this.ground.track.length - 1) return this.finish;
    return this.reached[Math.floor(progress)] ?? null;
  }

  private place(): CarPlace {
    const { x, y, z, heading, slopeX, slopeY } = this.sim.car;
    return { x, y, z, heading, slopeX, slopeY };
  }

  /** Between the last two steps, for smooth drawing. */
  at(blend: number): CarPlace {
    const a = this.previous;
    const b = this.sim.car;
    return {
      x: lerp(a.x, b.x, blend), y: lerp(a.y, b.y, blend), z: lerp(a.z, b.z, blend),
      slopeX: lerp(a.slopeX, b.slopeX, blend), slopeY: lerp(a.slopeY, b.slopeY, blend),
      heading: a.heading + wrapAngle(b.heading - a.heading) * blend,
    };
  }
}
