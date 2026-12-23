/** Gamepad driving: left stick steers, right trigger is throttle, left trigger is brake. */
import type { RawInput } from '../sim/controls';

export type PadButton = 'reset' | 'restart' | 'traction' | 'brakes' | 'slide' | 'pause';

/** Button numbers from the standard Gamepad API layout. */
const BUTTONS: Record<number, PadButton> = {
  3: 'reset', // Y / triangle
  4: 'brakes', // LB / L1
  5: 'traction', // RB / R1
  2: 'slide', // X / square
  8: 'restart', // View / share
  9: 'pause', // Start / options
};

export class GamepadInput {
  connected = false;
  private wasDown = new Set<number>();

  /** Read the pad once per frame. Returns null when there is no pad or nobody is touching it. */
  poll(onButton: (button: PadButton) => void): RawInput | null {
    const pad = [...(navigator.getGamepads?.() ?? [])].find((p) => p?.connected && p.mapping === 'standard');
    this.connected = !!pad;
    if (!pad) return null;
    for (const key of Object.keys(BUTTONS)) {
      const n = Number(key);
      const down = pad.buttons[n]?.pressed ?? false;
      if (down && !this.wasDown.has(n)) onButton(BUTTONS[n]);
      if (down) this.wasDown.add(n);
      else this.wasDown.delete(n);
    }
    const steer = -(pad.axes[0] ?? 0); // stick right is +1, but steering right is negative
    const throttle = pad.buttons[7]?.value ?? 0;
    const brake = pad.buttons[6]?.value ?? 0;
    const touched = Math.abs(steer) > 0.15 || throttle > 0.05 || brake > 0.05;
    return touched ? { source: 'pad', steer, throttle, brake } : { source: 'pad', steer: 0, throttle: 0, brake: 0 };
  }

  /** strong is the low, heavy motor. weak is the high buzz. Both 0 to 1. */
  rumble(strong: number, weak: number): void {
    for (const pad of navigator.getGamepads?.() ?? []) {
      if (!pad?.connected || !pad.vibrationActuator) continue;
      void pad.vibrationActuator
        .playEffect('dual-rumble', { duration: 60, strongMagnitude: strong, weakMagnitude: weak })
        .catch(() => undefined);
    }
  }
}
