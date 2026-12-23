/** A track in 3D: road, curbs, run-off, walls, land, trees and trackside things, all from the track data. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CURB_WIDTH, type Track } from '../track/build';
import { Land, landGrid, plantTrees, randomFrom, type Tree } from '../track/forest';
import { tiltReach } from '../track/ground';
import { tarmacTexture } from './pad';
import { World, canvas, pictureOf } from './world';

/** The grandstand: samples past the line, length, depth, and distance behind the wall. */
const STAND = { at: -32, long: 54, deep: 11, behind: 5 };
const CHUNK = 220; // samples per piece, so parts behind the camera are skipped

/** Where tree shadows fall, drawn once as a picture seen from above. */
class ShadeMap {
  readonly texture: THREE.Texture;
  private readonly data: Uint8ClampedArray;
  private readonly w: number;
  private readonly h: number;
  readonly box: THREE.Vector4;

  constructor(private readonly land: Land, trees: Tree[], sun: THREE.Vector3) {
    const b = land.bounds;
    const wide = b.x1 - b.x0;
    const tall = b.y1 - b.y0;
    const scale = Math.min(2.6, 4096 / Math.max(wide, tall));
    this.w = Math.floor(wide * scale);
    this.h = Math.floor(tall * scale);
    const el = document.createElement('canvas');
    el.width = this.w;
    el.height = this.h;
    const g = el.getContext('2d', { willReadFrequently: true })!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, this.w, this.h);
    g.fillStyle = 'rgba(0,0,0,0.62)';
    // Shadows point away from the sun. Scene z is south, and so is down in the picture.
    const reach = Math.hypot(sun.x, sun.z) / sun.y;
    const dx = -sun.x / Math.hypot(sun.x, sun.z);
    const dy = -sun.z / Math.hypot(sun.x, sun.z);
    for (const t of trees) {
      const px = (t.x - b.x0) * scale;
      const py = (b.y1 - t.y) * scale;
      const len = t.height * reach * scale;
      const half = t.height * 0.17 * scale;
      // Three stacked wedges, like the tree itself.
      for (const [from, to, wide2] of [[0.1, 0.55, 1], [0.35, 0.8, 0.75], [0.6, 1, 0.5]]) {
        g.beginPath();
        g.moveTo(px + dx * len * from - dy * half * wide2, py + dy * len * from + dx * half * wide2);
        g.lineTo(px + dx * len * from + dy * half * wide2, py + dy * len * from - dx * half * wide2);
        g.lineTo(px + dx * len * to, py + dy * len * to);
        g.fill();
      }
    }
    this.data = new Uint8ClampedArray(this.w * this.h);
    const rgba = g.getImageData(0, 0, this.w, this.h).data;
    for (let i = 0; i < this.data.length; i++) this.data[i] = rgba[i * 4];
    const texture = new THREE.DataTexture(new Uint8Array(this.data.buffer), this.w, this.h, THREE.RedFormat);
    texture.unpackAlignment = 1;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = 8;
    texture.needsUpdate = true;
    this.texture = texture;
    this.box = new THREE.Vector4(b.x0, -b.y1, wide, tall);
  }

  at(x: number, y: number): number {
    const b = this.land.bounds;
    const px = Math.floor(((x - b.x0) / (b.x1 - b.x0)) * this.w);
    const py = Math.floor(((b.y1 - y) / (b.y1 - b.y0)) * this.h);
    if (px < 0 || py < 0 || px >= this.w || py >= this.h) return 1;
    return this.data[py * this.w + px] / 255;
  }
}

/** Adds tree shadows, and soft large patches, to a ground material. */
function shaded<M extends THREE.Material>(material: M, shade: ShadeMap, patchy = 0): M {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.shadeMap = { value: shade.texture };
    shader.uniforms.shadeBox = { value: shade.box };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vGround;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = (modelMatrix * vec4(position, 1.0)).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vGround; uniform sampler2D shadeMap; uniform vec4 shadeBox;
        float gHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
        float gNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(gHash(i), gHash(i + vec2(1, 0)), f.x), mix(gHash(i + vec2(0, 1)), gHash(i + vec2(1, 1)), f.x), f.y);
        }`)
      .replace('#include <opaque_fragment>', `
        float sunlit = texture2D(shadeMap, (vGround - shadeBox.xy) / shadeBox.zw).r;
        outgoingLight *= mix(vec3(0.34, 0.40, 0.50), vec3(1.0), sunlit);
        ${patchy > 0 ? `outgoingLight *= 1.0 + ${patchy.toFixed(2)} * (gNoise(vGround / 23.0) + 0.6 * gNoise(vGround / 5.0) - 0.8);` : ''}
        #include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => `shaded-${patchy}`;
  return material;
}

