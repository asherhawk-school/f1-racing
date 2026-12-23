/** The living picture behind the menus: a few AI cars racing, or a slow flight round an empty track. */
import * as THREE from 'three';
import { raceSkillFor, wetSkillFor } from '../ai/learned';
import { defaultConfig } from '../config';
import { FIELD } from '../race/entrants';
import { Race } from '../race/race';
import { settings } from '../settings';
import { speedOf } from '../sim/car';
import { FixedClock } from '../sim/clock';
import { clamp } from '../sim/math';
import type { TrackSource } from '../track/source';
import { buildTrack } from '../track/build';
import { TrackGround } from '../track/ground';
import type { CarPlace } from './carModel';
import { fitRenderer, makeRenderer } from './renderer';
import { Stage } from './stage';
import { TrackWorld } from './track';
import { TvCameras } from './tvCamera';
import { Governor } from './governor';

export class Backdrop {
  readonly camera = new THREE.PerspectiveCamera(50, 1, 0.3, 6000);
  readonly world: TrackWorld;
  readonly race: Race | null = null;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly stage: Stage;
  private readonly tv: TvCameras;
  private readonly clock = new FixedClock();
  private readonly governor = new Governor();
  private readonly ground: TrackGround;
  private last = performance.now();
  private flown = 0;
  private star = 0;
  private starFor = 0;

  /** `extra` runs before every picture and may take over the camera by returning true. */
  constructor(view: HTMLCanvasElement, source: TrackSource, cars: number, seed: number, private readonly extra: (dt: number, now: number) => boolean = () => false,
    /** Width of the panel on the left, so the action stays beside it, px. */
    private readonly covered = 0) {
    const config = defaultConfig();
    this.renderer = makeRenderer(view);
    this.ground = new TrackGround(buildTrack(source));
    const { track } = this.ground;
    this.world = new TrackWorld(this.renderer, track, []);
    this.world.setQuality(settings.quality === 'low' ? 'low' : 'medium');
    this.stage = new Stage(this.world, config);
    this.tv = new TvCameras(this.ground, config);
    const skill = cars > 0 ? raceSkillFor(track) : null;
    if (skill) {
      const grid = FIELD.slice(0, cars);
      this.race = new Race(this.ground, config, { laps: 40, grid, limit: 0.93, seed, wetSkill: wetSkillFor(track) }, skill);
      // Join them when they are already on their way.
      while (this.race.time < 7) this.race.step();
      this.stage.cast(grid, grid);
    } else this.stage.cast([], FIELD);
    window.addEventListener('resize', () => this.resize());
    this.resize();
    requestAnimationFrame((now) => this.frame(now));
  }

  private resize(): void {
    const { w, h } = fitRenderer(this.renderer, 1.2 * this.governor.scale ** 2);
    this.camera.aspect = w / h;
    if (w > this.covered * 1.8) this.camera.setViewOffset(w, h, -this.covered / 2, 0, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
  }

  /** A slow flight above the track. */
  private fly(dt: number): void {
    const t = this.ground.track;
    this.flown = (this.flown + dt * 26) % t.length;
    const at = (metres: number) => Math.round(((this.flown + metres) % t.length) / t.gap) % t.count;
    const [a, b] = [at(0), at(130)];
    this.camera.position.set(t.x[a] - Math.sin(t.heading[a]) * 24, t.z[a] + 34, -(t.y[a] + Math.cos(t.heading[a]) * 24));
    this.aim.lerp(new THREE.Vector3(t.x[b], t.z[b], -t.y[b]), this.aim.lengthSq() === 0 ? 1 : 1 - Math.exp(-dt / 0.6));
    this.smooth.lerp(this.camera.position, this.smooth.lengthSq() === 0 ? 1 : 1 - Math.exp(-dt / 0.8));
    this.camera.position.copy(this.smooth);
    this.camera.lookAt(this.aim);
  }
  private readonly aim = new THREE.Vector3();
  private readonly smooth = new THREE.Vector3();

  private frame(now: number): void {
    requestAnimationFrame((next) => this.frame(next));
    const taken = (now - this.last) / 1000;
    const dt = clamp(taken, 0, 0.1);
    this.last = now;
    if (!document.hidden && this.governor.frame(taken)) this.resize();
    const { race, camera } = this;
    const held = this.extra(dt, now);
    if (race) {
      this.clock.advance(now, () => race.step());
      const views = race.racers.map((r) => {
        const { x, y, z, heading, slopeX, slopeY } = r.car;
        const at: CarPlace = { x, y, z, heading, slopeX, slopeY };
        return { car: r.car, at, braking: r.controls.brake, sun: this.world.sunAt(x, y) };
      });
      // Follow one car for a while, then somebody else.
      this.starFor += dt;
      if (this.starFor > 22 || speedOf(race.racers[this.star].car) < 3) { this.star = (this.star + 1) % race.racers.length; this.starFor = 0; this.tv.snap(); }
      const { car } = race.racers[this.star];
      if (!held) this.tv.update(camera, { ...views[this.star].at, vx: car.vx, vy: car.vy }, this.ground.locate(car.x, car.y, car.place).along, dt);
      camera.updateProjectionMatrix();
      this.world.follow(new THREE.Vector3(car.x, car.z, -car.y), camera);
      this.stage.update(views, null, race, dt);
    } else {
      if (!held) this.fly(dt);
      this.world.follow(camera.position, camera);
      this.stage.update([], null, { rain: 0, wet: null }, dt);
    }
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.stage.resize(size.y, camera.fov);
    this.renderer.render(this.world.scene, camera);
  }
}
