/** The racing line painted on the road ahead: green to go, yellow to lift, red to brake. */
import * as THREE from 'three';
import type { Coach } from '../ai/coach';
import type { Config } from '../config';
import { speedOf, type CarState } from '../sim/car';
import { newPoint } from '../sim/ground';
import { clamp } from '../sim/math';
import type { TrackGround } from '../track/ground';

const PIECES = 96;
const STEP_M = 2.5;
const HALF = 0.17;
const GO = [0.25, 0.95, 0.35];
const LIFT = [1, 0.8, 0.1];
const STOP = [1, 0.16, 0.1];

export class RacingLine {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private readonly pos = new THREE.BufferAttribute(new Float32Array((PIECES + 1) * 6), 3).setUsage(THREE.DynamicDrawUsage);
  private readonly col = new THREE.BufferAttribute(new Float32Array((PIECES + 1) * 8), 4).setUsage(THREE.DynamicDrawUsage);
  private readonly point = newPoint();

  constructor(private readonly ground: TrackGround, private coach: Coach, private readonly c: Config) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', this.pos);
    g.setAttribute('color', this.col);
    g.setIndex(Array.from({ length: PIECES }, (_, k) => [k * 2, k * 2 + 1, k * 2 + 2, k * 2 + 2, k * 2 + 1, k * 2 + 3]).flat());
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -10 }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
  }

  follow(coach: Coach): void {
    this.coach = coach;
  }

  update(car: CarState, onlyCorners: boolean): void {
    const { plan } = this.coach;
    const t = this.ground.track;
    const { along } = this.ground.locate(car.x, car.y, car.place);
    const speed = speedOf(car);
    const hold = Math.sqrt(clamp((car.gripFront + car.gripRear) / 2, 0.3, 1));
    const by = STEP_M / t.gap;
    // Anchor the pieces to the road, so they do not crawl along with the car.
    const first = Math.floor(along / STEP_M) + 2;
    for (let k = 0; k <= PIECES; k++) {
      const i = Math.round((first + k) * by) % t.count;
      const h = t.heading[i];
      const side = plan.side[i];
      const nx = -Math.sin(h);
      const ny = Math.cos(h);
      for (const [j, edge] of [[0, side + HALF], [1, side - HALF]] as const) {
        const x = t.x[i] + nx * edge;
        const y = t.y[i] + ny * edge;
        this.ground.sample(x, y, i, this.c, this.point);
        this.pos.setXYZ(k * 2 + j, x, this.point.height + 0.03, -y);
      }
      const want = plan.speed[i] * hold;
      // What this speed would be there after braking gently, so far corners do not turn red too soon.
      const there = Math.sqrt(Math.max(0, speed * speed - 2 * 9 * k * STEP_M));
      const over = there / want;
      const tone = over > 1.06 || (plan.accel[i] < -12 && speed > want * 0.97) ? STOP : over > 0.99 || plan.accel[i] < -3 ? LIFT : GO;
      const matters = !onlyCorners || plan.accel[i] < -2 || Math.abs(t.curve[i]) > 1 / 240;
      const fade = clamp(k / 4, 0, 1) * clamp((PIECES - k) / 24, 0, 1) * (matters ? 0.62 : 0);
      this.col.setXYZW(k * 2, tone[0], tone[1], tone[2], fade);
      this.col.setXYZW(k * 2 + 1, tone[0], tone[1], tone[2], fade);
    }
    this.pos.needsUpdate = this.col.needsUpdate = true;
  }
}
