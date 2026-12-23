/** Gamepad driving: left stick steers, right trigger is throttle, left trigger is brake. */
import type { RawInput } from '../sim/controls';

export type PadButton = 'reset' | 'restart' | 'gearUp' | 'gearDown' | 'view' | 'lookBack' | 'pause' | 'box' | 'tires';

/** Button numbers from the standard Gamepad API layout. */
const BUTTONS: Record<number, PadButton> = {
  3: 'reset', // Y / triangle
  4: 'gearDown', // LB / L1
  5: 'gearUp', // RB / R1
  2: 'view', // X / square
  1: 'lookBack', // B / circle
  12: 'box', // D-pad up
  13: 'tires', // D-pad down
  8: 'restart', // View / share
  9: 'pause', // Start / options
};

export class GamepadInput {
  connected = false;
  private wasDown = new Set<number>();

  /** Read the pad once per frame. Returns null when there is no pad or nobody is touching it. */
  poll(onButton: (button: PadButton) => void, skip: string | null = null): RawInput | null {
    const pad = [...(navigator.getGamepads?.() ?? [])].find((p) => p?.connected && p.mapping === 'standard' && p.id !== skip);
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

  /** Whether a button is held right now. */
  holds(button: PadButton): boolean {
    const n = Number(Object.keys(BUTTONS).find((k) => BUTTONS[Number(k)] === button));
    return this.wasDown.has(n);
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
