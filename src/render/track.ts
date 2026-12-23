/** A track in 3D: road, curbs, run-off, walls, land, trees and trackside things, all from the track data. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CURB_WIDTH, type Track } from '../track/build';
import { Land, landGrid, plantTrees, randomFrom, type Tree } from '../track/forest';
import { tiltReach } from '../track/ground';
import { tarmacTexture } from './pad';
import { PitBuildings } from './pits';
import { GROUNDS, LOOKS, barrierTexture, buildMesas, buildSea, buildTown, bush, cactus, meshTexture, placeBuildings, rock, type Block } from './scenery';
import { WaterMap } from './weather';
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

  constructor(private readonly land: Land, trees: Tree[], blocks: Block[], sun: THREE.Vector3) {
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
    // Buildings: the footprint, dragged away from the sun as far as its roof throws it.
    for (const b2 of blocks) {
      const px = (b2.x - b.x0) * scale;
      const py = (b.y1 - b2.y) * scale;
      const cos = Math.cos(b2.turn);
      const sin = Math.sin(b2.turn);
      const feet = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => {
        const a = (u * b2.long * scale) / 2;
        const d = (v * b2.deep * scale) / 2;
        return [px + cos * a - sin * d, py - (sin * a + cos * d)];
      });
      const far = b2.tall * reach * scale;
      g.beginPath();
      for (let k = 0; k < 4; k++) {
        const [ax, ay] = feet[k];
        const [cx, cy] = feet[(k + 1) % 4];
        // Every side of the shadow is drawn the same way round, so overlaps do not cancel out.
        const quad = [[ax, ay], [cx, cy], [cx + dx * far, cy + dy * far], [ax + dx * far, ay + dy * far]];
        const area = quad.reduce((sum, [x, y], j) => sum + x * quad[(j + 1) % 4][1] - quad[(j + 1) % 4][0] * y, 0);
        if (area < 0) quad.reverse();
        quad.forEach(([x, y], j) => (j ? g.lineTo(x, y) : g.moveTo(x, y)));
        g.closePath();
      }
      g.fill('nonzero');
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
function shaded<M extends THREE.Material>(material: M, shade: ShadeMap, patchy = 0, water: WaterMap | null = null): M {
  material.onBeforeCompile = (shader) => {
    const finish = () => water?.apply(shader);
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
    finish();
  };
  material.customProgramCacheKey = () => `shaded-${patchy}-${water ? 'wet' : ''}`;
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

  readonly water = new WaterMap();
  readonly pits: PitBuildings;
  /** The grandstand goes opposite the pits. */
  private readonly standSide: 0 | 1;

  constructor(renderer: THREE.WebGLRenderer, private readonly track: Track, brakingFor: number[]) {
    const look = LOOKS[track.theme];
    super(renderer, { ...look, sun: new THREE.Vector3(...look.sun).normalize() });
    const land = new Land(track);
    const { pit } = track;
    this.standSide = pit.side === 0 ? 1 : 0;
    const out = this.standSide === 0 ? 1 : -1;
    const s = track.count + STAND.at;
    const cos = Math.cos(track.heading[s]);
    const sin = Math.sin(track.heading[s]);
    const boxes = pit.boxes;
    const middle = boxes[Math.floor(boxes.length / 2)];
    const long = ((boxes[boxes.length - 1] - boxes[0] + track.count) % track.count) * track.gap;
    const taken = (x: number, y: number) => {
      const along = (x - track.x[s]) * cos + (y - track.y[s]) * sin;
      const side = (-(x - track.x[s]) * sin + (y - track.y[s]) * cos) * out;
      if (Math.abs(along) < STAND.long / 2 + 5 && side > 0 && side < track.wall[this.standSide][s] + STAND.behind + STAND.deep + 4) return true;
      // The garages.
      const h = track.heading[middle];
      const u = (x - track.x[middle]) * Math.cos(h) + (y - track.y[middle]) * Math.sin(h);
      const v = (-(x - track.x[middle]) * Math.sin(h) + (y - track.y[middle]) * Math.cos(h)) * pit.sign;
      return Math.abs(u) < long / 2 + 14 && v > 0 && v < pit.outer + 14;
    };
    const trees = track.theme === 'forest' ? plantTrees(land, track.seed, taken) : track.theme === 'desert' ? plantTrees(land, track.seed, taken, 0.085) : [];
    // Street tracks have the sea on the low side of the start straight.
    const sea = track.theme === 'city' ? Math.min(...track.y) - 42 : null;
    const blocks = track.theme === 'city' ? placeBuildings(track, land, (x, y) => taken(x, y) || y < sea! + 10) : [];
    this.shade = new ShadeMap(land, track.theme === 'forest' ? trees : [], blocks, this.look.sun);
    this.buildLand(land, sea);
    this.buildRoad();
    this.buildPitLane();
    this.buildWalls();
    if (track.theme === 'forest') {
      const tint = (t: Tree) => new THREE.Color().setHSL(0.27 + 0.06 * t.tone, 0.1, 0.72 + 0.3 * ((t.tone * 7) % 1));
      this.scatter(trees, treeGeometry(), farTreeGeometry(), (t) => [t.height * (0.9 + 0.25 * t.tone), t.height], tint);
    } else if (track.theme === 'desert') {
      const kinds: [number, number, THREE.BufferGeometry, (t: Tree) => [number, number]][] = [
        [0, 0.4, rock(1), (t) => [1 + t.height * 0.22, 0.8 + t.height * 0.16]], [0.4, 0.75, bush(), (t) => [0.7 + t.height * 0.08, 0.6 + t.height * 0.07]],
        [0.75, 1, cactus(), (t) => [t.height * 0.34, t.height * 0.34]],
      ];
      for (const [from, to, shape, size] of kinds) this.scatter(trees.filter((t) => t.tone >= from && t.tone < to), shape, shape, size, (t) => new THREE.Color().setScalar(0.85 + 0.3 * ((t.tone * 13) % 1)));
      this.scene.add(...buildMesas(track, land));
    } else {
      this.scene.add(buildTown(blocks), buildSea(track, sea!));
    }
    this.buildStartLine();
    this.buildBrakeBoards(brakingFor);
    this.buildSigns();
    this.pits = new PitBuildings(track, (i, side, lift = 0) => {
      const h = track.heading[i];
      return new THREE.Vector3(track.x[i] - Math.sin(h) * side, track.z[i] + track.tilt[i] * tiltReach(side, track.half[i]) + lift, -(track.y[i] + Math.cos(h) * side));
    });
    this.scene.add(this.pits.root);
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

  private buildLand(land: Land, sea: number | null): void {
    const { x0, y0 } = land.bounds;
    const cell = 7;
    const { nx, ny, heights } = landGrid(land, cell);
    if (sea !== null) {
      // The quay drops into the water.
      for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) if (y0 + j * cell < sea) heights[j * (nx + 1) + i] = -9;
    }
    const { land: tone, grain } = GROUNDS[this.track.theme];
    const material = shaded(new THREE.MeshLambertMaterial({ map: grassTexture(tone, grain) }), this.shade, this.track.theme === 'city' ? 0.2 : 0.5);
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
    const mown = shaded(new THREE.MeshLambertMaterial({ map: grassTexture(GROUNDS[t.theme].edge, GROUNDS[t.theme].grain), vertexColors: true }), this.shade, 0.25);
    const { stripes } = GROUNDS[t.theme];
    const light = stripes ? new THREE.Color(1.06, 1.06, 1) : new THREE.Color(1, 1, 1);
    const dark = stripes ? new THREE.Color(0.9, 0.93, 0.9) : new THREE.Color(0.98, 0.98, 0.98);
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
    const asphalt = shaded(new THREE.MeshLambertMaterial({ map: tarmacTexture(false), vertexColors: true }), this.shade, 0.18, this.water);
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
    const patch = shaded(new THREE.MeshLambertMaterial({ map: tarmacTexture(false), color: 0xb9b9bf, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }), this.shade, 0, this.water);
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

  /** The paved lane beside the straight, its lines, and the wall that keeps it apart from the road. */
  private buildPitLane(): void {
    const t = this.track;
    const { pit, half, wall } = t;
    const past = (i: number) => { const p = (i - pit.from + t.count) % t.count; return p <= pit.span ? p : -1; };
    const order = (rows: Row[]) => (pit.sign > 0 ? rows.reverse() : rows);
    const across = (from: (i: number) => number, to: (i: number) => number, lift: number, only: (p: number) => boolean) => (i: number) => {
      const p = past(i);
      const [a, b] = [from(i), to(i)];
      return p < 0 || !only(p) || b - a < 0.1 ? null : order([{ side: pit.sign * a, lift }, { side: pit.sign * b, lift }]);
    };
    const paving = shaded(new THREE.MeshLambertMaterial({ map: tarmacTexture(false), color: 0xc9c9cc, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }), this.shade, 0.1, this.water);
    this.add(strip(t, across((i) => half[i] - 0.05, (i) => wall[pit.side][i], 0.012, () => true), { step: 1, uv: (a, side) => [a / 24, side / 24] }), paving);
    const white = new THREE.MeshLambertMaterial({ color: 0xf0efe9, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 });
    const line = (side: number, wide: number, only: (p: number) => boolean) => this.add(strip(t, across(() => side, () => side + wide, 0.016, only), { step: 1 }), white, 1, GROUND_DETAIL);
    line(pit.lane + 2.05, 0.14, (p) => p > pit.limitFrom && p < pit.limitTo);
    line(pit.lane + 2.05, 0.14, (p) => (p <= pit.limitFrom || p >= pit.limitTo) && p > 40 && p < pit.span - 40 && p % 6 < 3);

    const barrier = shaded(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), this.shade);
    const [pale, bright] = [new THREE.Color(0xd8d6ce), new THREE.Color(0xc8261f)];
    this.add(strip(t, (i) => {
      const p = past(i);
      if (p < pit.wallFrom || p > pit.wallTo) return null;
      return order([[pit.wallNear, 0], [pit.wallNear + 0.12, 1.05], [pit.wallFar - 0.12, 1.05], [pit.wallFar, 0]].map(([side, lift]) => ({ side: pit.sign * side, lift })));
    }, { step: 1, flat: true, color: (i, column) => (column === 1 && Math.floor(i / 3) % 2 ? bright : pale) }), barrier);
    // Tires on both ends of the wall.
    const cap = new THREE.MeshLambertMaterial({ map: tireWallTexture() });
    for (const p of [pit.wallFrom, pit.wallTo]) {
      const end = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 1.1, 14), cap);
      end.position.y = 0.55;
      this.spot(pit.from + p, pit.sign * (pit.wallNear + 0.4)).add(end);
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
    if (t.theme === 'city') {
      fence(false, 1.05, shaded(new THREE.MeshLambertMaterial({ map: barrierTexture(), side: THREE.DoubleSide }), this.shade));
      fence(false, 3.4, new THREE.MeshLambertMaterial({ map: meshTexture(), alphaTest: 0.35, transparent: true, side: THREE.DoubleSide }));
    } else fence(false, 0.95, shaded(new THREE.MeshLambertMaterial({ map: railTexture(), alphaTest: 0.5, side: THREE.DoubleSide }), this.shade));
    fence(true, 1.15, shaded(new THREE.MeshLambertMaterial({ map: tireWallTexture(), side: THREE.DoubleSide }), this.shade));
  }

  /** Plants or rocks, in groups that are drawn simply when far away. */
  private scatter(trees: Tree[], geometry: THREE.BufferGeometry, simple: THREE.BufferGeometry, size: (t: Tree) => [number, number], tint: (t: Tree) => THREE.Color): void {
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
        const [wide, tall] = size(t);
        matrix.compose(new THREE.Vector3(t.x, t.z, -t.y), turn.setFromAxisAngle(up, t.tone * 40), new THREE.Vector3(wide, tall, wide));
        mesh.setMatrixAt(i, matrix);
        mesh.setColorAt(i, tint(t));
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
    const [leftPost, rightPost] = [t.wall[0][3] + 0.7, t.wall[1][3] + 0.7];
    for (const z of [-leftPost, rightPost]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.5, 6.4, 0.5), steel);
      post.position.set(0, 3.2, z);
      gantry.add(post);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.7, 2.3, leftPost + rightPost + 0.5), steel);
    beam.position.set(0, 6, (rightPost - leftPost) / 2);
    const wide = half + 4;
    gantry.add(beam);
    for (const face of [-1, 1]) {
      const board = new THREE.Mesh(new THREE.PlaneGeometry(wide * 1.9, 2.1), new THREE.MeshBasicMaterial({ map: sign(t.name.toUpperCase(), '#2b1466', '#d4ff3a', 2048, 180) }));
      board.position.set(face * 0.37, 6, 0);
      board.rotation.y = (face * Math.PI) / 2;
      gantry.add(board);
    }

    // Grandstand opposite the pits, just before the line.
    const random = randomFrom(3);
    const people = new THREE.InstancedMesh(new THREE.BoxGeometry(0.4, 0.75, 0.42), new THREE.MeshLambertMaterial(), 9 * 90);
    const out = this.standSide === 0 ? 1 : -1;
    const stand = this.spot(STAND.at, out * (t.wall[this.standSide][t.count + STAND.at] + STAND.behind));
    if (out < 0) stand.rotation.y += Math.PI;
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
        const at = this.spot(i, outside * Math.min(t.half[k] + 4, t.wall[outside > 0 ? 0 : 1][k] - 0.9));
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
      const p = (k - t.pit.from + t.count) % t.count;
      if ((s === t.pit.side && p < t.pit.span) || t.gravelFrom[s][k] !== Infinity || Math.abs(t.curve[k]) > 0.002 || Math.abs(t.wall[s][(k + 6) % t.count] - t.wall[s][(k - 6 + t.count) % t.count]) > 0.05) return;
      const at = this.spot(k, (s === 0 ? 1 : -1) * (t.wall[s][k] - 0.12));
      const board = new THREE.Mesh(new THREE.PlaneGeometry(9, 1.05), materials[n % materials.length]);
      board.position.y = 0.55;
      if (s === 1) board.rotation.y = Math.PI;
      at.add(board);
    });
  }
}

