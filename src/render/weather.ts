/** Rain in the air, spray behind the cars, and water on the road. */
import * as THREE from 'three';
import type { Wetness } from '../sim/wetness';
import { speedOf, type CarState } from '../sim/car';

/** The water on the road as a picture the road's paint can look up. */
export class WaterMap {
  readonly uniforms: { waterMap: { value: THREE.DataTexture }; waterOn: { value: number }; waterSize: { value: THREE.Vector2 }; skyTone: { value: THREE.Color } };
  private pixels = new Uint8Array(4);
  private version = -1;
  private wet: Wetness | null = null;

  constructor() {
    this.uniforms = { waterMap: { value: this.picture(1, 1) }, waterOn: { value: 0 }, waterSize: { value: new THREE.Vector2(1, 1) }, skyTone: { value: new THREE.Color(0x9fb0bb) } };
  }

  private picture(w: number, h: number): THREE.DataTexture {
    this.pixels = new Uint8Array(w * h);
    const t = new THREE.DataTexture(this.pixels, w, h, THREE.RedFormat);
    t.unpackAlignment = 1;
    t.magFilter = t.minFilter = THREE.LinearFilter;
    t.wrapT = THREE.RepeatWrapping;
    t.needsUpdate = true;
    return t;
  }

  update(wet: Wetness | null): void {
    const { uniforms } = this;
    uniforms.waterOn.value = wet?.any ? 1 : 0;
    if (!wet) { this.wet = null; return; }
    if (wet !== this.wet) {
      this.wet = wet;
      this.version = -1;
      uniforms.waterMap.value.dispose();
      uniforms.waterMap.value = this.picture(wet.lanes, wet.rows);
      uniforms.waterSize.value.set(wet.track.length, wet.width);
    }
    if (wet.version === this.version) return;
    this.version = wet.version;
    for (let k = 0; k < wet.water.length; k++) this.pixels[k] = Math.min(255, Math.round(wet.water[k] * 255));
    uniforms.waterMap.value.needsUpdate = true;
  }

  /** Adds the look of water to a road material whose texture runs 24 m per repeat. */
  apply(shader: THREE.WebGLProgramParametersWithUniforms): void {
    Object.assign(shader.uniforms, this.uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D waterMap; uniform float waterOn; uniform vec2 waterSize; uniform vec3 skyTone;')
      .replace('#include <opaque_fragment>', `
        if (waterOn > 0.5) {
          vec2 spot = vec2(vMapUv.y * 24.0 / waterSize.y + 0.5, vMapUv.x * 24.0 / waterSize.x);
          float water = texture2D(waterMap, spot).r;
          float puddle = gNoise(vMapUv * 9.0) * 0.6 + gNoise(vMapUv * 31.0) * 0.4;
          float film = smoothstep(0.02, 0.35, water);
          float sheet = smoothstep(0.25, 0.85, water + 0.35 * (puddle - 0.5));
          outgoingLight *= mix(1.0, 0.48, film);
          float glance = pow(1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0), 3.0);
          outgoingLight += skyTone * (0.05 * film + (0.12 + 0.75 * glance) * sheet);
        }
        #include <opaque_fragment>`);
  }
}

const DROPS = 1500;

/** Streaks falling around the camera, leaning back as the car goes faster. */
export class Rain {
  readonly mesh: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  private readonly drops = new Float32Array(DROPS * 3);
  private readonly ends: THREE.BufferAttribute;
  private readonly box = new THREE.Vector3(26, 13, 26);

  constructor() {
    for (let k = 0; k < DROPS; k++) {
      this.drops[k * 3] = Math.random() * this.box.x;
      this.drops[k * 3 + 1] = Math.random() * this.box.y;
      this.drops[k * 3 + 2] = Math.random() * this.box.z;
    }
    const g = new THREE.BufferGeometry();
    this.ends = new THREE.BufferAttribute(new Float32Array(DROPS * 6), 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.ends);
    this.mesh = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xdfe8ee, transparent: true, opacity: 0.3, depthWrite: false, fog: false }));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 20;
  }

  update(eye: THREE.Vector3, moved: THREE.Vector3, rain: number, dt: number): void {
    this.mesh.visible = rain > 0.02;
    if (!this.mesh.visible) return;
    const { drops, box } = this;
    const count = Math.floor(DROPS * Math.min(1, 0.25 + rain * 0.85));
    const out = this.ends.array as Float32Array;
    const wrap = (v: number, size: number) => ((v % size) + size) % size;
    // Streaks are as long as the drop travels past the camera in a moment.
    const long = 0.022;
    const sx = dt > 0 ? THREE.MathUtils.clamp(moved.x / dt, -90, 90) * long : 0;
    const sz = dt > 0 ? THREE.MathUtils.clamp(moved.z / dt, -90, 90) * long : 0;
    for (let k = 0; k < count; k++) {
      const j = k * 3;
      drops[j + 1] -= 11 * dt;
      const x = eye.x + wrap(drops[j] - eye.x, box.x) - box.x / 2;
      const y = eye.y + wrap(drops[j + 1] - eye.y, box.y) - box.y / 2;
      const z = eye.z + wrap(drops[j + 2] - eye.z, box.z) - box.z / 2;
      out.set([x, y, z, x + sx, y + 0.3, z + sz], k * 6);
    }
    this.mesh.geometry.setDrawRange(0, count * 2);
    this.ends.needsUpdate = true;
    this.mesh.material.opacity = 0.16 + 0.24 * rain;
  }
}

