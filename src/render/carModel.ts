/** The car you see. Built from code, with made-up livery. Points along +x, wheels rest on height 0. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Config } from '../config';
import { FL, FR, RL, WHEELS, type CarState } from '../sim/car';
import { CURB, GRASS, GRAVEL, SAND } from '../sim/ground';
import { TIRE_COLORS, type Compound } from '../sim/tires';

export const VIOLET = new THREE.Color(0x43209c);
export const LIME = new THREE.Color(0xd4ff3a);
const CARBON = new THREE.Color(0x15161a);

type Section = [x: number, centerY: number, halfWidth: number, halfHeight: number, squareness: number];

/** Skin a smooth body over a list of cross-sections. */
function loft(sections: Section[], paint: (x: number, up: number, side: number) => THREE.Color, z = 0, detail = 1): THREE.BufferGeometry {
  const around = Math.round(16 * detail) * 4;
  const rows: Section[] = [];
  const curve = sections.map((s) => s);
  for (let i = 0; i < curve.length - 1; i++) {
    const p = [curve[Math.max(0, i - 1)], curve[i], curve[i + 1], curve[Math.min(curve.length - 1, i + 2)]];
    const cuts = Math.max(2, Math.round(12 * detail));
    for (let k = 0; k < cuts + (i === curve.length - 2 ? 1 : 0); k++) {
      const t = k / cuts;
      rows.push([0, 1, 2, 3, 4].map((j) => {
        const [a, b, c, d] = p.map((s) => s[j]);
        const v = 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
        return j === 0 ? b + (c - b) * t : Math.min(Math.max(v, Math.min(b, c) - 0.02), Math.max(b, c) + 0.02);
      }) as Section);
    }
  }
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  for (const [x, cy, hw, hh, sq] of rows) {
    for (let j = 0; j < around; j++) {
      const a = (j / around) * Math.PI * 2;
      const cs = Math.cos(a);
      const sn = Math.sin(a);
      const e = 2 / sq;
      const side = Math.sign(cs) * Math.pow(Math.abs(cs), e);
      const up = Math.sign(sn) * Math.pow(Math.abs(sn), e);
      pos.push(x, cy + Math.max(hh, 0.001) * up, z + Math.max(hw, 0.001) * side);
      const c = paint(x, up, side);
      col.push(c.r, c.g, c.b);
    }
  }
  for (let i = 0; i < rows.length - 1; i++) {
    for (let j = 0; j < around; j++) {
      const a = i * around + j;
      const b = i * around + ((j + 1) % around);
      idx.push(a, b, a + around, b, b + around, a + around);
    }
  }
  for (const [row, flip] of [[0, false], [rows.length - 1, true]] as const) {
    const c = pos.length / 3;
    pos.push(rows[row][0], rows[row][1], z);
    col.push(...col.slice(row * around * 3, row * around * 3 + 3));
    for (let j = 0; j < around; j++) {
      const a = row * around + j;
      const b = row * around + ((j + 1) % around);
      idx.push(...(flip ? [c, a, b] : [c, b, a]));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // One flat color per panel keeps the edges between paint colors sharp.
  const faces = g.toNonIndexed();
  const c = faces.attributes.color;
  const sides = (rows.length - 1) * around * 6;
  for (let i = 0; i < c.count; i++) {
    const first = i < sides ? i - (i % 6) : i - (i % 3);
    c.setXYZ(i, c.getX(first), c.getY(first), c.getZ(first));
  }
  return faces;
}

/** A thin wing plate, seen from the side as a gentle curve. */
function plate(chord: number, span: number, thickness: number, curveUp: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(chord, thickness, span, 8, 1, 1);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const t = 0.5 - p.getX(i) / chord; // 0 at the leading edge, 1 at the trailing edge
    p.setY(i, p.getY(i) * (1 - 0.6 * t) + curveUp * t * t);
  }
  g.computeVertexNormals();
  return g;
}

function rod(a: THREE.Vector3, b: THREE.Vector3, r: number, material: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, a.distanceTo(b), 8), material);
  mesh.position.copy(a).lerp(b, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return mesh;
}

