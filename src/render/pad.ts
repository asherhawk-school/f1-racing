/** The test pad: endless tarmac and paint. */
import * as THREE from 'three';
import { CIRCLES, LOT, STRAIGHT } from '../pad';
import { World, canvas, pictureOf } from './world';

const TILE = 24; // meters covered by one copy of the tarmac picture


/** slabs: with the joints and cracks of a parking lot, or smooth like a race track. */
export function tarmacTexture(slabs = true): THREE.Texture {
  const size = 1024;
  const [el, g] = canvas(size, size);
  g.fillStyle = '#63656a';
  g.fillRect(0, 0, size, size);
  // Stones.
  const img = g.getImageData(0, 0, size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 34 + (Math.random() > 0.985 ? 34 : 0);
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  if (!slabs) return pictureOf(el, true);
  // Slab joints and tar repairs give the eye something to judge speed by.
  const m = size / TILE;
  g.strokeStyle = 'rgba(28,29,32,0.75)';
  g.lineWidth = 0.07 * m;
  for (let i = 0; i < 3; i++) {
    const p = (i * 8 + 4) * m;
    g.beginPath(); g.moveTo(p, 0); g.lineTo(p, size); g.stroke();
    g.beginPath(); g.moveTo(0, p); g.lineTo(size, p); g.stroke();
  }
  g.lineWidth = 0.1 * m;
  g.strokeStyle = 'rgba(30,31,34,0.5)';
  for (let k = 0; k < 5; k++) {
    let x = (0.1 + Math.random() * 0.8) * size;
    let y = (0.1 + Math.random() * 0.8) * size;
    g.beginPath(); g.moveTo(x, y);
    for (let j = 0; j < 9; j++) { x += (Math.random() - 0.5) * 70; y += (Math.random() - 0.3) * 40; g.lineTo(x, y); }
    g.stroke();
  }
  return pictureOf(el, true);
}

function makeGround(): THREE.Mesh {
  const size = TILE * 300;
  const map = tarmacTexture();
  map.repeat.set(size / TILE, size / TILE);
  // Lambert is the cheapest lit material, and the ground fills half the screen.
  const material = new THREE.MeshLambertMaterial({ map, color: 0xffffff });
  // Large soft patches hide the repeating picture.
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vGround;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = (modelMatrix * vec4(position, 1.0)).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vGround;
        float gHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
        float gNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(gHash(i), gHash(i + vec2(1, 0)), f.x), mix(gHash(i + vec2(0, 1)), gHash(i + vec2(1, 1)), f.x), f.y);
        }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        float patches = gNoise(vGround / 37.0) * 0.6 + gNoise(vGround / 9.0) * 0.4;
        diffuseColor.rgb *= 0.72 + 0.5 * patches;`);
  };
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(size, size), material);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  return ground;
}

/** Collects flat painted strips into one mesh. */
class Paint {
  private positions: number[] = [];

  line(x0: number, y0: number, x1: number, y1: number, width: number): void {
    const len = Math.hypot(x1 - x0, y1 - y0);
    const nx = (-(y1 - y0) / len) * (width / 2);
    const ny = ((x1 - x0) / len) * (width / 2);
    const a = [x0 + nx, 0, -(y0 + ny)];
    const b = [x0 - nx, 0, -(y0 - ny)];
    const c = [x1 - nx, 0, -(y1 - ny)];
    const d = [x1 + nx, 0, -(y1 + ny)];
    this.positions.push(...a, ...b, ...c, ...a, ...c, ...d);
  }

  build(color: number): THREE.Mesh {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    const normals = new Float32Array(this.positions.length);
    for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    return paintMesh(geometry, new THREE.MeshLambertMaterial({ color }));
  }
}

function paintMesh(geometry: THREE.BufferGeometry, material: THREE.MeshLambertMaterial): THREE.Mesh {
  Object.assign(material, {
    transparent: true, opacity: 0.88, depthWrite: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.y = 0.012;
  mesh.receiveShadow = true;
  mesh.renderOrder = 1;
  return mesh;
}

/** Words painted on the ground. `heading` is the direction a driver faces when reading them. */
function groundText(text: string, x: number, y: number, heading: number, height: number, color = '#f4f4f4'): THREE.Mesh {
  const font = '700 150px "Avenir Next Condensed", "Arial Narrow", system-ui, sans-serif';
  const [el, g] = canvas(8, 8);
  g.font = font;
  el.width = Math.ceil(g.measureText(text).width) + 24;
  el.height = 180;
  g.font = font;
  g.textBaseline = 'middle';
  g.textAlign = 'center';
  g.fillStyle = color;
  g.fillText(text, el.width / 2, 96);
  const map = pictureOf(el);
  const mesh = paintMesh(
    new THREE.PlaneGeometry((height * el.width) / el.height, height).rotateX(-Math.PI / 2).rotateY(-Math.PI / 2),
    new THREE.MeshLambertMaterial({ map }),
  );
  mesh.rotation.y = heading;
  mesh.position.x = x;
  mesh.position.z = -y;
  mesh.userData.width = (height * el.width) / el.height;
  return mesh;
}

function makePaint(): THREE.Group {
  const group = new THREE.Group();

  for (const c of CIRCLES) {
    const width = c.radius > 90 ? 0.5 : 0.36;
    const ring = new THREE.RingGeometry(c.radius - width / 2, c.radius + width / 2, 360).rotateX(-Math.PI / 2);
    const mesh = paintMesh(ring, new THREE.MeshLambertMaterial({ color: c.color }));
    mesh.position.x = c.x;
    mesh.position.z = -c.y;
    group.add(mesh);
    const css = `#${c.color.toString(16).padStart(6, '0')}`;
    const label = `${c.name}  ${Number.isFinite(c.target) ? `${c.target} km/h` : 'FLAT OUT'}`;
    // Read while going round to the left, once at the near side and once at the far side.
    const height = c.radius > 90 ? 5 : 3;
    for (const side of [-Math.PI / 2, Math.PI / 2]) {
      const text = groundText(label, c.x, c.y, side + Math.PI / 2, height, css);
      const r = c.radius - 1.5 - text.userData.width / 2; // just inside the line
      text.position.x += r * Math.cos(side);
      text.position.z -= r * Math.sin(side);
      group.add(text);
    }
  }

  const white = new Paint();
  // The straight.
  white.line(STRAIGHT.x0, STRAIGHT.halfWidth, STRAIGHT.x1, STRAIGHT.halfWidth, 0.22);
  white.line(STRAIGHT.x0, -STRAIGHT.halfWidth, STRAIGHT.x1, -STRAIGHT.halfWidth, 0.22);
  white.line(4, -STRAIGHT.halfWidth, 4, STRAIGHT.halfWidth, 0.5);
  for (let x = 100; x <= STRAIGHT.x1; x += 100) {
    white.line(x, -STRAIGHT.halfWidth, x, -STRAIGHT.halfWidth + 3, 0.4);
    white.line(x, STRAIGHT.halfWidth - 3, x, STRAIGHT.halfWidth, 0.4);
    if (x <= 1000 || x % 500 === 0) group.add(groundText(`${x}`, x + 3, 0, 0, 3.4));
  }
  // Parking bays: double rows with driving lanes between them.
  for (let row = 0; row < 4; row++) {
    const y = LOT.y1 - 12 - row * 32;
    white.line(LOT.x0, y, LOT.x1, y, 0.14);
    for (let x = LOT.x0; x <= LOT.x1; x += 3) white.line(x, y - 5.2, x, y + 5.2, 0.14);
  }
  group.add(white.build(0xf0efe9));
  group.add(groundText('PARKING LOT', 60, LOT.y1 - 28, 0, 5));
  group.add(groundText('CIRCLES', 24, 30, Math.PI / 4, 4, '#ffc83d'));
  return group;
}

export class PadWorld extends World {
  private readonly ground = makeGround();

  constructor(renderer: THREE.WebGLRenderer) {
    super(renderer, {
      sun: new THREE.Vector3(-0.55, 0.42, 0.62).normalize(),
      haze: 0xd9c7b4, hazeFrom: 250, hazeTo: 2300,
      hills: [
        { r: 3000, base: 60, tall: 190, color: 0xb9ada6, seed: 3 },
        { r: 2700, base: 25, tall: 105, color: 0x97918f, seed: 11 },
      ],
    });
    this.scene.add(this.ground, makePaint());
  }

  override follow(position: THREE.Vector3, camera: THREE.Camera): void {
    super.follow(position, camera);
    this.ground.position.x = Math.round(position.x / TILE) * TILE;
    this.ground.position.z = Math.round(position.z / TILE) * TILE;
  }
}
