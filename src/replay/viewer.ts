/** Watching a drive again: time bar, speed, which car and which camera. */
import type { Config } from '../config';
import { createCar, type CarState } from '../sim/car';
import { clamp } from '../sim/math';
import { Wetness } from '../sim/wetness';
import type { Track } from '../track/build';
import { make } from '../ui/timing';
import type { Tape } from './tape';

export const REPLAY_VIEWS = ['tv', 'chase', 'onboard'] as const;
export type ReplayView = (typeof REPLAY_VIEWS)[number];
const VIEW_NAMES: Record<ReplayView, string> = { tv: 'TV cameras', chase: 'Behind the car', onboard: 'Above the engine' };
const SPEEDS = [0.25, 0.5, 1, 2, 4];

export const clockText = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export interface ReplayCar { car: CarState; throttle: number; brake: number }

export class ReplayViewer {
  readonly cars: ReplayCar[];
  readonly wet: Wetness | null;
  focus: number;
  view: ReplayView = 'tv';
  time = 0;
  /** Set for one frame after a jump in time or a new car, so cameras cut instead of gliding. */
  jumped = true;
  private speed = 2;
  private paused = false;
  private readonly root: HTMLElement;
  private readonly bar: HTMLInputElement;
  private readonly clock: HTMLElement;
  private readonly labels: Record<'play' | 'speed' | 'car' | 'view', HTMLButtonElement>;

  constructor(parent: HTMLElement, private readonly tape: Tape, private readonly names: string[], readonly mine: number, private readonly config: Config, track: Track | null, private readonly leave: () => void) {
    this.cars = names.map(() => ({ car: createCar(config), throttle: 0, brake: 0 }));
    this.wet = track && tape.wasWet ? new Wetness(track) : null;
    this.focus = mine;
    this.root = make('replay', parent, 'section');
    this.root.setAttribute('aria-label', 'Replay');
    const row = make('replay-row', this.root);
    const button = (press: () => void) => {
      const b = make('', row, 'button') as HTMLButtonElement;
      b.type = 'button';
      b.addEventListener('click', () => { press(); b.blur(); });
      return b;
    };
    const play = button(() => this.key('Space'));
    this.bar = make('', row, 'input') as HTMLInputElement;
    Object.assign(this.bar, { type: 'range', min: '0', max: String(tape.seconds), step: '0.05', value: '0' });
    this.bar.setAttribute('aria-label', 'Time');
    this.bar.addEventListener('input', () => { this.time = Number(this.bar.value); this.jumped = true; });
    this.bar.addEventListener('change', () => this.bar.blur());
    this.clock = make('replay-clock', row, 'span');
    this.labels = {
      play, speed: button(() => { this.speed = (this.speed + 1) % SPEEDS.length; this.label(); }),
      car: button(() => this.key('ArrowDown')), view: button(() => this.key('KeyC')),
    };
    const back = button(() => this.leave());
    back.innerHTML = '<kbd>Esc</kbd> Close';
    make('replay-help', this.root, 'p').innerHTML = '<kbd>Space</kbd> pause <kbd>←</kbd><kbd>→</kbd> 5 seconds <kbd>↑</kbd><kbd>↓</kbd> other car <kbd>C</kbd> camera <kbd>,</kbd><kbd>.</kbd> speed';
    this.label();
  }

  private label(): void {
    this.labels.play.textContent = this.paused ? 'Play' : 'Pause';
    this.labels.speed.textContent = `${SPEEDS[this.speed]}× speed`;
    this.labels.car.textContent = this.names[this.focus];
    this.labels.car.hidden = this.names.length < 2;
    this.labels.view.textContent = VIEW_NAMES[this.view];
  }

  /** Returns true if the key meant something here. */
  key(code: string): boolean {
    const jump = (by: number) => { this.time = clamp(this.time + by, 0, this.tape.seconds); this.jumped = true; };
    const n = this.names.length;
    if (code === 'Space') { this.paused = !this.paused; if (!this.paused && this.time >= this.tape.seconds) jump(-Infinity); }
    else if (code === 'ArrowLeft') jump(-5);
    else if (code === 'ArrowRight') jump(5);
    else if (code === 'ArrowUp' || code === 'ArrowDown') { this.focus = (this.focus + (code === 'ArrowUp' ? n - 1 : 1)) % n; this.jumped = true; }
    else if (code === 'KeyC') { this.view = REPLAY_VIEWS[(REPLAY_VIEWS.indexOf(this.view) + 1) % REPLAY_VIEWS.length]; this.jumped = true; }
    else if (code === 'Comma' || code === 'Period') this.speed = clamp(this.speed + (code === 'Period' ? 1 : -1), 0, SPEEDS.length - 1);
    else if (code === 'Escape' || code === 'KeyY') this.leave();
    else return false;
    this.label();
    return true;
  }

  /** Move on in time. Returns how much time passed on tape. */
  frame(dt: number): number {
    const before = this.time;
    if (!this.paused) this.time = Math.min(this.tape.seconds, this.time + dt * SPEEDS[this.speed]);
    if (!this.paused && this.time >= this.tape.seconds) { this.paused = true; this.label(); }
    this.cars.forEach((r, k) => Object.assign(r, this.tape.read(k, this.time, r.car, this.config)));
    if (this.wet) this.tape.readWater(this.time, this.wet);
    if (document.activeElement !== this.bar) this.bar.value = String(this.time);
    this.clock.textContent = `${clockText(this.time)} / ${clockText(this.tape.seconds)}`;
    return Math.max(0, this.time - before);
  }

  get rain(): number {
    return this.tape.rainAt(this.time);
  }

  close(): void {
    this.root.remove();
  }
}