/** The band on the tire's side. Its color says which tire it is. */
export const BAND = new THREE.Color(0xffd23a);
const bandMaterial = () => new THREE.MeshStandardMaterial({ color: BAND, roughness: 0.6, side: THREE.DoubleSide });

export function makeWheel(radius: number, width: number, detail = 1, stripe = bandMaterial()): THREE.Group {
  const round = (n: number) => Math.max(8, Math.round(n * detail));
  const group = new THREE.Group();
  const w = width / 2;
  const outline = [
    [radius * 0.68, -w * 0.94], [radius * 0.8, -w], [radius * 0.94, -w * 0.94], [radius, -w * 0.74],
    [radius, w * 0.74], [radius * 0.94, w * 0.94], [radius * 0.8, w], [radius * 0.68, w * 0.94],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const rubber = new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.82, side: THREE.DoubleSide, envMapIntensity: 0.5 });
  const tire = new THREE.Mesh(new THREE.LatheGeometry(outline, round(56)).rotateX(Math.PI / 2), rubber);
  const metal = new THREE.MeshStandardMaterial({ color: 0x2a2c31, roughness: 0.35, metalness: 0.8 });
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.69, radius * 0.69, width * 0.7, round(40), 1, true).rotateX(Math.PI / 2), metal);
  metal.side = THREE.DoubleSide;
  group.add(tire, rim);
  const spokeMaterial = new THREE.MeshStandardMaterial({ color: 0x5b5f68, roughness: 0.3, metalness: 0.85 });
  for (const side of [-1, 1]) {
    for (let k = 0; k < 7; k++) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(radius * 0.66, 0.035, 0.02), spokeMaterial);
      const a = (k / 7) * Math.PI * 2;
      spoke.position.set(Math.cos(a) * radius * 0.35, Math.sin(a) * radius * 0.35, side * w * 0.68);
      spoke.rotation.z = a;
      group.add(spoke);
    }
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.05, round(16)).rotateX(Math.PI / 2), spokeMaterial);
    hub.position.z = side * w * 0.72;
    // The sidewall band is broken in two places, so you can see the wheel turning.
    for (const from of [0.15, Math.PI + 0.15]) {
      const band = new THREE.Mesh(new THREE.RingGeometry(radius * 0.8, radius * 0.88, round(40), 1, from, Math.PI - 0.5), stripe);
      band.position.z = side * (w + 0.002);
      group.add(band);
    }
    group.add(hub);
  }
  mergeByMaterial(group);
  return group;
}

function decal(text: string, height: number, color: string): THREE.Mesh {
  const el = document.createElement('canvas');
  el.width = 256;
  el.height = 128;
  const g = el.getContext('2d')!;
  g.font = 'italic 800 112px "Avenir Next Condensed", "Arial Narrow", system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = color;
  g.fillText(text, 128, 70);
  const map = new THREE.CanvasTexture(el);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return new THREE.Mesh(
    new THREE.PlaneGeometry(height * 2, height),
    new THREE.MeshStandardMaterial({ map, transparent: true, roughness: 0.4, polygonOffset: true, polygonOffsetFactor: -2 }),
  );
}

/** Join every piece that shares a material, so the graphics card is asked to draw far fewer things. */
function mergeByMaterial(group: THREE.Group): void {
  group.updateMatrixWorld(true);
  const inverse = group.matrixWorld.clone().invert();
  const byMaterial = new Map<THREE.Material, THREE.BufferGeometry[]>();
  group.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const material = o.material as THREE.MeshStandardMaterial;
    const flat = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    for (const name of Object.keys(flat.attributes)) {
      const keep = name === 'position' || name === 'normal' || (name === 'color' && material.vertexColors) || (name === 'uv' && material.map);
      if (!keep) flat.deleteAttribute(name);
    }
    flat.clearGroups();
    flat.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inverse, o.matrixWorld));
    byMaterial.set(material, [...(byMaterial.get(material) ?? []), flat]);
  });
  group.clear();
  for (const [material, pieces] of byMaterial) {
    const mesh = new THREE.Mesh(mergeGeometries(pieces), material);
    mesh.castShadow = !material.transparent;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
}

