/** Rubber left on the ground, and smoke, wherever a tire slides. */
import * as THREE from 'three';
import type { Config } from '../config';
import { FL, FR, RL, WHEELS, speedOf, type CarState } from '../sim/car';
import { CURB, GRASS, GRAVEL, SAND } from '../sim/ground';
import { clamp } from '../sim/math';

const MAX_QUADS = 9000;
const MIN_LENGTH = 0.35;

/** How hard each tire is sliding, 0 to 1. Shared by marks, smoke, sound and rumble. */
export function slideLevel(car: CarState, wheel: number, c: Config, from = 1.05): number {
  const w = car.wheels[wheel];
  const slipSpeed = Math.max(speedOf(car), Math.abs(w.spin) * c.tire.radius);
  return clamp((w.slip - from) / 1.6, 0, 1) * clamp(slipSpeed / 6, 0, 1) * clamp(w.load / 1200, 0, 1);
}

export function wheelPosition(car: CarState, i: number, c: Config): { x: number; y: number; z: number } {
  const front = c.car.wheelbase * (1 - c.car.frontWeight);
  const px = i === FL || i === FR ? front : front - c.car.wheelbase;
  const py = (i === FL || i === RL ? 0.5 : -0.5) * c.car.trackWidth;
  const cos = Math.cos(car.heading);
  const sin = Math.sin(car.heading);
  const dx = px * cos - py * sin;
  const dy = px * sin + py * cos;
  return { x: car.x + dx, y: car.y + dy, z: car.z + car.slopeX * dx + car.slopeY * dy };
}

const RUBBER = [0.004, 0.004, 0.005] as const;
const EARTH = [0.07, 0.045, 0.02] as const;
const RUT = [0.2, 0.16, 0.1] as const;
const SAND_RUT = [0.3, 0.17, 0.09] as const;

export class SkidMarks {
  readonly mesh: THREE.Mesh;
  private readonly pos = new THREE.BufferAttribute(new Float32Array(MAX_QUADS * 12), 3);
  private readonly col = new THREE.BufferAttribute(new Float32Array(MAX_QUADS * 16), 4);
  private next = 0;
  private used = 0;
  private last: ({ x: number; y: number; z: number; lx: number; ly: number; rx: number; ry: number; a: number; tone: readonly [number, number, number] } | null)[] = [null, null, null, null];

  constructor() {
    const g = new THREE.BufferGeometry();
    const index = new Uint32Array(MAX_QUADS * 6);
    for (let i = 0; i < MAX_QUADS; i++) index.set([0, 1, 2, 2, 1, 3].map((k) => i * 4 + k), i * 6);
    g.setAttribute('position', this.pos.setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', this.col.setUsage(THREE.DynamicDrawUsage));
    g.setIndex(new THREE.BufferAttribute(index, 1));
    g.setDrawRange(0, 0);
    const material = new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6,
    });
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.position.y = 0.018;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  /** Call once per fixed step. */
  update(car: CarState, c: Config): void {
    for (const i of WHEELS) {
      const surface = car.wheels[i].surface;
      const loose = surface === GRASS || surface === GRAVEL || surface === SAND;
      // Grass and gravel show tracks even without sliding. Curbs hide them.
      const level = surface === CURB ? 0 : loose ? (speedOf(car) > 2 ? 0.6 : 0) : slideLevel(car, i, c);
      if (level <= 0.01) {
        this.last[i] = null;
        continue;
      }
      const p = wheelPosition(car, i, c);
      const prev = this.last[i];
      if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) < MIN_LENGTH) continue;
      // Marks are as wide as the tire looks from the direction it is moving.
      const angle = car.heading + (i <= FR ? car.steerAngle : 0);
      const half = (i <= FR ? 0.3 : 0.38) / 2;
      const dx = prev ? p.x - prev.x : Math.cos(angle);
      const dy = prev ? p.y - prev.y : Math.sin(angle);
      const len = Math.hypot(dx, dy) || 1;
      const ox = (-dy / len) * half;
      const oy = (dx / len) * half;
      const tone = surface === GRASS ? EARTH : surface === GRAVEL ? RUT : surface === SAND ? SAND_RUT : RUBBER;
      const now = { ...p, lx: p.x + ox, ly: p.y + oy, rx: p.x - ox, ry: p.y - oy, a: 0.2 + 0.55 * level, tone };
      if (prev && prev.tone === tone) this.quad(prev, now);
      this.last[i] = now;
    }
  }

  private quad(a: NonNullable<(typeof this.last)[number]>, b: NonNullable<(typeof this.last)[number]>): void {
    const q = this.next;
    this.pos.array.set([a.lx, a.z, -a.ly, a.rx, a.z, -a.ry, b.lx, b.z, -b.ly, b.rx, b.z, -b.ry], q * 12);
    this.col.array.set([...a.tone, a.a, ...a.tone, a.a, ...b.tone, b.a, ...b.tone, b.a], q * 16);
    this.pos.addUpdateRange(q * 12, 12);
    this.col.addUpdateRange(q * 16, 16);
    this.pos.needsUpdate = true;
    this.col.needsUpdate = true;
    this.next = (q + 1) % MAX_QUADS;
    this.used = Math.min(MAX_QUADS, this.used + 1);
    this.mesh.geometry.setDrawRange(0, this.used * 6);
  }

  /** Break the trail, so a reset does not draw a line across the pad. */
  lift(): void {
    this.last = [null, null, null, null];
  }

  clear(): void {
    this.lift();
    this.next = this.used = 0;
    this.mesh.geometry.setDrawRange(0, 0);
  }
}

