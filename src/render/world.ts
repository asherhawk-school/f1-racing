/** What every place in the game shares: sky, sun, haze and distant hills. */
import * as THREE from 'three';

export type Quality = 'low' | 'medium' | 'high';

export interface HillLayer { r: number; base: number; tall: number; color: number; seed: number; flat?: boolean }

export interface WorldLook {
  /** Direction toward the sun. */
  sun: THREE.Vector3;
  haze: number;
  hazeFrom: number;
  hazeTo: number;
  hills: HillLayer[];
}

/** Ground coordinates to Three.js: x stays, y points into the screen, height is up. */
export const toScene = (x: number, y: number, up = 0) => new THREE.Vector3(x, up, -y);

export function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const el = document.createElement('canvas');
  el.width = w;
  el.height = h;
  return [el, el.getContext('2d', { willReadFrequently: false })!];
}

export function pictureOf(el: HTMLCanvasElement, repeat = false): THREE.CanvasTexture {
  const map = new THREE.CanvasTexture(el);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 16;
  if (repeat) map.wrapS = map.wrapT = THREE.RepeatWrapping;
  return map;
}

function makeSky(look: WorldLook): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { sun: { value: look.sun }, haze: { value: new THREE.Color(look.haze) }, gloom: { value: 0 } },
    vertexShader: `varying vec3 vDir; void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      varying vec3 vDir; uniform vec3 sun; uniform vec3 haze; uniform float gloom;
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
        c = mix(c, mix(vec3(0.36, 0.40, 0.44), vec3(0.20, 0.23, 0.27), smoothstep(0.0, 0.7, h)), gloom);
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
function makeHills(layers: HillLayer[]): THREE.Group {
  const group = new THREE.Group();
  for (const l of layers) {
    const n = 360;
    const pos: number[] = [];
    const height = (i: number) => {
      const a = ((i % n) / n) * Math.PI * 2;
      const w = Math.sin(a * 5 + l.seed) + 0.6 * Math.sin(a * 13 + l.seed * 2) + 0.3 * Math.sin(a * 31 + l.seed * 5) + 0.12 * Math.sin(a * 83);
      const up = Math.max(0, 0.45 + w * 0.32);
      // Desert hills rise in steps with flat tops.
      return l.base + l.tall * (l.flat ? Math.floor(up * 4) / 4 + 0.25 * THREE.MathUtils.smoothstep((up * 4) % 1, 0.75, 1) : up);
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

export class World {
  readonly scene = new THREE.Scene();
  /** Where the camera was in the last frame. */
  readonly eye = new THREE.Vector3();
  private readonly far = new THREE.Group();
  private readonly light = new THREE.DirectionalLight(0xffdfb8, 3.4);
  private readonly ambient = new THREE.HemisphereLight(0xbcd3ee, 0x6d6459, 0.8);
  private readonly sky: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  protected readonly look: WorldLook;

  constructor(renderer: THREE.WebGLRenderer, look: WorldLook) {
    this.look = look;
    this.scene.fog = new THREE.Fog(look.haze, look.hazeFrom, look.hazeTo);
    const sky = (this.sky = makeSky(look));
    const pmrem = new THREE.PMREMGenerator(renderer);
    const skyOnly = new THREE.Scene();
    skyOnly.add(sky);
    this.scene.environment = pmrem.fromScene(skyOnly, 0, 1, 5000).texture;
    pmrem.dispose();

    this.far.add(sky, makeHills(look.hills));
    this.light.castShadow = true;
    this.light.shadow.mapSize.set(1024, 1024);
    const cam = this.light.shadow.camera;
    cam.left = cam.bottom = -9;
    cam.right = cam.top = 9;
    cam.near = 1;
    cam.far = 60;
    this.light.shadow.bias = -0.0004;
    this.light.shadow.normalBias = 0.02;
    this.scene.add(this.far, this.light, this.light.target, this.ambient);
  }

  /** Fewer, or no, shadows for slower computers. */
  setQuality(level: Quality): void {
    this.light.castShadow = level !== 'low';
    const size = level === 'high' ? 2048 : 1024;
    if (this.light.shadow.mapSize.x === size) return;
    this.light.shadow.mapSize.set(size, size);
    this.light.shadow.map?.dispose();
    this.light.shadow.map = null;
  }

  /** Clouds from 0 (none) to 1 (dark, with the horizon lost in rain). */
  setGloom(gloom: number): void {
    this.sky.material.uniforms.gloom.value = gloom;
    this.light.intensity = 3.4 * (1 - 0.82 * gloom);
    this.ambient.intensity = 0.8 + 0.5 * gloom;
    const fog = this.scene.fog as THREE.Fog;
    fog.color.set(this.look.haze).lerp(new THREE.Color(0x7f8a92), gloom);
    fog.near = this.look.hazeFrom * (1 - 0.75 * gloom);
    fog.far = this.look.hazeTo * (1 - 0.55 * gloom);
    this.far.children[1].visible = gloom < 0.6;
  }

  /** How much sun reaches this spot, 0 to 1. */
  sunAt(_x: number, _y: number): number {
    return 1;
  }

  /** Keep the endless parts and the car's shadow centered on the car. */
  follow(position: THREE.Vector3, camera: THREE.Camera): void {
    this.eye.copy(camera.position);
    this.far.position.set(camera.position.x, camera.position.y * 0.9, camera.position.z);
    this.light.target.position.copy(position);
    this.light.position.copy(position).addScaledVector(this.look.sun, 30);
  }
}
