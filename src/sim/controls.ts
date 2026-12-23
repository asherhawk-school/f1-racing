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
  source: 'keys' | 'pad';
  steer: number;
  throttle: number;
  brake: number;
}

export const IDLE: RawInput = { source: 'keys', steer: 0, throttle: 0, brake: 0 };

export function shapeControls(out: Controls, raw: RawInput, speed: number, c: Config): void {
  if (raw.source === 'pad') {
    const g = c.gamepad;
    const size = clamp((Math.abs(raw.steer) - g.deadzone) / (1 - g.deadzone), 0, 1);
    const target = Math.sign(raw.steer) * Math.pow(size, g.curve);
    out.steer = approach(out.steer, target, g.smoothing * STEP);
    out.throttle = clamp(raw.throttle, 0, 1);
    out.brake = clamp(raw.brake, 0, 1);
    return;
  }
  const k = c.keyboard;
  const soften = 1 - k.steerSpeedSoftening * clamp(speed / (300 / 3.6), 0, 1);
  // Letting go, or pressing the other way, moves faster than adding steering.
  const returning = raw.steer === 0 || raw.steer * out.steer < 0;
  out.steer = approach(out.steer, raw.steer, (returning ? k.steerBack : k.steerIn) * soften * STEP);
  out.throttle = approach(out.throttle, raw.throttle, (raw.throttle > out.throttle ? k.throttleUp : k.throttleDown) * STEP);
  out.brake = approach(out.brake, raw.brake, (raw.brake > out.brake ? k.brakeUp : k.brakeDown) * STEP);
}
