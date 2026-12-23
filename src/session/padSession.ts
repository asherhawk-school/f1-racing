/** The stage 1 test pad: circles, a straight and a parking lot. */
import type * as THREE from 'three';
import { CIRCLES, START } from '../pad';
import type { CarPlace } from '../render/carModel';
import { PadWorld } from '../render/pad';
import type { Controls } from '../sim/car';
import { CircleWatch } from '../sim/circleWatch';
import { CircleDriver, circleStart, formulaCornerSpeed } from '../sim/testDriver';
import { CircleCard } from '../ui/hud';
import type { Game, Session } from './session';

interface Test { label: string; drive: () => Controls; done?: () => boolean; result?: () => string }

export class PadSession implements Session {
  readonly world: PadWorld;
  readonly tests: Session['tests'];
  private readonly card: CircleCard;
  private watch = new CircleWatch(CIRCLES);
  private test: Test | null = null;

  constructor(private readonly game: Game, renderer: THREE.WebGLRenderer, ui: HTMLElement) {
    this.world = new PadWorld(renderer);
    this.card = new CircleCard(ui);
    this.tests = [
      ...CIRCLES.map((circle) => ({
        name: `${circle.name} circle`,
        run: () => {
          const { config, sim } = game;
          const limit = Math.min(formulaCornerSpeed(config, circle.radius), 85);
          const driver = new CircleDriver(circle, config, limit * 0.85, 0.5);
          this.start({
            label: `Test driver: ${circle.name} circle`, drive: () => driver.drive(sim.car), done: () => driver.lost,
            result: () => `Held ${(driver.best * 3.6).toFixed(0)} km/h, target ${circle.target} km/h`,
          }, circleStart(circle, limit * 0.85));
        },
      })),
      { name: 'Top speed', run: () => this.start({ label: 'Test driver: top speed', drive: () => ({ steer: 0, throttle: 1, brake: 0 }) }, START) },
    ];
  }

  private start(test: Test, from: Parameters<Game['place']>[0]): void {
    this.game.testing(true);
    this.watch = new CircleWatch(CIRCLES);
    this.game.place(from);
    this.test = test;
  }

  begin(): void {
    this.game.place(START);
  }

  control(): Controls | null {
    return this.test?.drive() ?? null;
  }

  stepped(): void {
    this.watch.update(this.game.sim.car);
    if (this.test?.done?.()) {
      this.game.hud.toast('Grip limit reached', this.test.result?.(), 3.5);
      this.takeOver();
    }
  }

  frame(_at: CarPlace): void {}

  readouts(): void {
    this.card.update(this.watch, this.test?.label ?? null);
  }

  takeOver(): void {
    if (!this.test) return;
    this.test = null;
    this.game.testing(false);
    this.watch = new CircleWatch(CIRCLES);
  }

  reset(): void {
    this.takeOver();
    this.begin();
  }

  restart(): void {
    this.reset();
  }

  numbersChanged(): void {}
}
