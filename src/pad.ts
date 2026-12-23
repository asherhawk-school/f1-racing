/** What is painted on the test pad, in ground coordinates (meters). Shared by the graphics and the lap-free "circle" readout. */
import type { Circle } from './sim/testDriver';

export const START = { x: 0, y: 0, heading: 0 };

const CENTER = { x: 190, y: 235 };

export interface PadCircle extends Circle {
  name: string;
  target: number; // km/h from the plan, Infinity = flat out
  color: number;
}

export const CIRCLES: PadCircle[] = [
  { ...CENTER, radius: 30, name: '30 m', target: 88, color: 0xffc83d },
  { ...CENTER, radius: 50, name: '50 m', target: 123, color: 0xff7a45 },
  { ...CENTER, radius: 100, name: '100 m', target: 225, color: 0xf2f2f2 },
  { ...CENTER, radius: 175, name: '175 m', target: Infinity, color: 0x59c8ff },
];

/** The parking lot: a rectangle of painted bays to the right of the start. */
export const LOT = { x0: -30, x1: 210, y0: -150, y1: -24 };

/** The straight, for top speed and braking. */
export const STRAIGHT = { x0: -20, x1: 4000, halfWidth: 7 };
