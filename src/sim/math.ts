export const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const DEG = Math.PI / 180;
export const KMH = 3.6;

/** Move `from` toward `to` by at most `maxDelta`. */
export const approach = (from: number, to: number, maxDelta: number) =>
  to > from ? Math.min(to, from + maxDelta) : Math.max(to, from - maxDelta);

/** Wrap an angle to -PI..PI. */
export function wrapAngle(a: number): number {
  const t = (a + Math.PI) % (2 * Math.PI);
  return (t < 0 ? t + 2 * Math.PI : t) - Math.PI;
}