interface Row { side: number; lift: number }

/** Lay strips along the road. `rows` gives the points across it at each sample. Works from left to right. */
function strip(
  track: Track,
  rows: (i: number) => Row[] | null,
  options: { step?: number; color?: (i: number, column: number) => THREE.Color; uv?: (along: number, side: number) => [number, number]; flat?: boolean },
): THREE.BufferGeometry[] {
  const { step = 2, color, uv, flat = false } = options;
  const out: THREE.BufferGeometry[] = [];
  for (let start = 0; start < track.count; start += CHUNK) {
    const end = Math.min(track.count, start + CHUNK);
    const pos: number[] = [];
    const col: number[] = [];
    const uvs: number[] = [];
    const put = (i: number, row: Row, column: number, paintAt: number, along: number) => {
      const h = track.heading[i];
      pos.push(
        track.x[i] - Math.sin(h) * row.side,
        track.z[i] + track.tilt[i] * tiltReach(row.side, track.half[i]) + row.lift,
        -(track.y[i] + Math.cos(h) * row.side),
      );
      if (color) { const c = color(paintAt, column); col.push(c.r, c.g, c.b); }
      if (uv) uvs.push(...uv(along * track.gap, row.side));
    };
    for (let i = start; i < end; i += step) {
      const i2 = Math.min(i + step, track.count);
      const j = i2 % track.count;
      const a = rows(i);
      const b = rows(j);
      if (!a || !b) continue;
      for (let k = 0; k < a.length - 1; k++) {
        const paintB = flat ? i : j;
        const k2 = flat ? k : k + 1;
        put(i, a[k], k, i, i); put(i, a[k + 1], k2, i, i); put(j, b[k], k, paintB, i2);
        put(i, a[k + 1], k2, i, i); put(j, b[k + 1], k2, paintB, i2); put(j, b[k], k, paintB, i2);
      }
    }
    if (pos.length === 0) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    if (color) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.computeVertexNormals();
    out.push(g);
  }
  return out;
}

function grassTexture(base: [number, number, number], speck: number): THREE.Texture {
  const size = 512;
  const [el, g] = canvas(size, size);
  g.fillStyle = `rgb(${base.join(',')})`;
  g.fillRect(0, 0, size, size);
  for (let k = 0; k < 9000; k++) {
    const v = (Math.random() - 0.5) * speck;
    g.strokeStyle = `rgba(${base[0] + v},${base[1] + v * 1.1},${base[2] + v * 0.6},0.55)`;
    const x = Math.random() * size;
    const y = Math.random() * size;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + (Math.random() - 0.5) * 9, y - 3 - Math.random() * 9); g.stroke();
  }
  return pictureOf(el, true);
}

function gravelTexture(): THREE.Texture {
  const size = 512;
  const [el, g] = canvas(size, size);
  g.fillStyle = '#a89878';
  g.fillRect(0, 0, size, size);
  for (let k = 0; k < 12000; k++) {
    const v = 120 + Math.random() * 100;
    g.fillStyle = `rgba(${v},${v * 0.9},${v * 0.72},0.7)`;
    g.beginPath(); g.arc(Math.random() * size, Math.random() * size, 0.8 + Math.random() * 2.2, 0, 7); g.fill();
  }
  return pictureOf(el, true);
}