const PUFFS = 900;

/** Water thrown up by the tires. It hangs in the air, so following closely in the rain means driving blind. */
export class Spray {
  readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly at: THREE.BufferAttribute;
  private readonly look: THREE.BufferAttribute; // size, opacity
  private readonly speed = new Float32Array(PUFFS * 3);
  private readonly age = new Float32Array(PUFFS).fill(9);
  private next = 0;
  private owed = 0;

  constructor() {
    const g = new THREE.BufferGeometry();
    this.at = new THREE.BufferAttribute(new Float32Array(PUFFS * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.look = new THREE.BufferAttribute(new Float32Array(PUFFS * 2), 2).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.at);
    g.setAttribute('look', this.look);
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { scale: { value: 900 }, tone: { value: new THREE.Color(0xcfd8dd) } },
      vertexShader: 'attribute vec2 look; varying float vFade; uniform float scale; void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); vFade = look.y * smoothstep(0.6, 3.0, -p.z); gl_PointSize = min(look.x * scale / max(-p.z, 0.5), 340.0); gl_Position = projectionMatrix * p; }',
      fragmentShader: 'varying float vFade; uniform vec3 tone; void main() { float d = length(gl_PointCoord - 0.5) * 2.0; float a = vFade * (1.0 - smoothstep(0.1, 1.0, d)); if (a < 0.004) discard; gl_FragColor = vec4(tone, a);\n#include <colorspace_fragment>\n}',
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = 15;
    this.points.visible = false;
  }

  resize(height: number, fov: number): void {
    this.points.material.uniforms.scale.value = height / (2 * Math.tan((fov * Math.PI) / 360));
  }

  update(cars: readonly { car: CarState; x: number; y: number; z: number }[], wet: boolean, dt: number): void {
    this.points.visible = wet;
    if (!wet || dt <= 0) return;
    const pos = this.at.array as Float32Array;
    const look = this.look.array as Float32Array;
    for (let k = 0; k < PUFFS; k++) {
      if (this.age[k] > 1.5) { look[k * 2 + 1] = 0; continue; }
      this.age[k] += dt;
      const j = k * 3;
      const slow = Math.exp(-dt * 1.7);
      this.speed[j] *= slow; this.speed[j + 1] = this.speed[j + 1] * slow - 0.8 * dt; this.speed[j + 2] *= slow;
      pos[j] += this.speed[j] * dt; pos[j + 1] += this.speed[j + 1] * dt; pos[j + 2] += this.speed[j + 2] * dt;
      look[k * 2] += 2.6 * dt;
      look[k * 2 + 1] *= Math.exp(-dt * 2.1);
    }
    this.owed = Math.min(1, this.owed + dt * 60);
    if (this.owed < 1) return;
    this.owed = 0;
    for (const { car, x, y, z } of cars) {
      const speed = speedOf(car);
      const water = (car.wheels[2].water + car.wheels[3].water) / 2;
      const strength = Math.min(1, water * 1.5) * Math.min(1, speed / 55);
      if (strength < 0.04) continue;
      const cos = Math.cos(car.heading);
      const sin = Math.sin(car.heading);
      for (const side of [-0.8, 0.8]) {
        const k = (this.next = (this.next + 1) % PUFFS);
        const back = -2.1 - Math.random() * speed * 0.016;
        pos.set([x + cos * back - sin * side, z + 0.35 + Math.random() * 0.3, -(y + sin * back + cos * side)], k * 3);
        const carry = 0.42 + Math.random() * 0.2;
        this.speed.set([car.vx * carry + (Math.random() - 0.5) * 3, 1.6 + Math.random() * 2.2, -car.vy * carry + (Math.random() - 0.5) * 3], k * 3);
        look.set([0.8 + Math.random() * 0.6, 0.34 * strength], k * 2);
        this.age[k] = 0;
      }
    }
    this.at.needsUpdate = this.look.needsUpdate = true;
  }
}
