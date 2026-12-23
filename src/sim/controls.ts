/**
 * Turns raw keys or stick positions into smooth controls.
 *
 * This runs inside the fixed step, so ramps take the same time at any frame rate.
 */
import { STEP, type Config } from '../config';
import { approach, clamp } from './math';
import type { Controls } from './car';

/** What the player is physically doing right now. */
export interface RawInput {
  source: 'keys' | 'pad' | 'wheel';
  steer: number;
  throttle: number;
  brake: number;
  /** The player's own steering setting. 1 is normal, higher reacts faster. */
  quick?: number;
  /** The steering help worked this out, so it goes straight to the front wheels. */
  guided?: boolean;
}

export const IDLE: RawInput = { source: 'keys', steer: 0, throttle: 0, brake: 0 };

export function shapeControls(out: Controls, raw: RawInput, speed: number, c: Config): void {
  shape(out, raw, speed, c);
  if (raw.guided) out.steer = clamp(raw.steer, -1, 1);
}

function shape(out: Controls, raw: RawInput, speed: number, c: Config): void {
  const quick = raw.quick ?? 1;
  if (raw.source === 'wheel') {
    // A real wheel is already smooth, so it goes straight to the car.
    out.steer = clamp(raw.steer, -1, 1);
    out.throttle = clamp(raw.throttle, 0, 1);
    out.brake = clamp(raw.brake, 0, 1);
    return;
  }
  if (raw.source === 'pad') {
    const g = c.gamepad;
    const size = clamp((Math.abs(raw.steer) - g.deadzone) / (1 - g.deadzone), 0, 1);
    const target = Math.sign(raw.steer) * Math.pow(size, g.curve / quick);
    out.steer = approach(out.steer, target, g.smoothing * STEP);
    out.throttle = clamp(raw.throttle, 0, 1);
    out.brake = clamp(raw.brake, 0, 1);
    return;
  }
  const k = c.keyboard;
  const soften = 1 - k.steerSpeedSoftening * clamp(speed / (300 / 3.6), 0, 1);
  // Letting go, or pressing the other way, moves faster than adding steering.
  const returning = raw.steer === 0 || raw.steer * out.steer < 0;
  out.steer = approach(out.steer, raw.steer, (returning ? k.steerBack : k.steerIn) * soften * quick * STEP);
  out.throttle = approach(out.throttle, raw.throttle, (raw.throttle > out.throttle ? k.throttleUp : k.throttleDown) * STEP);
  out.brake = approach(out.brake, raw.brake, (raw.brake > out.brake ? k.brakeUp : k.brakeDown) * STEP);
}