/** Steel guard rail, 4 m long: two ribbed bands on posts, with gaps you can see through. */
function railTexture(): THREE.Texture {
  const [el, g] = canvas(512, 128);
  g.clearRect(0, 0, 512, 128);
  g.fillStyle = '#4c4f52';
  for (const x of [30, 286]) g.fillRect(x, 10, 16, 118);
  for (const y of [12, 66]) {
    const shine = g.createLinearGradient(0, y, 0, y + 42);
    for (const [at, c] of [[0, '#8f9598'], [0.2, '#d5dadc'], [0.45, '#7a8084'], [0.55, '#73797d'], [0.75, '#d0d5d8'], [1, '#6d7377']] as const) shine.addColorStop(at, c);
    g.fillStyle = shine;
    g.fillRect(0, y, 512, 42);
  }
  return pictureOf(el, true);
}

/** Stacked tires behind a painted belt, 4 m long. */
function tireWallTexture(): THREE.Texture {
  const [el, g] = canvas(512, 128);
  g.fillStyle = '#121214';
  g.fillRect(0, 0, 512, 128);
  for (let c = 0; c < 8; c++) {
    for (let r = 0; r < 4; r++) {
      g.fillStyle = r === 1 ? (c % 2 ? '#e9e6dd' : '#7a3df0') : '#26272a';
      g.beginPath(); g.roundRect(c * 64 + 2, r * 32 + 2, 60, 28, 12); g.fill();
      g.fillStyle = 'rgba(0,0,0,0.25)';
      g.fillRect(c * 64 + 8, r * 32 + 15, 48, 3);
    }
  }
  return pictureOf(el, true);
}

