/** Two cars touching. Both are rectangles, nothing breaks, and both feel the same push. */
import type { Config } from '../config';
import { BODY, type CarState } from './car';

const LONG = (BODY.front + BODY.rear) / 2;
const MIDDLE = (BODY.front - BODY.rear) / 2;
const WIDE = BODY.half;
const REACH = 2 * Math.hypot(LONG, WIDE);

interface Box { x: number; y: number; cos: number; sin: number }

const boxOf = (car: CarState): Box => {
  const cos = Math.cos(car.heading);
  const sin = Math.sin(car.heading);
  return { x: car.x + MIDDLE * cos, y: car.y + MIDDLE * sin, cos, sin };
};

/** Half the size of a box measured along a direction. */
const extent = (b: Box, nx: number, ny: number) =>
  LONG * Math.abs(b.cos * nx + b.sin * ny) + WIDE * Math.abs(-b.sin * nx + b.cos * ny);

const inside = (b: Box, x: number, y: number) => {
  const dx = x - b.x;
  const dy = y - b.y;
  return Math.abs(dx * b.cos + dy * b.sin) <= LONG + 0.01 && Math.abs(-dx * b.sin + dy * b.cos) <= WIDE + 0.01;
};

/** Push two overlapping cars apart. Returns how fast they came together, m/s, or 0 if they do not touch. */
export function collide(a: CarState, b: CarState, c: Config): number {
  if (Math.abs(a.x - b.x) > REACH + 1 || Math.abs(a.y - b.y) > REACH + 1) return 0;
  const A = boxOf(a);
  const B = boxOf(b);
  const dx = B.x - A.x;
  const dy = B.y - A.y;
  // Two rectangles are apart if any of their four side directions separates them.
  let depth = Infinity;
  let nx = 0;
  let ny = 0;
  for (const [ax, ay] of [[A.cos, A.sin], [-A.sin, A.cos], [B.cos, B.sin], [-B.sin, B.cos]]) {
    const apart = dx * ax + dy * ay;
    const overlap = extent(A, ax, ay) + extent(B, ax, ay) - Math.abs(apart);
    if (overlap <= 0) return 0;
    if (overlap < depth) {
      depth = overlap;
      nx = apart < 0 ? -ax : ax;
      ny = apart < 0 ? -ay : ay;
    }
  }
  // They touch around the corners that are inside the other car.
  let px = 0;
  let py = 0;
  let corners = 0;
  for (const [from, into] of [[A, B], [B, A]]) {
    for (const u of [-LONG, LONG]) {
      for (const w of [-WIDE, WIDE]) {
        const x = from.x + u * from.cos - w * from.sin;
        const y = from.y + u * from.sin + w * from.cos;
        if (!inside(into, x, y)) continue;
        px += x; py += y; corners++;
      }
    }
  }
  if (corners) { px /= corners; py /= corners; } else { px = (A.x + B.x) / 2; py = (A.y + B.y) / 2; }

  // Move both apart, half each.
  a.x -= (nx * depth) / 2; a.y -= (ny * depth) / 2;
  b.x += (nx * depth) / 2; b.y += (ny * depth) / 2;

  const m = c.car.mass;
  const inertia = c.car.yawInertia;
  const ax = px - a.x; const ay = py - a.y;
  const bx = px - b.x; const by = py - b.y;
  // Speed of a against b at the point of contact.
  const vx = a.vx - a.yawRate * ay - (b.vx - b.yawRate * by);
  const vy = a.vy + a.yawRate * ax - (b.vy + b.yawRate * bx);
  const closing = vx * nx + vy * ny;
  if (closing <= 0) return 0;
  const softness = (ux: number, uy: number) => 2 / m + ((ax * uy - ay * ux) ** 2 + (bx * uy - by * ux) ** 2) / inertia;
  const push = ((1 + c.traffic.contactBounce) * closing) / softness(nx, ny);
  const tx = -ny;
  const ty = nx;
  const most = c.traffic.contactRub * push;
  const rub = Math.min(most, Math.max(-most, (vx * tx + vy * ty) / softness(tx, ty)));
  const jx = push * nx + rub * tx;
  const jy = push * ny + rub * ty;
  a.vx -= jx / m; a.vy -= jy / m;
  a.yawRate -= (ax * jy - ay * jx) / inertia;
  b.vx += jx / m; b.vy += jy / m;
  b.yawRate += (bx * jy - by * jx) / inertia;
  a.bump = Math.max(a.bump, closing);
  b.bump = Math.max(b.bump, closing);
  return closing;
}
