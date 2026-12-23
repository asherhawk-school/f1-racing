/** What stands around each kind of track: buildings and a harbor, or rocks, cacti and mesas. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Track } from '../track/build';
import { randomFrom, type Land } from '../track/forest';
import type { Theme } from '../track/source';
import { canvas, pictureOf, type WorldLook } from './world';

export const LOOKS: Record<Theme, Omit<WorldLook, 'sun'> & { sun: [number, number, number] }> = {
  forest: {
    sun: [-0.66, 0.4, 0.5], haze: 0xc6d0cc, hazeFrom: 160, hazeTo: 1500,
    hills: [{ r: 3000, base: 160, tall: 330, color: 0xa2b3b8, seed: 5 }, { r: 2700, base: 90, tall: 210, color: 0x7f9690, seed: 9 }],
  },
  city: {
    sun: [0.42, 0.62, 0.66], haze: 0xc9d6df, hazeFrom: 260, hazeTo: 1700,
    hills: [{ r: 3000, base: 60, tall: 260, color: 0xaebfcb, seed: 3 }, { r: 2700, base: 20, tall: 120, color: 0x8fa5b3, seed: 12 }],
  },
  desert: {
    sun: [-0.5, 0.46, -0.62], haze: 0xe6cfae, hazeFrom: 300, hazeTo: 2300,
    hills: [{ r: 3000, base: 70, tall: 420, color: 0xc79a80, seed: 4, flat: true }, { r: 2700, base: 40, tall: 260, color: 0xa86a4c, seed: 17, flat: true }],
  },
};

/** Colors for the land, the strip beside the road and its texture grain. */
export const GROUNDS: Record<Theme, { land: [number, number, number]; edge: [number, number, number]; grain: number; stripes: boolean }> = {
  forest: { land: [78, 92, 48], edge: [96, 122, 58], grain: 44, stripes: true },
  city: { land: [128, 128, 124], edge: [150, 147, 140], grain: 14, stripes: false },
  desert: { land: [190, 134, 88], edge: [202, 150, 102], grain: 26, stripes: false },
};

export interface Block { x: number; y: number; z: number; long: number; deep: number; tall: number; turn: number; tone: number }

/** Rows of buildings along the streets, never closer to the road than the walls. */
export function placeBuildings(track: Track, land: Land, keepClear: (x: number, y: number) => boolean): Block[] {
  const random = randomFrom(track.seed);
  const blocks: Block[] = [];
  const fits = (b: Block) => {
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]]) {
      const a = (u * b.long) / 2;
      const d = (v * b.deep) / 2;
      const x = b.x + Math.cos(b.turn) * a - Math.sin(b.turn) * d;
      const y = b.y + Math.sin(b.turn) * a + Math.cos(b.turn) * d;
      if (keepClear(x, y) || land.at(x, y).clear < 2.5) return false;
    }
    return blocks.every((o) => Math.hypot(o.x - b.x, o.y - b.y) > (Math.min(o.long, o.deep) + Math.min(b.long, b.deep)) / 2 + Math.abs(o.long - o.deep) * 0.25 + 2);
  };
  for (const row of [0, 1, 2]) {
    for (let i = 0; i < track.count; i += 9) {
      for (const s of [0, 1] as const) {
        const long = 15 + random() * 16;
        const deep = 13 + random() * 9;
        const tall = (row === 0 ? 9 + random() * 13 : 14 + random() * 30) * (random() < 0.08 ? 1.7 : 1);
        const out = track.wall[s][i] + 4 + deep / 2 + row * 27 + random() * 3;
        const side = s === 0 ? out : -out;
        const h = track.heading[i];
        const x = track.x[i] - Math.sin(h) * side;
        const y = track.y[i] + Math.cos(h) * side;
        const b: Block = { x, y, z: 0, long, deep, tall, turn: h, tone: random() };
        if (!fits(b)) continue;
        b.z = land.at(x, y).height - 2;
        blocks.push(b);
      }
    }
  }
  return blocks;
}

function facade(): THREE.Texture {
  const [el, g] = canvas(512, 512);
  g.fillStyle = '#e9e4da';
  g.fillRect(0, 0, 512, 512);
  const random = randomFrom(5);
  for (let r = 0; r < 4; r++) {
    g.fillStyle = 'rgba(0,0,0,0.08)';
    g.fillRect(0, r * 128, 512, 6);
    for (let c = 0; c < 4; c++) {
      const v = 46 + random() * 60;
      g.fillStyle = `rgb(${v * 0.8},${v},${v * 1.18})`;
      g.fillRect(c * 128 + 28, r * 128 + 26, 72, 80);
      g.fillStyle = 'rgba(255,255,255,0.16)';
      g.beginPath(); g.moveTo(c * 128 + 28, r * 128 + 26); g.lineTo(c * 128 + 74, r * 128 + 26); g.lineTo(c * 128 + 28, r * 128 + 82); g.fill();
      g.fillStyle = '#f6f3ec';
      g.fillRect(c * 128 + 62, r * 128 + 26, 4, 80);
    }
  }
  return pictureOf(el, true);
}

