/** Cameras beside the track that follow a car past, cutting from one to the next like a broadcast. */
import * as THREE from 'three';
import type { Config } from '../config';
import { lapGap } from '../sim/air';
import { newPoint } from '../sim/ground';
import { clamp } from '../sim/math';
import type { TrackGround } from '../track/ground';
import type { CarPlace } from './carModel';

interface Post { along: number; x: number; y: number; up: number; crane: boolean }

/** Metres between cameras, about. */
const SPACING = 210;

export class TvCameras {
  private readonly posts: Post[] = [];
  private now: Post | null = null;
  private readonly aim = new THREE.Vector3();
  private since = 0;
  private fresh = true;

  constructor(private readonly ground: TrackGround, c: Config) {
    const t = ground.track;
    const point = newPoint();
    const add = (i: number, outside: 1 | -1, crane: boolean) => {
      // Just inside the wall, so nothing stands in front of the lens.
      const wall = t.wall[outside === 1 ? 0 : 1][i];
      const side = outside * Math.max(t.half[i] + 1.5, Math.min(wall - 0.8, t.half[i] + 16));
      const x = t.x[i] - Math.sin(t.heading[i]) * side;
      const y = t.y[i] + Math.cos(t.heading[i]) * side;
      ground.sample(x, y, i, c, point);
      this.posts.push({ along: i * t.gap, x, y, up: point.height + (crane ? 11 : 3.2), crane });
    };
    // One outside each corner, then fill the straights.
    t.corners.forEach((corner, k) => { if (Math.abs(corner.turn) > 0.35) add(corner.apex, corner.turn > 0 ? -1 : 1, k % 3 === 1); });
    this.posts.sort((a, b) => a.along - b.along);
    for (let k = 0; k < this.posts.length; k++) {
      const a = this.posts[k];
      const b = this.posts[(k + 1) % this.posts.length];
      const gap = lapGap(a.along, b.along, t.length);
      const long = gap <= 0 ? gap + t.length : gap;
      if (long < SPACING * 1.5) continue;
      const more = Math.round(long / SPACING) - 1;
      for (let j = 1; j <= more; j++) add(Math.round((a.along + (long * j) / (more + 1)) / t.gap) % t.count, (k + j) % 2 ? 1 : -1, j % 2 === 0);
      this.posts.sort((p, q) => p.along - q.along);
      k += more;
    }
  }

  get count(): number {
    return this.posts.length;
  }

  /** Cut straight to the best camera, for example after a jump in time. */
  snap(): void {
    this.fresh = true;
  }

  update(camera: THREE.PerspectiveCamera, target: CarPlace & { vx: number; vy: number }, along: number, dt: number): void {
    const { length } = this.ground.track;
    this.since += dt;
    // The next camera takes over once the car is closer to it, but no shot is shorter than a moment.
    const ahead = (p: Post) => lapGap(along + 25, p.along, length);
    const best = this.posts.reduce((a, b) => (Math.abs(ahead(b)) < Math.abs(ahead(a)) ? b : a));
    if (this.fresh || !this.now || (best !== this.now && this.since > 1.6)) {
      if (best !== this.now || this.fresh) { this.since = 0; this.aim.set(target.x, target.z + 0.6, -target.y); }
      this.now = best;
      this.fresh = false;
    }
    const post = this.now;
    // The operator aims a little ahead of the car and is never perfectly in step.
    const lead = new THREE.Vector3(target.x + target.vx * 0.05, target.z + 0.55, -(target.y + target.vy * 0.05));
    this.aim.lerp(lead, 1 - Math.exp(-dt / 0.07));
    camera.position.set(post.x, post.up, -post.y);
    camera.up.set(0, 1, 0);
    camera.lookAt(this.aim);
    const away = camera.position.distanceTo(this.aim);
    const fov = clamp((2 * Math.atan((post.crane ? 11 : 7.5) / 2 / Math.max(4, away)) * 180) / Math.PI, 5, 58);
    const zoom = this.since < 0.05 ? fov : camera.fov + (fov - camera.fov) * (1 - Math.exp(-dt / 0.12));
    if (Math.abs(zoom - camera.fov) > 0.005) { camera.fov = zoom; camera.updateProjectionMatrix(); }
  }
}
