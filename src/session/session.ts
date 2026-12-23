/** What the main loop needs from a place to drive: the test pad or a track. */
import type { Config } from '../config';
import type { CarPlace } from '../render/carModel';
import type { World } from '../render/world';
import type { Controls } from '../sim/car';
import type { RawInput } from '../sim/controls';
import type { Simulation, Start } from '../sim/simulation';
import type { Hud } from '../ui/hud';
import type { PauseChoice } from '../ui/pauseMenu';
import type { DashInfo } from '../render/cockpit';
import type { RivalView } from '../render/rivals';
import type { Taped } from '../replay/tape';
import type { Sky } from '../render/stage';

export interface Game {
  config: Config;
  sim: Simulation;
  hud: Hud;
  /** Put the car somewhere and tidy up marks, smoke and camera. */
  place(start: Start): void;
  /** Turn all help off for the test driver, or give the player's choice back. */
  testing(on: boolean): void;
}

/** Who is on tape, for watching again. */
export interface Cast {
  names: string[];
  /** Which of them is the car on screen. */
  mine: number;
  sky(): Sky;
  /** Everyone right now, in the same order as the names. */
  now(): Taped[];
}

export interface Session {
  readonly world: World;
  readonly tests: { name: string; run: () => void }[];
  begin(): void;
  /** Return controls to override the player, 'wait' to hold the car still, or null to let the player drive. */
  control(raw: RawInput): Controls | 'wait' | null;
  /** Runs after every physics step. */
  stepped(): void;
  /** Runs every frame. `behind` is how many seconds the picture lags the latest step. */
  frame(at: CarPlace, behind: number, dt: number): void;
  /** Refresh readouts, about 30 times a second. */
  readouts(): void;
  /** The player touched the controls during a test. */
  takeOver(): void;
  reset(): void;
  restart(): void;
  /** Ask for a pit stop, or call it off. */
  box?(): void;
  /** Pick other tires for the next stop. */
  nextTires?(): void;
  /** Starts a new tape whenever the drive starts over. */
  cast?(): Cast;
  /** Draw these other cars instead of the live ones. */
  showTape?(others: RivalView[], mine: RivalView, sky: Sky, dt: number): void;
  /** Words for the display on the steering wheel. */
  dash?(): Pick<DashInfo, 'left' | 'right' | 'delta' | 'good'>;
  /** Extra lines in the pause menu. */
  choices?(): PauseChoice[];
  /** The other cars, for their engines. */
  heard?(): { car: CarPlace & Taped['car']; throttle: number }[];
  /** The drive is under way, not waiting in a menu or on a card. */
  driving?(): boolean;
  /** The drawing size or zoom changed. */
  resized?(heightPixels: number, fov: number): void;
  numbersChanged(): void;
}