const PUFFS = 500;

export class Smoke {
  readonly points: THREE.Points;
  private readonly pos = new THREE.BufferAttribute(new Float32Array(PUFFS * 3), 3);
  private readonly look = new THREE.BufferAttribute(new Float32Array(PUFFS * 2), 2); // size, opacity
  private readonly tint = new THREE.BufferAttribute(new Float32Array(PUFFS * 3), 3);
  private readonly puffs = Array.from({ length: PUFFS }, () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 1, life: 1, strength: 0 }));
  private next = 0;
  private owed = [0, 0, 0, 0];

  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', this.pos);
    g.setAttribute('look', this.look);
    g.setAttribute('tint', this.tint);
    const material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { scale: { value: 500 } },
      vertexShader: `attribute vec2 look; attribute vec3 tint; varying float vAlpha; varying vec3 vTint; uniform float scale;
        void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); vAlpha = look.y; vTint = tint; gl_PointSize = look.x * scale / max(-p.z, 0.5); gl_Position = projectionMatrix * p; }`,
      fragmentShader: `varying float vAlpha; varying vec3 vTint;
        void main() { float d = length(gl_PointCoord - 0.5) * 2.0; float a = vAlpha * pow(max(1.0 - d, 0.0), 1.4);
          if (a < 0.003) discard; gl_FragColor = vec4(vTint, a);
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(g, material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  resize(heightPixels: number, fovDegrees: number): void {
    (this.points.material as THREE.ShaderMaterial).uniforms.scale.value = heightPixels / (2 * Math.tan((fovDegrees * Math.PI) / 360));
  }

  update(car: CarState, c: Config, dt: number): void {
    for (const i of WHEELS) {
      const surface = car.wheels[i].surface;
      const dusty = car.wheels[i].water > 0.1 ? 0 : surface === GRAVEL || surface === SAND ? 1 : surface === GRASS ? 0.35 : 0;
      const level = dusty > 0 ? dusty * clamp(speedOf(car) / 20, 0, 1) : slideLevel(car, i, c, 1.5);
      if (level <= 0) continue;
      const tone = surface === SAND ? [0.78, 0.55, 0.37] : surface === GRAVEL ? [0.62, 0.52, 0.38] : surface === GRASS ? [0.4, 0.36, 0.24] : [0.8, 0.78, 0.76];
      this.owed[i] += level * 70 * dt;
      const p = wheelPosition(car, i, c);
      while (this.owed[i] >= 1) {
        this.owed[i] -= 1;
        const s = this.puffs[this.next];
        this.tint.setXYZ(this.next, tone[0], tone[1], tone[2]);
        this.tint.needsUpdate = true;
        this.next = (this.next + 1) % PUFFS;
        const r = () => Math.random() - 0.5;
        Object.assign(s, {
          x: p.x + r() * 0.4, y: p.z + 0.15 + Math.random() * 0.15, z: -p.y + r() * 0.4,
          vx: car.vx * 0.22 + r() * 1.6, vy: 0.6 + Math.random() * 0.9, vz: -car.vy * 0.22 + r() * 1.6,
          age: 0, life: 0.7 + Math.random() * 1.1, strength: 0.1 + 0.24 * level,
        });
      }
    }
    this.puffs.forEach((s, i) => {
      s.age += dt;
      const t = s.age / s.life;
      if (t >= 1) {
        this.look.setXY(i, 0, 0);
        return;
      }
      const slow = Math.exp(-1.8 * dt);
      s.vx *= slow; s.vz *= slow;
      s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
      this.pos.setXYZ(i, s.x, s.y, s.z);
      this.look.setXY(i, 0.5 + 2.6 * Math.sqrt(t), s.strength * Math.min(1, t * 12) * (1 - t));
    });
    this.pos.needsUpdate = true;
    this.look.needsUpdate = true;
  }

  clear(): void {
    for (const s of this.puffs) s.age = s.life;
  }
}