/** Where to draw a car: position, heading and the slope it stands on. */
export interface CarPlace { x: number; y: number; z: number; heading: number; slopeX: number; slopeY: number }

const forward = new THREE.Vector3();
const up = new THREE.Vector3();
const right = new THREE.Vector3();
const basis = new THREE.Matrix4();

/** Where a car's own axes end up in the scene, standing square on the slope. */
export function standOn(at: CarPlace, out: THREE.Matrix4): THREE.Matrix4 {
  up.set(-at.slopeX, 1, at.slopeY).normalize();
  const cos = Math.cos(at.heading);
  const sin = Math.sin(at.heading);
  forward.set(cos, at.slopeX * cos + at.slopeY * sin, -sin).normalize();
  right.crossVectors(forward, up).normalize();
  up.crossVectors(right, forward);
  return out.makeBasis(forward, up, right).setPosition(at.x, at.z, -at.y);
}

/** See-through, brighter at the edges, so the ghost never hides the road. */
function ghostMaterials(): { depth: THREE.Material; glow: THREE.ShaderMaterial } {
  const depth = new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true });
  const glow = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { strength: { value: 1 } },
    vertexShader: `varying vec3 vN; varying vec3 vV;
      void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-p.xyz); gl_Position = projectionMatrix * p; }`,
    fragmentShader: `varying vec3 vN; varying vec3 vV; uniform float strength;
      void main() { float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.6);
        gl_FragColor = vec4(mix(vec3(0.55, 0.85, 1.0), vec3(1.0), rim), strength * (0.2 + 0.55 * rim)); }`,
  });
  return { depth, glow };
}

export class CarModel {
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();
  /** The parts that would block the driver's own view. */
  private readonly head = new THREE.Group();
  private readonly wheels: { steer: THREE.Group; spin: THREE.Group }[] = [];
  private readonly rainLight: THREE.MeshStandardMaterial;
  private readonly spinAngle = [0, 0, 0, 0];
  private readonly band = bandMaterial();
  private readonly sunlight = { value: 1 };
  private glow: THREE.ShaderMaterial | null = null;
  private time = 0;

