/** The raw engine note, worked out number by number: six exhaust pulses per cycle, none quite the same. */
import { randomFrom } from '../track/forest';

/** Engine speed the loop is recorded at, rpm. Played faster or slower it follows the engine. */
export const LOOP_RPM = 9000;
const CYLINDERS = 6;
const CYCLES = 14;

/** Pulses per second at this engine speed. A four-stroke fires every cylinder once in two turns. */
export const firingRate = (rpm: number) => (rpm / 60) * (CYLINDERS / 2);

/** `load` 1 is full throttle: sharp and bright. 0 is a closed throttle: soft with some crackle. */
export function engineLoop(sampleRate: number, load: number): Float32Array<ArrayBuffer> {
  const random = randomFrom(load > 0.5 ? 11 : 23);
  const period = (sampleRate * 60) / LOOP_RPM / (CYLINDERS / 2);
  const total = Math.round(period * CYLINDERS * CYCLES);
  const out = new Float32Array(total);
  // Pipes that ring after each pulse: frequency, how quickly they fade, and how loud.
  const pipes = load > 0.5
    ? [[230, 160, 1], [520, 260, 0.75], [1150, 420, 0.5], [2300, 700, 0.3], [4100, 1300, 0.14]]
    : [[190, 120, 1], [410, 220, 0.5], [900, 500, 0.16]];
  const uneven = Array.from({ length: CYLINDERS }, () => 0.86 + 0.28 * random());
  const reach = Math.ceil(sampleRate * 0.03);
  for (let k = 0; k < CYLINDERS * CYCLES; k++) {
    // One bank of cylinders sits slightly closer to the next than the other.
    const start = Math.round((k + (k % 2 ? 0.035 : 0) + (random() - 0.5) * 0.012) * period);
    const power = uneven[k % CYLINDERS] * (0.94 + 0.12 * random()) * (load <= 0.5 && random() < 0.06 ? 1.9 : 1);
    for (let j = 0; j < reach; j++) {
      const t = j / sampleRate;
      let v = 0;
      for (const [f, fade, loud] of pipes) v += loud * Math.exp(-fade * t) * Math.sin(2 * Math.PI * f * t);
      v += (random() - 0.5) * 0.5 * Math.exp(-900 * t) * load;
      out[(start + j + total) % total] += power * v;
    }
  }
  let sum = 0;
  for (const v of out) sum += v;
  const mean = sum / total;
  let peak = 0;
  for (let k = 0; k < total; k++) { out[k] -= mean; peak = Math.max(peak, Math.abs(out[k])); }
  for (let k = 0; k < total; k++) out[k] /= peak;
  return out;
}
