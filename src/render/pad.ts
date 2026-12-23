/** The test pad: tarmac, paint, sky and light. */
import * as THREE from 'three';
import { CIRCLES, LOT, STRAIGHT } from '../pad';

const TILE = 24; // meters covered by one copy of the tarmac picture
const HAZE = 0xd9c7b4;
export const SUN = new THREE.Vector3(-0.55, 0.42, 0.62).normalize();

/** Ground coordinates to Three.js: x stays, y points into the screen, height is up. */
export const toScene = (x: number, y: number, up = 0) => new THREE.Vector3(x, up, -y);

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const el = document.createElement('canvas');
  el.width = w;
  el.height = h;
  return [el, el.getContext('2d')!];
}

function tarmacTexture(): THREE.Texture {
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
  const t = new THREE.CanvasTexture(el);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  return t;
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
  const map = new THREE.CanvasTexture(el);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 16;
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

function makeSky(): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { sun: { value: SUN }, haze: { value: new THREE.Color(HAZE) } },
    vertexShader: `varying vec3 vDir; void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      varying vec3 vDir; uniform vec3 sun; uniform vec3 haze;
      void main() {
        vec3 d = normalize(vDir);
        float h = max(d.y, 0.0);
        vec3 high = vec3(0.11, 0.25, 0.50);
        vec3 mid = vec3(0.42, 0.58, 0.72);
        vec3 c = mix(haze, mid, smoothstep(0.0, 0.22, h));
        c = mix(c, high, smoothstep(0.12, 0.85, h));
        float s = max(dot(d, sun), 0.0);
        c += vec3(1.0, 0.72, 0.42) * (0.28 * pow(s, 8.0) + 0.5 * pow(s, 90.0));
        c += vec3(1.0, 0.9, 0.75) * smoothstep(0.9993, 0.9997, s) * 6.0;
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(3500, 48, 24), material);
  sky.frustumCulled = false;
  return sky;
}

/** Hazy hills on the horizon, so turning is easy to see. They stay infinitely far away. */
function makeHills(): THREE.Group {
  const group = new THREE.Group();
  const layers = [
    { r: 3000, base: 60, tall: 190, color: 0xb9ada6, seed: 3 },
    { r: 2700, base: 25, tall: 105, color: 0x97918f, seed: 11 },
  ];
  for (const l of layers) {
    const n = 360;
    const pos: number[] = [];
    const height = (i: number) => {
      const a = ((i % n) / n) * Math.PI * 2;
      const w = Math.sin(a * 5 + l.seed) + 0.6 * Math.sin(a * 13 + l.seed * 2) + 0.3 * Math.sin(a * 31 + l.seed * 5) + 0.12 * Math.sin(a * 83);
      return l.base + l.tall * Math.max(0, 0.45 + w * 0.32);
    };
    for (let i = 0; i < n; i++) {
      const p = (k: number, y: number) => {
        const a = (k / n) * Math.PI * 2;
        return [Math.cos(a) * l.r, y, Math.sin(a) * l.r];
      };
      pos.push(...p(i, -30), ...p(i + 1, -30), ...p(i + 1, height(i + 1)), ...p(i, -30), ...p(i + 1, height(i + 1)), ...p(i, height(i)));
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    group.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: l.color, fog: false, side: THREE.DoubleSide })));
  }
  return group;
}

export class PadScene {
  readonly scene = new THREE.Scene();
  private readonly ground = makeGround();
  private readonly far = new THREE.Group();
  private readonly sun = new THREE.DirectionalLight(0xffdfb8, 3.4);

  constructor(renderer: THREE.WebGLRenderer) {
    this.scene.fog = new THREE.Fog(HAZE, 250, 2300);
    const sky = makeSky();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const skyOnly = new THREE.Scene();
    skyOnly.add(sky);
    this.scene.environment = pmrem.fromScene(skyOnly, 0, 1, 5000).texture;
    pmrem.dispose();

    this.far.add(sky, makeHills());
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -9;
    cam.right = cam.top = 9;
    cam.near = 1;
    cam.far = 60;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.02;
    this.scene.add(this.ground, this.far, makePaint(), this.sun, this.sun.target);
    this.scene.add(new THREE.HemisphereLight(0xbcd3ee, 0x6d6459, 0.8));
  }

  /** Keep the endless parts centered on the car. */
  follow(position: THREE.Vector3, camera: THREE.Camera): void {
    this.ground.position.x = Math.round(position.x / TILE) * TILE;
    this.ground.position.z = Math.round(position.z / TILE) * TILE;
    this.far.position.set(camera.position.x, 0, camera.position.z);
    this.sun.target.position.copy(position);
    this.sun.position.copy(position).addScaledVector(SUN, 30);
  }
}
