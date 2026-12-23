/** What the driver sees around them: the steering wheel with a live display, gloves and two mirrors. */
import * as THREE from 'three';
import type { CarState } from '../sim/car';
import { GEARS, REVERSE } from '../sim/gears';
import { canvas, pictureOf } from './world';

export interface DashInfo {
  speed: number; // in the player's units
  units: string;
  gear: number;
  /** Share of the rev limit. */
  revs: number;
  /** Two short lines on the sides, such as position and lap. */
  left: [string, string];
  right: [string, string];
  /** Gap to the best lap or the car ahead. */
  delta: string;
  good: boolean;
  tires: { color: string; letter: string; left: number } | null;
}

const MIRROR = { w: 256, h: 104 };

export class Cockpit {
  readonly root = new THREE.Group();
  private readonly wheel = new THREE.Group();
  private readonly picture: CanvasRenderingContext2D;
  private readonly screen: THREE.CanvasTexture;
  private readonly lamps: THREE.MeshBasicMaterial[] = [];
  private readonly mirrors: { target: THREE.WebGLRenderTarget; camera: THREE.PerspectiveCamera; glass: THREE.Mesh }[] = [];
  private turn = 0;
  private next = 0;
  private drawn = '';

  constructor() {
    this.root.visible = false;
    const carbon = new THREE.MeshStandardMaterial({ color: 0x17181b, roughness: 0.55, metalness: 0.2 });
    const grip = new THREE.MeshStandardMaterial({ color: 0x26272c, roughness: 0.95 });
    const glove = new THREE.MeshStandardMaterial({ color: 0xd4ff3a, roughness: 0.8 });
    const sleeve = new THREE.MeshStandardMaterial({ color: 0x43209c, roughness: 0.85 });
    const add = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => { const mesh = new THREE.Mesh(g, m); mesh.position.set(x, y, z); this.wheel.add(mesh); return mesh; };

    // The wheel lies in its own plane: x to the driver's right, y up, z toward the driver.
    const face = new THREE.Shape();
    face.moveTo(-0.1, 0.062); face.lineTo(0.1, 0.062); face.quadraticCurveTo(0.125, 0.055, 0.125, 0.02);
    face.lineTo(0.112, -0.04); face.quadraticCurveTo(0.095, -0.072, 0.05, -0.074); face.lineTo(-0.05, -0.074);
    face.quadraticCurveTo(-0.095, -0.072, -0.112, -0.04); face.lineTo(-0.125, 0.02); face.quadraticCurveTo(-0.125, 0.055, -0.1, 0.062);
    add(new THREE.ExtrudeGeometry(face, { depth: 0.016, bevelEnabled: true, bevelSize: 0.004, bevelThickness: 0.004, bevelSegments: 2 }).translate(0, 0, -0.016), carbon);
    for (const s of [-1, 1]) {
      const curve = new THREE.CatmullRomCurve3([[0.115, 0.05], [0.143, 0.045], [0.15, 0], [0.142, -0.05], [0.112, -0.066]].map(([x, y]) => new THREE.Vector3(s * x, y, 0)));
      add(new THREE.TubeGeometry(curve, 20, 0.0155, 10), grip);
      // Gloves around the grips, thumbs on the face.
      add(new THREE.SphereGeometry(0.034, 16, 12).scale(0.85, 1.35, 1.05), glove, s * 0.152, 0.002, 0.006);
      for (let k = 0; k < 4; k++) add(new THREE.CapsuleGeometry(0.0095, 0.03, 3, 8).rotateX(Math.PI / 2), glove, s * 0.14, 0.03 - k * 0.019, -0.014);
      add(new THREE.CapsuleGeometry(0.0105, 0.034, 3, 8).rotateZ(s * 1.15), glove, s * 0.118, 0.03, 0.02);
      // The forearm runs from the glove back past the driver's eyes.
      const [hand, elbow] = [new THREE.Vector3(s * 0.156, -0.012, 0.03), new THREE.Vector3(s * 0.27, -0.13, 0.55)];
      const arm = add(new THREE.CylinderGeometry(0.056, 0.03, hand.distanceTo(elbow), 16), sleeve);
      arm.position.copy(hand).add(elbow).multiplyScalar(0.5);
      arm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), elbow.clone().sub(hand).normalize());
    }
    const [el, g] = canvas(512, 288);
    this.picture = g;
    this.screen = pictureOf(el);
    add(new THREE.PlaneGeometry(0.128, 0.072), new THREE.MeshBasicMaterial({ map: this.screen, toneMapped: false }), 0, 0.004, 0.0052);
    for (let k = 0; k < 12; k++) {
      const m = new THREE.MeshBasicMaterial({ color: 0x101114, toneMapped: false });
      this.lamps.push(m);
      add(new THREE.CircleGeometry(0.0043, 12), m, -0.055 + k * 0.01, 0.052, 0.0052);
    }
    const knobs = [0xe0252b, 0x2a9b46, 0x4a90e8, 0xffbf3d, 0xffffff, 0xa06bff];
    knobs.forEach((color, k) => add(new THREE.CylinderGeometry(0.0062, 0.0062, 0.007, 12).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color, roughness: 0.5 }), (k % 2 ? 1 : -1) * 0.086, 0.036 - Math.floor(k / 2) * 0.026, 0.006));
    for (const x of [-0.034, 0, 0.034]) add(new THREE.CylinderGeometry(0.0085, 0.0095, 0.009, 16).rotateX(Math.PI / 2), grip, x, -0.054, 0.008);

    // The dark opening the driver sits in.
    const inside = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 12).scale(0.62, 0.03, 0.25), new THREE.MeshStandardMaterial({ color: 0x08080a, roughness: 0.95 }));
    inside.position.set(0.1, 0.642, 0);
    this.root.add(inside);

    // Facing back toward the driver and leaning away a little.
    const mount = new THREE.Group();
    mount.position.set(0.5, 0.735, 0);
    mount.rotation.set(0, -Math.PI / 2, 0);
    this.wheel.rotation.x = -0.3;
    mount.add(this.wheel);
    this.root.add(mount);

    for (const s of [-1, 1]) {
      const target = new THREE.WebGLRenderTarget(MIRROR.w, MIRROR.h);
      target.texture.colorSpace = THREE.SRGBColorSpace;
      const camera = new THREE.PerspectiveCamera(17, MIRROR.w / MIRROR.h, 0.6, 900);
      const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.225, 0.092), new THREE.MeshBasicMaterial({ map: target.texture, toneMapped: false }));
      // A mirror swaps left and right.
      const uv = glass.geometry.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));
      const shell = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.112, 0.245), carbon);
      const at = new THREE.Group();
      at.position.set(0.71, 0.73, s * 0.56);
      at.rotation.y = s * 0.42;
      shell.position.x = 0.024;
      glass.rotation.y = -Math.PI / 2;
      at.add(shell, glass);
      camera.position.set(0.4, 0.86, s * 0.62);
      camera.rotation.set(0, Math.PI / 2 - s * 0.075, 0);
      this.root.add(at, camera);
      this.mirrors.push({ target, camera, glass });
    }
  }

  /** Turn the wheel and refresh the display. */
  update(car: CarState, info: DashInfo, steer: number, dt: number, now: number): void {
    // Like a real one, the wheel turns a good deal further than the front wheels.
    const want = -(steer * 0.35 + car.steerAngle * 2.6);
    this.turn += (want - this.turn) * (1 - Math.exp(-dt / 0.035));
    this.wheel.rotation.z = -this.turn;
    const lit = info.gear === REVERSE ? 0 : Math.max(0, Math.min(1, (info.revs - 0.76) / 0.21)) * 12;
    const flash = info.revs > 0.985 && Math.floor(now / 60) % 2 === 0;
    this.lamps.forEach((m, k) => m.color.setHex(flash ? 0x5a7bff : k < lit ? (k < 4 ? 0x35d05a : k < 8 ? 0xff3b30 : 0x5a7bff) : 0x15161a));
    this.draw(info);
  }

  private draw(i: DashInfo): void {
    const key = JSON.stringify(i, (_, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v));
    if (key === this.drawn) return;
    this.drawn = key;
    const g = this.picture;
    const face = '"Avenir Next Condensed", "Roboto Condensed", "Arial Narrow", system-ui, sans-serif';
    const text = (words: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign = 'center', weight = 700) => {
      g.font = `${weight} ${size}px ${face}`;
      g.textAlign = align;
      g.fillStyle = color;
      g.fillText(words, x, y);
    };
    g.fillStyle = '#07080a';
    g.fillRect(0, 0, 512, 288);
    g.fillStyle = '#17191e';
    g.fillRect(176, 12, 160, 190);
    text(i.gear === REVERSE ? 'R' : String(Math.min(GEARS, i.gear)), 256, 166, 172, '#ffffff', 'center', 800);
    text(String(Math.round(i.speed)), 88, 64, 62, '#ffffff');
    text(i.units, 88, 88, 22, '#9aa0aa', 'center', 500);
    text(i.left[0], 88, 132, 22, '#9aa0aa', 'center', 500);
    text(i.left[1], 88, 184, 50, '#ffffff');
    text(i.right[0], 424, 34, 22, '#9aa0aa', 'center', 500);
    text(i.right[1], 424, 84, 50, '#ffffff');
    if (i.tires) {
      g.lineWidth = 9;
      g.strokeStyle = '#2a2d34';
      g.beginPath(); g.arc(424, 150, 34, 0, 7); g.stroke();
      g.strokeStyle = i.tires.color;
      g.beginPath(); g.arc(424, 150, 34, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.01, i.tires.left)); g.stroke();
      text(i.tires.letter, 424, 163, 38, '#ffffff');
    }
    g.fillStyle = i.delta ? (i.good ? '#16662b' : '#8a5a00') : '#17191e';
    g.fillRect(12, 214, 488, 62);
    text(i.delta || '–', 256, 262, 48, '#ffffff');
    this.screen.needsUpdate = true;
  }

  /** One mirror per frame, so both together cost about as much as one small picture. */
  reflect(renderer: THREE.WebGLRenderer, scene: THREE.Scene, hide: THREE.Object3D[]): void {
    const m = this.mirrors[(this.next = (this.next + 1) % this.mirrors.length)];
    const shown = hide.map((o) => o.visible);
    hide.forEach((o) => { o.visible = false; });
    const shadows = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    const tone = renderer.toneMapping;
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(m.target);
    renderer.render(scene, m.camera);
    renderer.setRenderTarget(before);
    renderer.toneMapping = tone;
    renderer.shadowMap.autoUpdate = shadows;
    hide.forEach((o, k) => { o.visible = shown[k]; });
  }
}
