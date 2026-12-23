/** Notices when a car is following a painted circle and records the best speed it held. */
import { STEPS_PER_SECOND } from '../config';
import { speedOf, type CarState } from './car';
import { circleError, type Circle } from './testDriver';

const HOLD_STEPS = 2 * STEPS_PER_SECOND;
const ON_LINE = 1.5; // meters either side of the paint

export class CircleWatch<C extends Circle> {
  current: C | null = null;
  /** Best speed held for two full seconds on each circle, m/s. */
  readonly best = new Map<C, number>();
  private recent: number[] = [];

  constructor(private readonly circles: C[]) {}

  /** Call once per fixed step. */
  update(car: CarState): void {
    const speed = speedOf(car);
    const on = speed > 5 ? this.circles.find((c) => Math.abs(circleError(car, c)) < ON_LINE && this.isFollowing(car, c)) : undefined;
    if (!on || on !== this.current) this.recent = [];
    this.current = on ?? null;
    if (!on) return;
    this.recent.push(speed);
    if (this.recent.length > HOLD_STEPS) this.recent.shift();
    if (this.recent.length === HOLD_STEPS) {
      const held = Math.min(...this.recent);
      if (held > (this.best.get(on) ?? 0)) this.best.set(on, held);
    }
  }

  /** Seconds on the current circle, up to the two needed. */
  get heldFor(): number {
    return this.recent.length / STEPS_PER_SECOND;
  }

  /** True when moving along the circle instead of just crossing it. */
  private isFollowing(car: CarState, c: Circle): boolean {
    const dx = car.x - c.x;
    const dy = car.y - c.y;
    const outward = (car.vx * dx + car.vy * dy) / Math.hypot(dx, dy);
    return Math.abs(outward) < 0.35 * speedOf(car);
  }
}
