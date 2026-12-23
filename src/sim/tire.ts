/**
 * Slip is measured in "peaks": 1 means the tire is slipping by exactly the
 * amount that gives the most grip, 2 means twice that.
 */

/** Share of peak grip at a given slip. Rises smoothly to 1, then falls toward slideGrip. */
export function gripCurve(slip: number, slideGrip: number, falloff: number): number {
  if (slip <= 1) return (2 * slip) / (1 + slip * slip);
  const past = 1 + (slip - 1) * falloff;
  return slideGrip + ((1 - slideGrip) * 2 * past) / (1 + past * past);
}

/** gripCurve(slip) / slip, which stays finite as slip goes to zero. */
export function gripPerSlip(slip: number, slideGrip: number, falloff: number): number {
  if (slip <= 1) return 2 / (1 + slip * slip);
  return gripCurve(slip, slideGrip, falloff) / slip;
}
