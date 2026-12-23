/**
 * All the other cars, drawn together.
 *
 * Every rival shares the same few shapes and only differs in place, paint and
 * number, so the graphics card gets a handful of orders for the whole field.
 * Cars further away use a simpler shape.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Config } from '../config';
import type { Entrant } from '../race/entrants';
import { FR, RL, WHEELS, type CarState } from '../sim/car';
import { clamp } from '../sim/math';
import { TIRE_COLORS, type Compound } from '../sim/tires';
import { BAND, CarModel, LIME, VIOLET, makeWheel, standOn, type CarPlace } from './carModel';

/** Closer than this gets the better shape, m. */
const NEAR = 45;
const FIXED = 0;
const MAIN = 1;
const ACCENT = 2;
const LAMP = 3;

/** One shape with a color per point, and a note of which points take the team's paint. */
function flatten(group: THREE.Group): THREE.BufferGeometry {
  group.updateMatrixWorld(true);
  const inverse = group.matrixWorld.clone().invert();
  const pieces: THREE.BufferGeometry[] = [];
  group.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const material = o.material as THREE.MeshStandardMaterial;
    const g = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()) as THREE.BufferGeometry;
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inverse, o.matrixWorld));
    const n = g.attributes.position.count;
    const color = new Float32Array(n * 3);
    const paint = new Float32Array(n);
    const lamp = material.emissive && material.emissive.r > 0.5;
    const own = material.vertexColors ? g.attributes.color : null;
    const c = new THREE.Color();
    const is = (a: THREE.Color, b: THREE.Color) => Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b) < 0.01;
    for (let i = 0; i < n; i++) {
      if (own) c.setRGB(own.getX(i), own.getY(i), own.getZ(i));
      else c.copy(material.color);
      color.set([c.r, c.g, c.b], i * 3);
      paint[i] = lamp ? LAMP : is(c, VIOLET) ? MAIN : is(c, LIME) || is(c, BAND) ? ACCENT : FIXED;
    }
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    g.setAttribute('color', new THREE.BufferAttribute(color, 3));
    g.setAttribute('paint', new THREE.BufferAttribute(paint, 1));
    g.clearGroups();
    pieces.push(g);
  });
  return mergeGeometries(pieces);
}