/** One box shape for the whole town. Windows keep their size however big the building is. */
export function buildTown(blocks: Block[]): THREE.InstancedMesh {
  const material = new THREE.MeshLambertMaterial({ map: facade() });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
      vec3 size = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
      if (abs(normal.y) > 0.5) vMapUv = vec2(0.02);
      else vMapUv = vMapUv * vec2(abs(normal.x) > 0.5 ? size.z : size.x, size.y) / 12.8;`);
  };
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), material, blocks.length);
  const spot = new THREE.Matrix4();
  const turn = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const paints = [0xf0dcc0, 0xe8b99a, 0xd9d4c6, 0xc7d3d6, 0xe7cf8f, 0xd79a86, 0xb9c4b0, 0xf2ede2];
  blocks.forEach((b, k) => {
    spot.compose(new THREE.Vector3(b.x, b.z, -b.y), turn.setFromAxisAngle(up, b.turn), new THREE.Vector3(b.long, b.tall + 2, b.deep));
    mesh.setMatrixAt(k, spot);
    mesh.setColorAt(k, new THREE.Color(paints[Math.floor(b.tone * paints.length)]));
  });
  mesh.computeBoundingSphere();
  return mesh;
}

/** The sea beside the quay, with a few boats at anchor. */
export function buildSea(track: Track, edgeY: number): THREE.Group {
  const group = new THREE.Group();
  const water = new THREE.Mesh(new THREE.PlaneGeometry(6000, 3000).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x1f5a73, roughness: 0.18, metalness: 0.1, envMapIntensity: 0.9 }));
  water.position.set(100, -0.6, 1500 - edgeY);
  group.add(water);
  const random = randomFrom(track.seed + 3);
  const hull = new THREE.BoxGeometry(9, 1.5, 2.8);
  const cabin = new THREE.BoxGeometry(3.4, 1.4, 2);
  const mast = new THREE.CylinderGeometry(0.06, 0.08, 10, 5);
  const paints = [0xf4f2ea, 0x7d1026, 0x14409c, 0x0f7f8c].map((color) => new THREE.MeshLambertMaterial({ color }));
  for (let k = 0; k < 26; k++) {
    const boat = new THREE.Group();
    const body = new THREE.Mesh(hull, paints[k % paints.length]);
    const top = new THREE.Mesh(cabin, paints[0]);
    top.position.set(-1, 1.3, 0);
    boat.add(body, top);
    if (k % 3) { const m = new THREE.Mesh(mast, paints[0]); m.position.set(0.8, 5, 0); boat.add(m); }
    boat.position.set(-260 + k * 31 + random() * 12, 0, -edgeY + 16 + random() * 70);
    boat.rotation.y = random() * 6;
    group.add(boat);
  }
  return group;
}

function painted(g: THREE.BufferGeometry, color: number, top = color): THREE.BufferGeometry {
  const flat = g.index ? g.toNonIndexed() : g;
  flat.deleteAttribute('uv');
  flat.computeBoundingBox();
  const { min, max } = flat.boundingBox!;
  const p = flat.attributes.position;
  const c = new Float32Array(p.count * 3);
  const a = new THREE.Color(color);
  const b = new THREE.Color(top);
  for (let i = 0; i < p.count; i++) a.clone().lerp(b, (p.getY(i) - min.y) / Math.max(1e-6, max.y - min.y)).toArray(c, i * 3);
  flat.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return flat;
}

/** One unit tall, scaled per plant. */
export function cactus(): THREE.BufferGeometry {
  const arm = (side: number, y: number, tall: number) => [
    painted(new THREE.CylinderGeometry(0.045, 0.045, 0.2, 6).rotateZ(Math.PI / 2).translate(side * 0.12, y, 0), 0x4a6b3a),
    painted(new THREE.CapsuleGeometry(0.045, tall, 2, 6).translate(side * 0.22, y + tall / 2, 0), 0x47683a, 0x6a8a4c),
  ];
  return mergeGeometries([painted(new THREE.CapsuleGeometry(0.065, 0.86, 2, 7).translate(0, 0.48, 0), 0x41602f, 0x6f8f50), ...arm(1, 0.42, 0.26), ...arm(-1, 0.55, 0.2)]);
}

export function bush(): THREE.BufferGeometry {
  const ball = (x: number, z: number, r: number) => painted(new THREE.IcosahedronGeometry(r, 0).scale(1, 0.7, 1).translate(x, r * 0.5, z), 0x6b6a3a, 0x9a9558);
  return mergeGeometries([ball(0, 0, 0.5), ball(0.42, 0.1, 0.36), ball(-0.3, 0.3, 0.38)]);
}

export function rock(seed: number): THREE.BufferGeometry {
  const random = randomFrom(seed);
  const g = new THREE.IcosahedronGeometry(0.6, 1).toNonIndexed();
  const p = g.attributes.position;
  const moved = new Map<string, number>();
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    if (!moved.has(key)) moved.set(key, 0.75 + random() * 0.45);
    const k = moved.get(key)!;
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.75 + 0.22, p.getZ(i) * k);
  }
  g.computeVertexNormals();
  return painted(g, 0x8d4f36, 0xc98660);
}

/** Flat-topped mountains standing in the desert, well away from the road. */
export function buildMesas(track: Track, land: Land): THREE.Mesh[] {
  const random = randomFrom(track.seed + 11);
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const out: THREE.Mesh[] = [];
  const b = land.bounds;
  for (let tries = 0; tries < 400 && out.length < 9; tries++) {
    const r = 45 + random() * 60;
    const x = b.x0 + random() * (b.x1 - b.x0);
    const y = b.y0 + random() * (b.y1 - b.y0);
    if (land.at(x, y).clear < r * 1.35 + 25) continue;
    if (out.some((m) => Math.hypot(m.position.x - x, m.position.z + y) < 190)) continue;
    const tall = 45 + random() * 55;
    const sides = 22;
    // Steep cliffs over a sloping skirt, in bands of color.
    const profile = [[1.45, 0], [1.08, 0.3], [1, 0.34], [0.95, 0.62], [0.99, 0.66], [0.93, 0.97], [0.85, 1], [0, 1]];
    const bands = [0xc48660, 0xa9603f, 0x8f4a30, 0xb56b47, 0x97502f, 0xb9724d, 0xcf9a72, 0xcf9a72].map((c) => new THREE.Color(c));
    const wobble = Array.from({ length: sides }, () => 0.82 + random() * 0.36);
    const pos: number[] = [];
    const col: number[] = [];
    const point = (ring: number, k: number) => {
      const a = ((k % sides) / sides) * Math.PI * 2;
      const wide = profile[ring][0] * r * wobble[k % sides];
      return [Math.cos(a) * wide, profile[ring][1] * tall, Math.sin(a) * wide];
    };
    for (let ring = 0; ring < profile.length - 1; ring++) {
      for (let k = 0; k < sides; k++) {
        for (const [q, w] of [[ring, k], [ring + 1, k], [ring, k + 1], [ring, k + 1], [ring + 1, k], [ring + 1, k + 1]]) {
          pos.push(...point(q, w));
          col.push(...bands[ring].toArray());
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, material);
    mesh.position.set(x, land.at(x, y).height - 6, -y);
    out.push(mesh);
  }
  return out;
}

/** Concrete blocks with a painted edge, for street circuits. */
export function barrierTexture(): THREE.Texture {
  const [el, g] = canvas(512, 128);
  g.fillStyle = '#bdbab2';
  g.fillRect(0, 0, 512, 128);
  for (let k = 0; k < 900; k++) {
    g.fillStyle = `rgba(${Math.random() < 0.5 ? 0 : 255},${Math.random() < 0.5 ? 0 : 255},120,0.04)`;
    g.fillRect(Math.random() * 512, Math.random() * 128, 6, 3);
  }
  for (let k = 0; k < 8; k++) { g.fillStyle = k % 2 ? '#f1eee6' : '#1d8fb8'; g.fillRect(k * 64, 0, 64, 22); }
  g.fillStyle = 'rgba(0,0,0,0.35)';
  g.fillRect(0, 0, 3, 128); g.fillRect(256, 0, 3, 128);
  return pictureOf(el, true);
}

export function meshTexture(): THREE.Texture {
  const [el, g] = canvas(256, 256);
  g.clearRect(0, 0, 256, 256);
  g.strokeStyle = '#5d6268';
  g.lineWidth = 3;
  for (let k = -8; k < 16; k++) {
    g.beginPath(); g.moveTo(k * 32, 0); g.lineTo(k * 32 + 256, 256); g.stroke();
    g.beginPath(); g.moveTo(k * 32 + 256, 0); g.lineTo(k * 32, 256); g.stroke();
  }
  g.fillStyle = '#4c4f52';
  g.fillRect(0, 0, 9, 256);
  g.fillRect(0, 0, 256, 8);
  return pictureOf(el, true);
}
