/** What the main loop needs from a place to drive: the test pad or a track. */
import type { Config } from '../config';
import type { CarPlace } from '../render/carModel';
import type { World } from '../render/world';
import type { Controls } from '../sim/car';
import type { RawInput } from '../sim/controls';
import type { Simulation, Start } from '../sim/simulation';
import type { Hud } from '../ui/hud';

export interface Game {
  config: Config;
  sim: Simulation;
  hud: Hud;
  /** Put the car somewhere and tidy up marks, smoke and camera. */
  place(start: Start): void;
  /** Turn all help off for the test driver, or give the player's choice back. */
  testing(on: boolean): void;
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
  numbersChanged(): void;
}