/** A material that reads each car's paint, shade and brake light from its own slot. */
function fieldMaterial(options: THREE.MeshStandardMaterialParameters, painted: boolean): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial(options);
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec2 state; varying vec2 vState;
        ${painted ? 'attribute float paint; attribute vec3 mainPaint; attribute vec3 accentPaint;' : ''}`)
      .replace('#include <color_vertex>', `#include <color_vertex>
        vState = vec2(state.x, 0.0);
        ${painted ? `if (paint > 2.5) vState.y = 0.3 + 4.0 * state.y;
        else if (paint > 1.5) vColor.rgb = accentPaint;
        else if (paint > 0.5) vColor.rgb = mainPaint;` : ''}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vState;')
      .replace('#include <opaque_fragment>', `outgoingLight = outgoingLight * mix(0.45, 1.0, vState.x) + vec3(1.0, 0.1, 0.06) * vState.y;
        #include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => `field-${painted}`;
  return material;
}

/** One shared shape with room for every rival. */
class Batch {
  readonly mesh: THREE.InstancedMesh;
  private readonly state: THREE.InstancedBufferAttribute;
  private readonly mainPaint: THREE.InstancedBufferAttribute | null = null;
  private readonly accentPaint: THREE.InstancedBufferAttribute | null = null;

  constructor(geometry: THREE.BufferGeometry, material: THREE.Material, room: number, shadows: boolean, painted: boolean) {
    this.state = new THREE.InstancedBufferAttribute(new Float32Array(room * 2), 2);
    geometry.setAttribute('state', this.state);
    if (painted) {
      this.mainPaint = new THREE.InstancedBufferAttribute(new Float32Array(room * 3), 3);
      this.accentPaint = new THREE.InstancedBufferAttribute(new Float32Array(room * 3), 3);
      geometry.setAttribute('mainPaint', this.mainPaint);
      geometry.setAttribute('accentPaint', this.accentPaint);
    }
    this.mesh = new THREE.InstancedMesh(geometry, material, room);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = shadows;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }

  clear(): void {
    this.mesh.count = 0;
  }

  add(at: THREE.Matrix4, sun: number, braking: number, main?: THREE.Color, accent?: THREE.Color): void {
    const k = this.mesh.count++;
    this.mesh.setMatrixAt(k, at);
    this.state.setXY(k, sun, braking);
    if (main) this.mainPaint?.setXYZ(k, main.r, main.g, main.b);
    if (accent) this.accentPaint?.setXYZ(k, accent.r, accent.g, accent.b);
  }

  done(): void {
    this.mesh.instanceMatrix.needsUpdate = this.state.needsUpdate = true;
    if (this.mainPaint) this.mainPaint.needsUpdate = this.accentPaint!.needsUpdate = true;
    this.mesh.visible = this.mesh.count > 0;
  }
}

const bright = (hex: number) => { const c = new THREE.Color(hex).convertLinearToSRGB(); return 0.3 * c.r + 0.59 * c.g + 0.11 * c.b; };

/** Everyone's number in one picture: top row for the nose, bottom row for the engine cover. */
function numberSheet(cars: Entrant[]): THREE.CanvasTexture {
  const el = document.createElement('canvas');
  el.width = 128 * cars.length;
  el.height = 128;
  const g = el.getContext('2d')!;
  g.font = 'italic 800 58px "Avenir Next Condensed", "Arial Narrow", system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  cars.forEach(({ number, team }, k) => {
    [team.accent, team.main].forEach((under, row) => {
      g.fillStyle = bright(under) > 0.5 ? '#15161a' : '#f6f6ff';
      g.fillText(String(number), 128 * k + 64, 64 * row + 35);
    });
  });
  const map = new THREE.CanvasTexture(el);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

function numberPlates(c: Config): THREE.BufferGeometry {
  const front = c.car.wheelbase * (1 - c.car.frontWeight);
  const plate = (height: number, row: number, place: (o: THREE.Object3D) => void) => {
    const g = new THREE.PlaneGeometry(height * 2, height);
    for (let i = 0; i < g.attributes.uv.count; i++) g.attributes.uv.setY(i, (g.attributes.uv.getY(i) + 1 - row) / 2);
    const o = new THREE.Object3D();
    place(o);
    o.updateMatrix();
    return g.applyMatrix4(o.matrix);
  };
  return mergeGeometries([
    plate(0.26, 0, (o) => { o.position.set(front + 0.62, 0.352, 0); o.rotation.set(-Math.PI / 2, 0, -Math.PI / 2); }),
    ...[-1, 1].map((s) => plate(0.24, 1, (o) => { o.position.set(-0.62, 0.78, s * 0.132); o.rotation.y = s > 0 ? 0 : Math.PI; })),
  ]);
}

/** A soft dark patch under each car, since only the player's surroundings get real shadows. */
function shade(): THREE.Mesh<THREE.BufferGeometry, THREE.Material> {
  const el = document.createElement('canvas');
  el.width = 128;
  el.height = 64;
  const g = el.getContext('2d')!;
  g.filter = 'blur(7px)';
  g.fillStyle = 'rgba(0,0,0,0.75)';
  g.fillRect(14, 13, 100, 38);
  const map = new THREE.CanvasTexture(el);
  return new THREE.Mesh(new THREE.PlaneGeometry(6.6, 3).rotateX(-Math.PI / 2).translate(0.2, 0.025, 0),
    new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }));
}

const BANDS = Object.fromEntries(Object.entries(TIRE_COLORS).map(([kind, color]) => [kind, new THREE.Color(color)])) as Record<Compound, THREE.Color>;

export interface RivalView { car: CarState; at: CarPlace; braking: number; sun: number }

export class Rivals {
  readonly root = new THREE.Group();
  private readonly near: Batch;
  private readonly far: Batch;
  private readonly nearWheels: Batch;
  private readonly farWheels: Batch;
  private readonly plates: THREE.InstancedMesh;
  private readonly slots: THREE.InstancedBufferAttribute;
  private readonly shades: THREE.InstancedMesh;
  private readonly paint: [THREE.Color, THREE.Color][];
  private readonly spin: number[][];
  private readonly sun: number[];
  private readonly place = new THREE.Matrix4();
  private readonly part = new THREE.Matrix4();
  private readonly turn = new THREE.Matrix4();
  private readonly frontX: number;

  constructor(private readonly c: Config, cars: Entrant[]) {
    const room = Math.max(1, cars.length);
    const body = (detail: number) => flatten(new CarModel(c, false, detail, null).body);
    const look = { vertexColors: true, roughness: 0.36, metalness: 0.12 };
    const paintwork = fieldMaterial(look, true);
    const rubber = fieldMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.1, side: THREE.DoubleSide, envMapIntensity: 0.6 }, true);
    this.near = new Batch(body(0.5), paintwork, room, true, true);
    this.far = new Batch(body(0.25), paintwork, room, false, true);
    const wheel = (detail: number) => flatten(makeWheel(c.tire.radius, 0.32, detail));
    this.nearWheels = new Batch(wheel(0.5), rubber, room * 4, true, true);
    this.farWheels = new Batch(wheel(0.22), rubber, room * 4, false, true);

    const map = numberSheet(cars);
    const numbers = new THREE.MeshStandardMaterial({ map, transparent: true, roughness: 0.4, polygonOffset: true, polygonOffsetFactor: -2 });
    numbers.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float slot;')
        .replace('#include <uv_vertex>', `#include <uv_vertex>\nvMapUv.x = (vMapUv.x + slot) / ${room.toFixed(1)};`);
    };
    const plates = numberPlates(c);
    this.slots = new THREE.InstancedBufferAttribute(new Float32Array(room), 1);
    plates.setAttribute('slot', this.slots);
    this.plates = new THREE.InstancedMesh(plates, numbers, room);
    const patch = shade();
    this.shades = new THREE.InstancedMesh(patch.geometry, patch.material, room);
    this.plates.frustumCulled = this.shades.frustumCulled = false;
    this.shades.renderOrder = 2;

    this.root.add(this.near.mesh, this.far.mesh, this.nearWheels.mesh, this.farWheels.mesh, this.plates, this.shades);
    this.paint = cars.map(({ team }) => [new THREE.Color(team.main), new THREE.Color(team.accent)]);
    this.spin = cars.map(() => [0, 0, 0, 0]);
    this.sun = cars.map(() => 1);
    this.frontX = c.car.wheelbase * (1 - c.car.frontWeight);
  }

  update(views: RivalView[], eye: THREE.Vector3, dt: number): void {
    const { near, far, nearWheels, farWheels, place, part, turn, c } = this;
    for (const b of [near, far, nearWheels, farWheels]) b.clear();
    this.plates.count = this.shades.count = 0;
    views.forEach(({ car, at, braking, sun }, k) => {
      standOn(at, place);
      this.shades.setMatrixAt(this.shades.count++, place);
      this.sun[k] += (sun - this.sun[k]) * (1 - Math.exp(-dt / 0.05));
      const away = Math.hypot(at.x - eye.x, -at.y - eye.z);
      const close = away < NEAR;
      const lean = turn.makeRotationFromEuler(new THREE.Euler(clamp(car.accelSide * 0.0011, -0.035, 0.035), 0, clamp(car.accelLong * 0.0007, -0.03, 0.02)));
      part.multiplyMatrices(place, lean);
      (close ? near : far).add(part, this.sun[k], braking, ...this.paint[k]);
      if (away < 80) {
        this.plates.setMatrixAt(this.plates.count, part);
        this.slots.setX(this.plates.count++, k);
      }
      const band = BANDS[car.tires?.kind ?? 'soft'];
      for (const i of WHEELS) {
        const spin = this.spin[k];
        spin[i] = (spin[i] - car.wheels[i].spin * dt) % (Math.PI * 2);
        const front = i <= FR;
        turn.makeRotationFromEuler(new THREE.Euler(0, front ? car.steerAngle : 0, spin[i], 'YXZ'));
        if (!front) turn.scale(new THREE.Vector3(1, 1, 1.25)); // rear tires are wider
        turn.setPosition(front ? this.frontX : this.frontX - c.car.wheelbase, c.tire.radius, (i === 0 || i === RL ? -1 : 1) * (c.car.trackWidth / 2));
        part.multiplyMatrices(place, turn);
        (close ? nearWheels : farWheels).add(part, this.sun[k], 0, band, band);
      }
    });
    for (const b of [near, far, nearWheels, farWheels]) b.done();
    this.plates.instanceMatrix.needsUpdate = this.shades.instanceMatrix.needsUpdate = this.slots.needsUpdate = true;
  }

  dispose(): void {
    this.root.removeFromParent();
    for (const o of this.root.children) if (o instanceof THREE.InstancedMesh) { o.geometry.dispose(); o.dispose(); (o.material as THREE.Material).dispose(); }
  }
}