  /** `detail` thins out the curves, for cars seen from further away. `number` null leaves the numbers off. */
  constructor(c: Config, ghost = false, detail = 1, number: string | null = '27') {
    const front = c.car.wheelbase * (1 - c.car.frontWeight);
    const rear = front - c.car.wheelbase;
    const R = c.tire.radius;
    const half = c.car.trackWidth / 2;

    const shell = new THREE.MeshPhysicalMaterial({
      vertexColors: true, roughness: 0.32, metalness: 0.15, clearcoat: 0.9, clearcoatRoughness: 0.12,
    });
    const carbon = new THREE.MeshStandardMaterial({ color: CARBON, roughness: 0.5, metalness: 0.3 });
    const lime = new THREE.MeshStandardMaterial({ color: LIME, roughness: 0.4 });
    const violet = new THREE.MeshPhysicalMaterial({ color: VIOLET, roughness: 0.3, clearcoat: 0.9 });
    const add = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, tilt = 0, to = this.body) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(x, y, z);
      mesh.rotation.z = tilt;
      to.add(mesh);
      return mesh;
    };

    // Nose, cockpit and engine cover, front to back.
    const tip = front + 0.92;
    add(loft([
      [tip, 0.2, 0.07, 0.035, 2.4],
      [front + 0.55, 0.26, 0.13, 0.08, 2.6],
      [front, 0.36, 0.19, 0.14, 3],
      [front - 0.7, 0.41, 0.26, 0.19, 3.4],
      [0.5, 0.42, 0.35, 0.23, 3.6],
      [-0.1, 0.42, 0.37, 0.24, 3.4],
      [-0.7, 0.4, 0.34, 0.25, 3],
      [rear + 0.15, 0.36, 0.2, 0.2, 2.6],
      [rear - 0.45, 0.34, 0.08, 0.1, 2.4],
    ], (x, up, side) => (up < -0.55 ? CARBON : x > front + 0.42 ? LIME : Math.abs(side) > 0.9 && x > 0.2 && Math.abs(up) < 0.25 ? LIME : VIOLET), 0, detail), shell);

    // Airbox and spine behind the driver's head.
    add(loft([
      [-0.12, 0.84, 0.1, 0.1, 2.4],
      [-0.4, 0.78, 0.13, 0.17, 2.4],
      [-0.9, 0.66, 0.11, 0.2, 2.2],
      [rear + 0.1, 0.52, 0.05, 0.16, 2],
      [rear - 0.35, 0.42, 0.02, 0.08, 2],
    ], (x) => (x > -0.2 ? CARBON : x < -0.75 && x > -0.95 ? LIME : VIOLET), 0, detail), shell);

    // Sidepods.
    for (const s of [-1, 1]) {
      add(loft([
        [0.62, 0.42, 0.17, 0.13, 3.6],
        [0.4, 0.38, 0.27, 0.2, 3.8],
        [-0.2, 0.34, 0.29, 0.21, 3.4],
        [-0.9, 0.28, 0.22, 0.15, 3],
        [rear + 0.25, 0.2, 0.09, 0.07, 2.6],
      ], (x, up, side) => (x > 0.59 ? CARBON : up < -0.5 ? CARBON : up > 0.2 && side * s > 0.72 ? LIME : VIOLET), s * 0.5, detail), shell);
    }

    // Floor.
    const outline = new THREE.Shape();
    outline.moveTo(front - 0.75, 0.25);
    outline.lineTo(front - 1.0, 0.62);
    outline.lineTo(0.3, 0.76);
    outline.lineTo(rear + 0.5, 0.76);
    outline.lineTo(rear + 0.3, 0.52);
    outline.lineTo(rear - 0.4, 0.5);
    outline.lineTo(rear - 0.4, -0.5);
    outline.lineTo(rear + 0.3, -0.52);
    outline.lineTo(rear + 0.5, -0.76);
    outline.lineTo(0.3, -0.76);
    outline.lineTo(front - 1.0, -0.62);
    outline.lineTo(front - 0.75, -0.25);
    add(new THREE.ExtrudeGeometry(outline, { depth: 0.035, bevelEnabled: false }).rotateX(-Math.PI / 2), carbon, 0, 0.06);
    for (const s of [-1, 1]) add(new THREE.BoxGeometry(1.5, 0.05, 0.015), lime, -0.35, 0.1, s * 0.755);

    // Front wing.
    const nose = tip - 0.12;
    add(plate(0.3, 1.9, 0.022, 0.03), carbon, nose + 0.12, 0.1);
    for (const s of [-1, 1]) {
      add(plate(0.2, 0.72, 0.016, 0.06), violet, nose - 0.04, 0.15, s * 0.57, -0.12);
      add(plate(0.16, 0.7, 0.014, 0.07), lime, nose - 0.17, 0.21, s * 0.58, -0.25);
      add(new THREE.BoxGeometry(0.52, 0.2, 0.018), violet, nose, 0.18, s * 0.95);
      add(new THREE.BoxGeometry(0.05, 0.1, 0.02), carbon, nose + 0.02, 0.16, s * 0.1);
    }

    // Rear wing.
    const wingX = rear - 0.5;
    add(plate(0.3, 0.98, 0.028, 0.05), violet, wingX, 0.82, 0, -0.1);
    add(plate(0.2, 0.98, 0.02, 0.08), lime, wingX - 0.2, 0.92, 0, -0.4);
    add(plate(0.22, 0.9, 0.02, 0.05), carbon, wingX + 0.04, 0.42, 0, -0.2);
    for (const s of [-1, 1]) add(new THREE.BoxGeometry(0.55, 0.62, 0.016), violet, wingX - 0.05, 0.69, s * 0.5);
    add(new THREE.BoxGeometry(0.16, 0.5, 0.03), carbon, wingX + 0.05, 0.57);
    this.rainLight = new THREE.MeshStandardMaterial({ color: 0x3a0505, emissive: 0xff2418, emissiveIntensity: 0.3 });
    add(new THREE.BoxGeometry(0.03, 0.12, 0.07), this.rainLight, rear - 0.5, 0.33);

    // Cockpit, driver and halo.
    add(new THREE.SphereGeometry(1, 28, 14).scale(0.46, 0.05, 0.24), new THREE.MeshStandardMaterial({ color: 0x08080a, roughness: 0.9 }), 0.28, 0.645, 0, 0, this.head);
    add(new THREE.SphereGeometry(0.135, 28, 20), new THREE.MeshPhysicalMaterial({ color: 0xf6f3ea, roughness: 0.25, clearcoat: 1 }), 0.14, 0.76, 0, 0, this.head);
    add(new THREE.SphereGeometry(0.138, 28, 10, -0.95, 1.9, 1.15, 0.55), new THREE.MeshStandardMaterial({ color: 0x101018, roughness: 0.08, metalness: 0.7, side: THREE.DoubleSide }), 0.14, 0.76, 0, 0, this.head);
    add(new THREE.TorusGeometry(0.137, 0.012, 8, 32).rotateY(Math.PI / 2), lime, 0.12, 0.77, 0, 0, this.head);
    const hoop = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.2, 0.72, -0.3), new THREE.Vector3(0.1, 0.86, -0.3), new THREE.Vector3(0.45, 0.9, -0.2),
      new THREE.Vector3(0.62, 0.9, 0),
      new THREE.Vector3(0.45, 0.9, 0.2), new THREE.Vector3(0.1, 0.86, 0.3), new THREE.Vector3(-0.2, 0.72, 0.3),
    ]);
    add(new THREE.TubeGeometry(hoop, 48, 0.026, 10), carbon);
    this.body.add(rod(new THREE.Vector3(0.62, 0.9, 0), new THREE.Vector3(0.82, 0.6, 0), 0.02, carbon));
    for (const s of [-1, 1]) {
      this.body.add(rod(new THREE.Vector3(0.7, 0.6, s * 0.28), new THREE.Vector3(0.72, 0.68, s * 0.5), 0.01, carbon));
      add(new THREE.BoxGeometry(0.05, 0.07, 0.17), violet, 0.72, 0.7, s * 0.55, 0, this.head);
    }

    // Suspension.
    for (const [x, inner, y] of [[front, 0.17, 0.36], [rear, 0.16, 0.34]]) {
      for (const s of [-1, 1]) {
        const hub = (up: number) => new THREE.Vector3(x, R + up, s * (half - 0.12));
        for (const dx of [-0.28, 0.24]) {
          this.body.add(rod(new THREE.Vector3(x + dx, y + 0.1, s * inner), hub(0.1), 0.013, carbon));
          this.body.add(rod(new THREE.Vector3(x + dx, y - 0.12, s * inner), hub(-0.12), 0.013, carbon));
        }
      }
    }

    // Number 27 on the nose and engine cover.
    if (number) {
      const onNose = decal(number, 0.26, '#16102c');
      onNose.position.set(front + 0.62, 0.352, 0);
      onNose.rotation.set(-Math.PI / 2, 0, -Math.PI / 2);
      this.body.add(onNose);
    }
    for (const s of number ? [-1, 1] : []) {
      const d = decal(number!, 0.24, '#f4f4ff');
      d.position.set(-0.62, 0.78, s * 0.132);
      d.rotation.y = s > 0 ? 0 : Math.PI;
      this.body.add(d);
    }

    mergeByMaterial(this.body);
    mergeByMaterial(this.head);
    this.body.add(this.head);
    this.root.add(this.body);

    for (const i of WHEELS) {
      const steer = new THREE.Group();
      const spin = makeWheel(R, i < RL ? 0.32 : 0.4, detail, this.band);
      steer.add(spin);
      steer.position.set(i < RL ? front : rear, R, (i === FL || i === RL ? -1 : 1) * half);
      this.wheels.push({ steer, spin });
      this.root.add(steer);
    }

    if (ghost) this.turnIntoGhost();
    else this.dimInShade();
  }

  private turnIntoGhost(): void {
    const { depth, glow } = ghostMaterials();
    this.glow = glow;
    const meshes: THREE.Mesh[] = [];
    this.root.traverse((o) => { if (o instanceof THREE.Mesh) meshes.push(o); });
    for (const mesh of meshes) {
      if ((mesh.material as THREE.MeshStandardMaterial).map) { mesh.removeFromParent(); continue; }
      mesh.castShadow = mesh.receiveShadow = false;
      const shell = new THREE.Mesh(mesh.geometry, glow);
      shell.renderOrder = 11;
      mesh.material = depth;
      mesh.renderOrder = 10;
      mesh.parent!.add(shell);
    }
  }

  /** Lets the whole car get darker under trees. */
  private dimInShade(): void {
    const done = new Set<THREE.Material>();
    this.root.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || done.has(o.material as THREE.Material)) return;
      const material = o.material as THREE.Material;
      done.add(material);
      material.onBeforeCompile = (shader) => {
        shader.uniforms.sunlight = this.sunlight;
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform float sunlight;')
          .replace('#include <opaque_fragment>', 'outgoingLight *= mix(0.45, 1.0, sunlight);\n#include <opaque_fragment>');
      };
    });
  }

  /** Seen from the driver's seat: no helmet, and the cockpit's own mirrors. */
  sit(seated: boolean): void {
    this.head.visible = !seated;
  }

  /** Paint the tires' side bands. */
  setTires(kind: Compound): void {
    this.band.color.set(TIRE_COLORS[kind]);
  }

  private place(at: CarPlace): void {
    standOn(at, basis);
    this.root.position.setFromMatrixPosition(basis);
    this.root.quaternion.setFromRotationMatrix(basis);
  }

  /** Move the ghost. `strength` fades it, 0 to 1. */
  updateGhost(at: CarPlace, steer: number, speed: number, frameTime: number, strength: number, radius: number): void {
    this.place(at);
    this.root.visible = strength > 0.01;
    this.glow!.uniforms.strength.value = strength;
    for (const i of WHEELS) {
      this.spinAngle[i] = (this.spinAngle[i] - (speed / radius) * frameTime) % (Math.PI * 2);
      this.wheels[i].spin.rotation.z = this.spinAngle[i];
      if (i === FL || i === FR) this.wheels[i].steer.rotation.y = steer;
    }
  }

  update(car: CarState, at: CarPlace, frameTime: number, braking: number, sun: number): void {
    this.place(at);
    this.sunlight.value += (sun - this.sunlight.value) * (1 - Math.exp(-frameTime / 0.05));
    this.time += frameTime;
    // The body leans a little more than a real F1 car, so weight shift is easy to see.
    this.body.rotation.z = THREE.MathUtils.clamp(car.accelLong * 0.0007, -0.03, 0.02);
    this.body.rotation.x = THREE.MathUtils.clamp(car.accelSide * 0.0011, -0.035, 0.035);
    // Curbs, grass and gravel shake it.
    const speed = Math.hypot(car.vx, car.vy);
    let rough = 0;
    for (const w of car.wheels) rough += w.surface === CURB ? 0.3 : w.surface === GRASS || w.surface === SAND ? 0.2 : w.surface === GRAVEL ? 0.3 : 0;
    const shake = Math.min(1, rough) * Math.min(1, speed / 25);
    this.body.position.y = 0.014 * shake * Math.sin(this.time * 83);
    this.body.rotation.x += 0.007 * shake * Math.sin(this.time * 61 + 1);
    for (const i of WHEELS) {
      this.spinAngle[i] = (this.spinAngle[i] - car.wheels[i].spin * frameTime) % (Math.PI * 2);
      this.wheels[i].spin.rotation.z = this.spinAngle[i];
      if (i === FL || i === FR) this.wheels[i].steer.rotation.y = car.steerAngle;
    }
    this.rainLight.emissiveIntensity = 0.3 + braking * 4;
  }
}
