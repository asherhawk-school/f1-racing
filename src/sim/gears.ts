/**
 * The gearbox.
 *
 * With automatic gears the engine always gives its full power, as if every
 * shift were perfect. Shifting by hand gives the same power inside the engine's
 * best range and less outside it, so it is never faster, only more to do.
 */
import type { Config } from '../config';
import { KMH, clamp } from './math';

export const GEARS = 8;
export const REVERSE = -1;

/** Road speed at the rev limit in this gear, m/s. */
export function gearTop(gear: number, c: Config): number {
  const { firstTop, lastTop, reverseTop } = c.gearbox;
  if (gear === REVERSE) return reverseTop / KMH;
  return (firstTop * (lastTop / firstTop) ** ((gear - 1) / (GEARS - 1))) / KMH;
}

/** Engine speed as a share of the rev limit. Can go above 1 when the wheels drive the engine. */
export const revs = (gear: number, wheelSpeed: number, c: Config): number => Math.abs(wheelSpeed) / gearTop(gear, c);

/** Share of full power the engine gives at this engine speed. */
export function powerShare(rev: number, c: Config): number {
  if (rev >= 1) return clamp(1 - (rev - 1) / 0.015, 0, 1);
  return Math.min(1, (rev / c.gearbox.bandFrom) ** 1.6);
}

/** Pulling away, the clutch slips and keeps the engine at this share of the rev limit. */
const CLUTCH = 0.42;

/** Push at the wheels in a gear with the throttle open, N. */
export function gearForce(gear: number, wheelSpeed: number, c: Config): number {
  const rev = Math.max(CLUTCH, revs(gear, wheelSpeed, c));
  return (c.car.power * powerShare(rev, c)) / Math.max(1, rev * gearTop(gear, c));
}

/** The gear an automatic gearbox would be in. Waits a little before going back, so it does not hunt. */
export function autoGear(gear: number, wheelSpeed: number, c: Config): number {
  let g = clamp(gear, 1, GEARS);
  while (g < GEARS && wheelSpeed > gearTop(g, c) * 0.965) g++;
  while (g > 1 && wheelSpeed < gearTop(g - 1, c) * 0.83) g--;
  return g;
}

/** Engine speed for the dial and the sound, rpm. */
export const rpmOf = (gear: number, wheelSpeed: number, throttle: number, c: Config): number =>
  Math.max(c.gearbox.idle + throttle * 1500, Math.min(1.02, revs(gear, wheelSpeed, c)) * c.gearbox.redline);
