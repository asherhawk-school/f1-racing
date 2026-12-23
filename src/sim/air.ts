/**
 * Slipstream and dirty air.
 *
 * A car leaves a wake that follows the road behind it. Driving in it cuts drag,
 * which helps on straights, and cuts downforce, which hurts in corners.
 */
import type { Config } from '../config';
import { BODY, speedOf, type CarState } from './car';

/** Where a car is on the lap. */
export interface OnTrack {
  car: CarState;
  /** Meters round the lap from the start line. */
  along: number;
  /** Meters left of the middle of the road. */
  side: number;
}

/** Signed distance from a to b round a lap, the short way. Positive when b is ahead. */
export function lapGap(a: number, b: number, length: number): number {
  let d = (b - a) % length;
  if (d > length / 2) d -= length;
  if (d < -length / 2) d += length;
  return d;
}

/** How strong the wake is, 0 to 1, this far behind the tail and this far to the side. */
export function wakeAt(behind: number, side: number, c: Config): number {
  if (behind < -BODY.rear) return 0;
  const { wakeLength, wakeWidth, wakeSpread } = c.traffic;
  const back = Math.max(0, behind);
  const wide = wakeWidth + wakeSpread * back;
  return Math.exp(-back / wakeLength) * Math.exp(-((side / wide) ** 2) / 2);
}

/** Work out the air every car is in. */
export function updateAir(cars: readonly OnTrack[], length: number, c: Config): void {
  const { dragCut, downforceCut, frontCut } = c.traffic;
  for (const me of cars) {
    let calm = 1; // share of the air nobody ahead has stirred up
    for (const other of cars) {
      if (other === me) continue;
      const behind = lapGap(me.along, other.along, length) - BODY.front - BODY.rear;
      if (behind < -BODY.rear || behind > 5 * c.traffic.wakeLength) continue;
      // A slow car leaves almost no wake.
      const speed = speedOf(other.car);
      calm *= 1 - wakeAt(behind, me.side - other.side, c) * Math.min(1, speed / 30);
    }
    const stirred = 1 - calm;
    me.car.air.drag = 1 - dragCut * stirred;
    me.car.air.down = 1 - downforceCut * stirred;
    me.car.air.front = 1 - frontCut * stirred;
  }
}
