/**
 * Everything around the player's car that changes while driving: the other
 * cars, rain, spray, water on the road and the pit crews. Races, qualifying,
 * replays and the menu's backdrop all draw through this.
 */
import * as THREE from 'three';
import type { Config } from '../config';
import type { Entrant } from '../race/entrants';
import type { CarState } from '../sim/car';
import { clamp } from '../sim/math';
import type { Wetness } from '../sim/wetness';
import { EVERYONE } from './pits';
import { Rivals, type RivalView } from './rivals';
import type { TrackWorld } from './track';
import { Rain, Spray } from './weather';

export interface Sky { rain: number; wet: Wetness | null }
export interface CrewView { box: number; working: boolean; color: number }

export class Stage {
  private rivals: Rivals | null = null;
  private readonly rain = new Rain();
  private readonly spray = new Spray();
  private readonly lastEye = new THREE.Vector3();
  private readonly moved = new THREE.Vector3();
  private gloom = -1;
  private time = 0;

  constructor(readonly world: TrackWorld, private readonly config: Config) {
    world.scene.add(this.rain.mesh, this.spray.points);
  }

  /** Who else is on track. `grid` is everyone, in order of their pit boxes. */
  cast(others: Entrant[], grid: Entrant[]): void {
    this.rivals?.dispose();
    this.rivals = new Rivals(this.config, others);
    this.world.scene.add(this.rivals.root);
    const boxes = this.world.pits.count;
    this.world.pits.assign(Array.from({ length: boxes }, (_, k) => (grid[k] ? EVERYONE.findIndex((e) => e.code === grid[k].code) : -1)));
    this.gloom = -1;
  }

  /** `mine` also throws up spray. */
  update(views: RivalView[], mine: { car: CarState; x: number; y: number; z: number } | null, sky: Sky, dt: number): void {
    this.time += dt;
    const { world } = this;
    this.rivals?.update(views, world.eye, dt);
    this.moved.subVectors(world.eye, this.lastEye);
    if (this.moved.lengthSq() > 400) this.moved.set(0, 0, 0); // the camera jumped
    this.lastEye.copy(world.eye);
    this.rain.update(world.eye, this.moved, sky.rain, dt);
    const cars = views.map(({ car, at }) => ({ car, x: at.x, y: at.y, z: at.z }));
    if (mine) cars.push(mine);
    this.spray.update(cars, sky.wet?.any ?? false, dt);
    world.water.update(sky.wet);
    // Clouds come and go slowly.
    const target = sky.wet ? clamp(0.35 * Number(sky.wet.any) + sky.rain * 0.9, 0, 1) : 0;
    const next = this.gloom < 0 ? target : this.gloom + (target - this.gloom) * (1 - Math.exp(-dt / 6));
    if (this.gloom < 0 || Math.abs(next - this.gloom) > 1e-4) world.setGloom(next);
    this.gloom = next;
  }

  crews(boxes: CrewView[], myBox: number | null): void {
    this.world.pits.crews(boxes, this.time);
    this.world.pits.mark(myBox, this.time);
  }

  resize(heightPixels: number, fov: number): void {
    this.spray.resize(heightPixels, fov);
  }
}
