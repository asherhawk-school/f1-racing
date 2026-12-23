/** Steering wheels, pedals and unusual controllers. Every make reports itself differently, so the player shows us once. */
import type { RawInput } from '../sim/controls';
import type { AxisUse, WheelSetup } from '../settings';
import { clamp } from '../sim/math';

const pads = (): Gamepad[] => [...(navigator.getGamepads?.() ?? [])].filter((p): p is Gamepad => !!p?.connected);

/** 0 at `from` and 1 at `to`. */
export const travel = (use: AxisUse, value: number): number => clamp((value - use.from) / (use.to - use.from), 0, 1);

export class WheelInput {
  private held = new Set<string>();

  /** Null when the wheel is not plugged in. `steering` above 1 needs less turning. */
  poll(setup: WheelSetup | null, steering: number, onShift: (by: 1 | -1) => void): RawInput | null {
    const pad = setup && pads().find((p) => p.id === setup.id);
    if (!pad) return null;
    for (const [button, by] of [[setup.up, 1], [setup.down, -1]] as const) {
      if (button === null) continue;
      const down = pad.buttons[button]?.pressed ?? false;
      const key = String(by);
      if (down && !this.held.has(key)) onShift(by);
      if (down) this.held.add(key); else this.held.delete(key);
    }
    const read = (use: AxisUse) => (use.index >= 100 ? pad.buttons[use.index - 100]?.value ?? 0 : pad.axes[use.index] ?? 0);
    const press = (use: AxisUse) => { const v = travel(use, read(use)); return v < 0.03 ? 0 : v; };
    return { source: 'wheel', steer: clamp((1 - 2 * travel(setup.steer, read(setup.steer))) * steering, -1, 1), throttle: press(setup.throttle), brake: press(setup.brake) };
  }
}

const STAGES = ['left', 'right', 'throttle', 'brake', 'up', 'down'] as const;
type Stage = (typeof STAGES)[number];
const ASK: Record<Stage, string> = {
  left: 'Turn the wheel all the way left and hold it', right: 'Now all the way right', throttle: 'Let go of the wheel, then press the throttle to the floor',
  brake: 'Now press the brake to the floor', up: 'Pull the paddle for a higher gear', down: 'Pull the paddle for a lower gear',
};

/** Asks for one control at a time and works out which axis moved. */
export class WheelWizard {
  private stage = 0;
  private rest: number[] | null = null;
  private pad: Gamepad | null = null;
  private steady = 0;
  private last = -1;
  private readonly found: Partial<Record<Stage, { index: number; value: number; from: number }>> = {};
  done: WheelSetup | null = null;

  get words(): string {
    return this.pad ? ASK[STAGES[this.stage]] : 'Plug in your wheel and press any button on it';
  }

  /** Paddles can be left out. */
  get optional(): boolean {
    return !!this.pad && this.stage >= 4;
  }

  skip(): void {
    if (this.optional) this.next();
  }

  /** Call every frame. */
  look(all = pads()): void {
    if (this.done) return;
    this.pad = this.pad ? all.find((p) => p.id === this.pad!.id) ?? null : all.find((p) => p.buttons.some((b) => b.pressed)) ?? null;
    if (!this.pad) { this.rest = null; return; }
    const { pad } = this;
    const stage = STAGES[this.stage];
    if (stage === 'up' || stage === 'down') {
      const index = pad.buttons.findIndex((b, k) => b.pressed && k !== this.found.up?.index && k + 100 !== this.found.throttle?.index && k + 100 !== this.found.brake?.index);
      if (index >= 0) { this.found[stage] = { index, value: 1, from: 0 }; this.next(); }
      return;
    }
    // Pedals can be axes or buttons with a depth. Buttons are numbered from 100.
    const now = [...pad.axes, ...Array(100 - pad.axes.length).fill(0), ...pad.buttons.map((b) => b.value)] as number[];
    if (!this.rest) {
      if (pad.buttons.some((b) => b.pressed)) return;
      this.rest = now;
      return;
    }
    let index = stage === 'right' ? this.found.left!.index : -1;
    if (index < 0) {
      let most = 0.45;
      now.forEach((v, k) => {
        const moved = Math.abs(v - this.rest![k]);
        const taken = k === this.found.left?.index || k === this.found.throttle?.index;
        if (moved > most && !(taken && stage !== 'left')) { most = moved; index = k; }
      });
    }
    if (index < 0) { this.steady = 0; return; }
    const opposite = stage !== 'right' || (now[index] - this.rest[index]) * (this.found.left!.value - this.rest[index]) < 0;
    const still = Math.abs(now[index] - this.last) < 0.012 && Math.abs(now[index] - this.rest[index]) > 0.45 && opposite;
    this.last = now[index];
    this.steady = still ? this.steady + 1 : 0;
    if (this.steady < 24) return;
    this.found[stage] = { index, value: now[index], from: this.rest[index] };
    this.next();
  }

  private next(): void {
    this.steady = 0;
    this.last = -1;
    this.stage++;
    if (this.stage < STAGES.length) return;
    this.stage = STAGES.length - 1;
    const { left, right, throttle, brake, up, down } = this.found;
    this.done = {
      id: this.pad!.id, steer: { index: left!.index, from: left!.value, to: right!.value },
      throttle: { index: throttle!.index, from: throttle!.from, to: throttle!.value }, brake: { index: brake!.index, from: brake!.from, to: brake!.value },
      up: up?.index ?? null, down: down?.index ?? null,
    };
  }
}
