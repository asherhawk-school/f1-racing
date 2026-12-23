/**
 * Keyboard driving.
 *
 * Every key press carries the moment it happened. The simulation asks "what was
 * held at this step's moment?", so a tap lands on the same step whether the
 * screen refreshes 30 or 144 times a second.
 */
import type { RawInput } from '../sim/controls';

const BINDINGS: Record<string, 'left' | 'right' | 'throttle' | 'brake'> = {
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'throttle', KeyW: 'throttle',
  ArrowDown: 'brake', KeyS: 'brake', Space: 'brake',
};

export class KeyTimeline {
  private queue: { time: number; code: string; down: boolean }[] = [];
  private held = new Set<string>();
  private lastSide: 'left' | 'right' | null = null;

  static handles(code: string): boolean {
    return code in BINDINGS;
  }

  push(time: number, code: string, down: boolean): void {
    if (KeyTimeline.handles(code)) this.queue.push({ time, code, down });
  }

  /** Let go of everything, for example when the window loses focus. */
  releaseAll(): void {
    this.queue = [];
    this.held.clear();
    this.lastSide = null;
  }

  sampleAt(time: number): RawInput {
    while (this.queue.length > 0 && this.queue[0].time <= time) {
      const { code, down } = this.queue.shift()!;
      if (down) this.held.add(code);
      else this.held.delete(code);
      const action = BINDINGS[code];
      if (down && (action === 'left' || action === 'right')) this.lastSide = action;
    }
    const on = (action: string) => [...this.held].some((code) => BINDINGS[code] === action);
    const left = on('left');
    const right = on('right');
    // With both held, the most recent press wins, which makes quick flicks reliable.
    const steer = left && right ? (this.lastSide === 'left' ? 1 : -1) : left ? 1 : right ? -1 : 0;
    return { source: 'keys', steer, throttle: on('throttle') ? 1 : 0, brake: on('brake') ? 1 : 0 };
  }
}