function sign(text: string, back: string, ink: string, w = 1024, h = 128): THREE.Texture {
  const [el, g] = canvas(w, h);
  g.fillStyle = back;
  g.fillRect(0, 0, w, h);
  g.fillStyle = ink;
  g.font = `italic 800 ${h * 0.72}px "Avenir Next Condensed", "Arial Narrow", system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, w / 2, h * 0.54, w * 0.94);
  return pictureOf(el);
}

function treeGeometry(): THREE.BufferGeometry {
  const pieces: THREE.BufferGeometry[] = [];
  const colored = (g: THREE.BufferGeometry, low: number, high: number) => {
    const p = g.attributes.position;
    g.computeBoundingBox();
    const { min, max } = g.boundingBox!;
    const c = new Float32Array(p.count * 3);
    const a = new THREE.Color(low);
    const b = new THREE.Color(high);
    for (let i = 0; i < p.count; i++) a.clone().lerp(b, (p.getY(i) - min.y) / (max.y - min.y)).toArray(c, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    g.deleteAttribute('uv');
    pieces.push(g.index ? g.toNonIndexed() : g);
  };
  colored(new THREE.CylinderGeometry(0.012, 0.02, 0.2, 5, 1, true).translate(0, 0.1, 0), 0x3a2a1c, 0x4d3826);
  // Four skirts of branches with ragged edges. One unit tall, scaled per tree.
  for (const [y, tall, r] of [[0.13, 0.36, 0.19], [0.32, 0.32, 0.155], [0.51, 0.28, 0.115], [0.69, 0.31, 0.075]]) {
    const cone = new THREE.ConeGeometry(r, tall, 12, 1, true);
    const p = cone.attributes.position;
    for (let i = 0; i < p.count; i++) {
      if (p.getY(i) > 0) continue;
      const k = Math.round((Math.atan2(p.getX(i), p.getZ(i)) / (2 * Math.PI)) * 12);
      const out = k % 2 === 0 ? 1.12 : 0.74;
      p.setXYZ(i, p.getX(i) * out, p.getY(i) + (k % 2 === 0 ? -0.018 : 0.03), p.getZ(i) * out);
    }
    cone.computeVertexNormals();
    colored(cone.translate(0, y + tall / 2, 0), 0x18301c, 0x466b35);
  }
  return mergeGeometries(pieces);
}

/** Two cones and no trunk, for trees too far away to see the difference. */
function farTreeGeometry(): THREE.BufferGeometry {
  const cone = (y: number, tall: number, r: number, color: number) => {
    const g = new THREE.ConeGeometry(r, tall, 5, 1, true).translate(0, y + tall / 2, 0).toNonIndexed();
    g.deleteAttribute('uv');
    const c = new THREE.Color(color);
    g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: g.attributes.position.count }, () => [c.r, c.g, c.b]).flat(), 3));
    return g;
  };
  return mergeGeometries([cone(0.13, 0.55, 0.175, 0x26452a), cone(0.45, 0.55, 0.11, 0x305230)]);
}

/** Beyond this, trees are drawn simply, and small things on the ground are not drawn. */
const TREE_DETAIL = 190;
const GROUND_DETAIL = 750;
/** The haze hides everything past here. */
const SIGHT = 1500;

export class TrackWorld extends World {
  private readonly shade: ShadeMap;
  private readonly forest: { near: THREE.InstancedMesh; far: THREE.InstancedMesh; ball: THREE.Sphere }[] = [];
  private readonly pieces: { mesh: THREE.Mesh; ball: THREE.Sphere; reach: number }[] = [];

  constructor(renderer: THREE.WebGLRenderer, private readonly track: Track, brakingFor: number[]) {
    super(renderer, {
      sun: new THREE.Vector3(-0.66, 0.4, 0.5).normalize(),
      haze: 0xc6d0cc, hazeFrom: 160, hazeTo: 1500,
      hills: [
        { r: 3000, base: 160, tall: 330, color: 0xa2b3b8, seed: 5 },
        { r: 2700, base: 90, tall: 210, color: 0x7f9690, seed: 9 },
      ],
    });
    const land = new Land(track);
    const s = track.count + STAND.at;
    const cos = Math.cos(track.heading[s]);
    const sin = Math.sin(track.heading[s]);
    const trees = plantTrees(land, track.seed, (x, y) => {
      const along = (x - track.x[s]) * cos + (y - track.y[s]) * sin;
      const side = -(x - track.x[s]) * sin + (y - track.y[s]) * cos;
      return Math.abs(along) < STAND.long / 2 + 5 && side > 0 && side < track.wall[0][s] + STAND.behind + STAND.deep + 4;
    });
    this.shade = new ShadeMap(land, trees, this.look.sun);
    this.buildLand(land);
    this.buildRoad();
    this.buildWalls();
    this.buildTrees(trees);
    this.buildStartLine();
    this.buildBrakeBoards(brakingFor);
    this.buildSigns();
  }

  override sunAt(x: number, y: number): number {
    return this.shade.at(x, y);
  }

  override follow(position: THREE.Vector3, camera: THREE.Camera): void {
    super.follow(position, camera);
    this.setDetail(camera.position);
  }

  /** Draw only what can be made out from here. */
  setDetail(from: THREE.Vector3): void {
    for (const { near, far, ball } of this.forest) {
      const distance = ball.distanceToPoint(from);
      near.visible = distance < TREE_DETAIL;
      far.visible = !near.visible && distance < SIGHT;
    }
    for (const { mesh, ball, reach } of this.pieces) mesh.visible = ball.distanceToPoint(from) < reach;
  }

  private add(pieces: THREE.BufferGeometry[], material: THREE.Material, order = 0, reach = SIGHT): void {
    for (const g of pieces) {
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, material);
      this.pieces.push({ mesh, ball: g.boundingSphere!, reach });
      mesh.receiveShadow = true;
      mesh.renderOrder = order;
      this.scene.add(mesh);
    }
  }

  private buildLand(land: Land): void {
    const { x0, y0 } = land.bounds;
    const cell = 7;
    const { nx, ny, heights } = landGrid(land, cell);
    const material = shaded(new THREE.MeshLambertMaterial({ map: grassTexture([78, 92, 48], 46) }), this.shade, 0.5);
    const block = 24;
    const pieces: THREE.BufferGeometry[] = [];
    for (let bj = 0; bj < ny; bj += block) {
      for (let bi = 0; bi < nx; bi += block) {
        const w = Math.min(block, nx - bi);
        const h = Math.min(block, ny - bj);
        const pos: number[] = [];
        const nor: number[] = [];
        const uv: number[] = [];
        const idx: number[] = [];
        const at = (i: number, j: number) => heights[Math.min(ny, Math.max(0, j)) * (nx + 1) + Math.min(nx, Math.max(0, i))];
        for (let j = 0; j <= h; j++) {
          for (let i = 0; i <= w; i++) {
            const gi = bi + i;
            const gj = bj + j;
            const x = x0 + gi * cell;
            const y = y0 + gj * cell;
            pos.push(x, at(gi, gj), -y);
            const n = new THREE.Vector3(at(gi - 1, gj) - at(gi + 1, gj), 2 * cell, at(gi, gj + 1) - at(gi, gj - 1)).normalize();
            nor.push(n.x, n.y, n.z);
            uv.push(x / 7, y / 7);
            if (i < w && j < h) {
              const a = j * (w + 1) + i;
              idx.push(a, a + 1, a + w + 1, a + 1, a + w + 2, a + w + 1);
            }
          }
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        g.setIndex(idx);
        pieces.push(g);
      }
    }
    this.add(pieces, material);
  }

  private buildRoad(): void {
    const t = this.track;
    const { half, wall, curb } = t;

    // Mown grass from the road edge to just past the wall. Its outer edge dips under the land.
    const mown = shaded(new THREE.MeshLambertMaterial({ map: grassTexture([96, 122, 58], 40), vertexColors: true }), this.shade, 0.25);
    const light = new THREE.Color(1.06, 1.06, 1);
    const dark = new THREE.Color(0.9, 0.93, 0.9);
    for (const s of [0, 1] as const) {
      const sign2 = s === 0 ? 1 : -1;
      const across = (i: number): Row[] => {
        const list = [[half[i] - 0.1, -0.015], [half[i] + 2.2, 0], [half[i] + 5, 0], [wall[s][i], 0], [wall[s][i] + 3, -0.1], [wall[s][i] + 8, -1.3]]
          .map(([side, lift]) => ({ side: side * sign2, lift }));
        return s === 0 ? list.reverse() : list;
      };
      this.add(strip(t, across, { step: 3, uv: (a, side) => [a / 5, side / 5], color: (i) => (Math.floor(i / 18) % 2 ? light : dark) }), mown);
    }

    // Road. The middle is darker where cars have laid down rubber.
    const columns = 12;
    const asphalt = shaded(new THREE.MeshLambertMaterial({ map: tarmacTexture(false), vertexColors: true }), this.shade, 0.18);
    const shadeOf = Array.from({ length: columns + 1 }, (_, k) => {
      const f = Math.abs((k / columns) * 2 - 1);
      return new THREE.Color().setScalar(0.72 + 0.26 * Math.min(1, f * f * 1.6));
    });
    this.add(strip(t, (i) => Array.from({ length: columns + 1 }, (_, k) => ({ side: half[i] * (1 - (2 * k) / columns), lift: 0 })),
      { step: 2, uv: (a, side) => [a / 24, side / 24], color: (_, k) => shadeOf[k] }), asphalt);

    // Patches of newer, darker tarmac break up the surface and give a sense of speed.
    const random = randomFrom(t.seed + 7);
    const patches: (readonly [number, number] | null)[] = new Array(t.count).fill(null);
    for (let i = 20; i < t.count - 20; i += 14 + Math.floor(random() * 46)) {
      const from = -0.92 + random() * 1.3;
      const spanned = [from, Math.min(0.92, from + 0.25 + random() * 0.9)] as const;
      const long = random() < 0.6 ? 2 : 4 + Math.floor(random() * 16); // short ones are cable crossings
      for (let k = 0; k < long; k++) patches[i + k] = long === 2 ? [-0.98, 0.98] : spanned;
    }
    const patch = shaded(new THREE.MeshLambertMaterial({ map: tarmacTexture(false), color: 0xb9b9bf, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }), this.shade);
    this.add(strip(t, (i) => {
      const p = patches[i];
      return p && [{ side: p[1] * half[i], lift: 0.004 }, { side: p[0] * half[i], lift: 0.004 }];
    }, { step: 1, uv: (a, side) => [a / 24, side / 24] }), patch, 1, GROUND_DETAIL);

    // White edge lines.
    const line = shaded(new THREE.MeshLambertMaterial({ color: 0xf0efe9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }), this.shade);
    for (const sign2 of [1, -1]) {
      this.add(strip(t, (i) => {
        const a = { side: sign2 * (half[i] - 0.02), lift: 0.008 };
        const b = { side: sign2 * (half[i] - 0.2), lift: 0.008 };
        return sign2 > 0 ? [a, b] : [b, a];
      }, { step: 2 }), line, 1, GROUND_DETAIL);
    }

    // Curbs, two meters of each color.
    const curbs = shaded(new THREE.MeshLambertMaterial({ vertexColors: true }), this.shade);
    const red = new THREE.Color(0xc8261f);
    const white = new THREE.Color(0xf1eee6);
    for (const s of [0, 1] as const) {
      const sign2 = s === 0 ? 1 : -1;
      this.add(strip(t, (i) => {
        const w = curb[s][i];
        if (w === 0) return null;
        const rise = 0.065 * Math.min(1, w / CURB_WIDTH);
        const list = [[half[i] - 0.03, 0.004], [half[i] + w * 0.3, rise * 0.8], [half[i] + w * 0.85, rise], [half[i] + w, -0.03]]
          .map(([side, lift]) => ({ side: side * sign2, lift }));
        return s === 0 ? list.reverse() : list;
      }, { step: 1, flat: true, color: (i) => (Math.floor(i / 2) % 2 ? red : white) }), curbs);
    }

    // Gravel traps.
    const gravel = shaded(new THREE.MeshLambertMaterial({ map: gravelTexture(), polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }), this.shade, 0.3);
    for (const s of [0, 1] as const) {
      const sign2 = s === 0 ? 1 : -1;
      this.add(strip(t, (i) => {
        const from = t.gravelFrom[s][i];
        if (from === Infinity) return null;
        const wobble = 0.35 * Math.sin(i * 0.37) + 0.2 * Math.sin(i * 0.91);
        const list = [from + wobble, (from + t.gravelTo[s][i]) / 2, t.gravelTo[s][i]].map((side) => ({ side: side * sign2, lift: 0.03 }));
        return s === 0 ? list.reverse() : list;
      }, { step: 1, uv: (a, side) => [a / 4, side / 4] }), gravel);
    }
  }

  /** A fence along the wall line. Tires where there is gravel in front, steel rail everywhere else. */
  private buildWalls(): void {
    const t = this.track;
    const fence = (tires: boolean, tall: number, material: THREE.Material) => {
      for (const s of [0, 1] as const) {
        const sign2 = s === 0 ? 1 : -1;
        const has = (i: number) => (t.gravelFrom[s][i] !== Infinity) === tires;
        for (let start = 0; start < t.count; start += CHUNK) {
          const pos: number[] = [];
          const nor: number[] = [];
          const uv: number[] = [];
          for (let i = start; i < Math.min(t.count, start + CHUNK); i += 2) {
            const j = Math.min(i + 2, t.count) % t.count;
            if (!has(i) && !has(j)) continue;
            const point = (k: number, up: number) => {
              const side = sign2 * (t.wall[s][k] + 0.05);
              const h = t.heading[k];
              return [t.x[k] - Math.sin(h) * side, t.z[k] + t.tilt[k] * tiltReach(side, t.half[k]) + up, -(t.y[k] + Math.cos(h) * side)];
            };
            const u0 = i / 4;
            const u1 = (i + 2) / 4;
            pos.push(...point(i, 0), ...point(j, 0), ...point(j, tall), ...point(i, 0), ...point(j, tall), ...point(i, tall));
            uv.push(u0, 0, u1, 0, u1, 1, u0, 0, u1, 1, u0, 1);
            const h = t.heading[i];
            for (let k = 0; k < 6; k++) nor.push(Math.sin(h) * sign2, 0.4, Math.cos(h) * sign2);
          }
          if (pos.length === 0) continue;
          const g = new THREE.BufferGeometry();
          g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
          g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
          g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
          this.add([g], material);
        }
      }
    };
    fence(false, 0.95, shaded(new THREE.MeshLambertMaterial({ map: railTexture(), alphaTest: 0.5, side: THREE.DoubleSide }), this.shade));
    fence(true, 1.15, shaded(new THREE.MeshLambertMaterial({ map: tireWallTexture(), side: THREE.DoubleSide }), this.shade));
  }

  private buildTrees(trees: Tree[]): void {
    const geometry = treeGeometry();
    const simple = farTreeGeometry();
    const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    const cells = new Map<string, Tree[]>();
    for (const t of trees) {
      const key = `${Math.floor(t.x / 130)},${Math.floor(t.y / 130)}`;
      cells.set(key, [...(cells.get(key) ?? []), t]);
    }
    const matrix = new THREE.Matrix4();
    const turn = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    for (const list of cells.values()) {
      const mesh = new THREE.InstancedMesh(geometry, material, list.length);
      list.forEach((t, i) => {
        const wide = t.height * (0.9 + 0.25 * t.tone);
        matrix.compose(new THREE.Vector3(t.x, t.z, -t.y), turn.setFromAxisAngle(up, t.tone * 40), new THREE.Vector3(wide, t.height, wide));
        mesh.setMatrixAt(i, matrix);
        mesh.setColorAt(i, new THREE.Color().setHSL(0.27 + 0.06 * t.tone, 0.1, 0.72 + 0.3 * ((t.tone * 7) % 1)));
      });
      mesh.computeBoundingSphere();
      const far = new THREE.InstancedMesh(simple, material, list.length);
      far.instanceMatrix = mesh.instanceMatrix;
      far.instanceColor = mesh.instanceColor;
      far.boundingSphere = mesh.boundingSphere!.clone();
      this.forest.push({ near: mesh, far, ball: mesh.boundingSphere! });
      this.scene.add(mesh, far);
    }
  }

  /** A group standing on the road at a sample, facing along it. Inside, +x is forward and +z is right. */
  private spot(i: number, side = 0): THREE.Group {
    const t = this.track;
    const k = ((i % t.count) + t.count) % t.count;
    const h = t.heading[k];
    const g = new THREE.Group();
    g.position.set(t.x[k] - Math.sin(h) * side, t.z[k] + t.tilt[k] * tiltReach(side, t.half[k]), -(t.y[k] + Math.cos(h) * side));
    g.rotation.y = h;
    this.scene.add(g);
    return g;
  }

  private buildStartLine(): void {
    const t = this.track;
    const half = t.half[0];
    const [el, g] = canvas(1024, 64);
    for (let x = 0; x < 32; x++) for (let y = 0; y < 2; y++) { g.fillStyle = (x + y) % 2 ? '#15151a' : '#f4f4f0'; g.fillRect(x * 32, y * 32, 32, 32); }
    const paint = { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 };
    const line = new THREE.Mesh(new THREE.PlaneGeometry(1.4, half * 2).rotateX(-Math.PI / 2), shaded(new THREE.MeshLambertMaterial({ map: pictureOf(el), ...paint }), this.shade));
    (line.geometry.attributes.uv.array as Float32Array).set([0, 1, 0, 0, 1, 1, 1, 0].map((_, k, a) => (k % 2 === 0 ? a[k + 1] : a[k - 1])));
    line.position.y = 0.02;
    line.renderOrder = 2;
    line.receiveShadow = true;
    this.spot(0).add(line);

    // Gantry over the line.
    const steel = new THREE.MeshLambertMaterial({ color: 0x24252b });
    const gantry = this.spot(3);
    const wide = half + t.wall[1][0] - 6;
    for (const s of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.5, 6.4, 0.5), steel);
      post.position.set(0, 3.2, s * wide);
      gantry.add(post);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.7, 2.3, wide * 2 + 0.5), steel);
    beam.position.y = 6;
    gantry.add(beam);
    for (const face of [-1, 1]) {
      const board = new THREE.Mesh(new THREE.PlaneGeometry(wide * 1.9, 2.1), new THREE.MeshBasicMaterial({ map: sign(t.name.toUpperCase(), '#2b1466', '#d4ff3a', 2048, 180) }));
      board.position.set(face * 0.37, 6, 0);
      board.rotation.y = (face * Math.PI) / 2;
      gantry.add(board);
    }

    // Grandstand on the left, just before the line.
    const random = randomFrom(3);
    const people = new THREE.InstancedMesh(new THREE.BoxGeometry(0.4, 0.75, 0.42), new THREE.MeshLambertMaterial(), 9 * 90);
    const stand = this.spot(STAND.at, t.wall[0][t.count + STAND.at] + STAND.behind);
    const concrete = new THREE.MeshLambertMaterial({ color: 0x9a9a94 });
    const colors = [0xd4ff3a, 0x7a3df0, 0xf1eee6, 0xc8261f, 0x2f6fd0, 0x2a2b30, 0xe8a13a];
    let n = 0;
    for (let row = 0; row < 9; row++) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(52, 1.2 + row * 0.6, 0.95), concrete);
      step.position.set(0, (1.2 + row * 0.6) / 2, -row * 0.95);
      stand.add(step);
      for (let k = 0; k < 90; k++) {
        if (random() < 0.22) continue;
        people.setMatrixAt(n, new THREE.Matrix4().makeTranslation(-25.5 + k * 0.573, 1.55 + row * 0.6 + random() * 0.12, -row * 0.95));
        people.setColorAt(n++, new THREE.Color(colors[Math.floor(random() * colors.length)]));
      }
    }
    people.count = n;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(54, 0.25, 11), steel);
    roof.position.set(0, 10.4, -4);
    roof.rotation.x = 0.08;
    stand.add(people, roof);
    for (const x of [-25, 0, 25]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.35, 10.4, 0.35), steel);
      post.position.set(x, 5.2, -8.6);
      stand.add(post);
    }
  }

  /** 150, 100 and 50 m boards before the big stops. */
  private buildBrakeBoards(corners: number[]): void {
    const t = this.track;
    const post = new THREE.MeshLambertMaterial({ color: 0x2a2b30 });
    for (const [distance, bars] of [[150, 3], [100, 2], [50, 1]]) {
      const [el, g] = canvas(256, 256);
      g.fillStyle = '#f4f2ea';
      g.fillRect(0, 0, 256, 256);
      g.fillStyle = '#17181a';
      g.font = '800 118px "Avenir Next Condensed", "Arial Narrow", system-ui, sans-serif';
      g.textAlign = 'center';
      g.fillText(String(distance), 128, 118);
      g.fillStyle = '#c8261f';
      for (let k = 0; k < bars; k++) g.fillRect(34 + k * 66, 156, 48, 74);
      const face = new THREE.MeshBasicMaterial({ map: pictureOf(el) });
      for (const c of corners) {
        const info = t.corners[c];
        const i = info.from - Math.round(distance / t.gap);
        const k = ((i % t.count) + t.count) % t.count;
        const outside = info.turn > 0 ? -1 : 1;
        const at = this.spot(i, outside * (t.half[k] + 4));
        const board = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5).rotateY(-Math.PI / 2), face);
        board.position.y = 1.75;
        const back = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.9, 0.12), post);
        back.position.set(0.05, 0.95, 0);
        at.add(board, back);
      }
    }
  }

  /** Made-up sponsors on the rails. */
  private buildSigns(): void {
    const t = this.track;
    const brands: [string, string, string][] = [
      ['NORTHWIND AIR', '#0d3b66', '#f4f2ea'], ['KESTREL TOOLS', '#d4ff3a', '#1b1140'], ['Moss & Finch', '#f1eee6', '#2c5b34'],
      ['HALO WATER', '#1d8fb8', '#ffffff'], ['TALLOW COFFEE', '#4a2516', '#f3d9a4'],
    ];
    const materials = brands.map(([a, b, c]) => new THREE.MeshLambertMaterial({ map: sign(a, b, c), side: THREE.DoubleSide }));
    const places = [60, 85, 110, 200, 225, ...t.corners.flatMap((c) => [c.to + 45, c.to + 70])];
    places.forEach((i, n) => {
      const k = i % t.count;
      const s = (n % 4 < 2 ? 0 : 1) as 0 | 1;
      if (t.gravelFrom[s][k] !== Infinity || Math.abs(t.curve[k]) > 0.002 || Math.abs(t.wall[s][(k + 6) % t.count] - t.wall[s][(k - 6 + t.count) % t.count]) > 0.05) return;
      const at = this.spot(k, (s === 0 ? 1 : -1) * (t.wall[s][k] - 0.12));
      const board = new THREE.Mesh(new THREE.PlaneGeometry(9, 1.05), materials[n % materials.length]);
      board.position.y = 0.55;
      if (s === 1) board.rotation.y = Math.PI;
      at.add(board);
    });
  }
}

