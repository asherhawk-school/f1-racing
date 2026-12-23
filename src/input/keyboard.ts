/**
 * Keyboard driving.
 *
 * Every key press carries the moment it happened. The simulation asks "what was
 * held at this step's moment?", so a tap lands on the same step whether the
 * screen refreshes 30 or 144 times a second.
 */
import type { RawInput } from '../sim/controls';
import { settings, type Action } from '../settings';

type Driving = 'left' | 'right' | 'throttle' | 'brake';
const DRIVING: readonly Driving[] = ['left', 'right', 'throttle', 'brake'];

/** What the player has set this key to do, if anything. */
export const actionOf = (code: string): Action | null => (Object.keys(settings.keys) as Action[]).find((a) => settings.keys[a].includes(code)) ?? null;

function driving(code: string): Driving | null {
  const action = actionOf(code) as Driving | null;
  if (action) return DRIVING.includes(action) ? action : null;
  return code === 'Space' ? 'brake' : null;
}

export class KeyTimeline {
  private queue: { time: number; code: string; down: boolean }[] = [];
  private held = new Set<string>();
  private lastSide: 'left' | 'right' | null = null;

  static handles(code: string): boolean {
    return driving(code) !== null;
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
      const action = driving(code);
      if (down && (action === 'left' || action === 'right')) this.lastSide = action;
    }
    const on = (action: string) => [...this.held].some((code) => driving(code) === action);
    const left = on('left');
    const right = on('right');
    // With both held, the most recent press wins, which makes quick flicks reliable.
    const steer = left && right ? (this.lastSide === 'left' ? 1 : -1) : left ? 1 : right ? -1 : 0;
    return { source: 'keys', steer, throttle: on('throttle') ? 1 : 0, brake: on('brake') ? 1 : 0 };
  }
}
