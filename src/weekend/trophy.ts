/** The end of a season: the three best on their steps, the trophy, and paper raining down. */
import * as THREE from 'three';
import type { Entrant } from '../race/entrants';
import { canvas, pictureOf } from '../render/world';

const PIECES = 420;

export class Podium {
  readonly root = new THREE.Group();
  private readonly cup = new THREE.Group();
  private readonly paper: THREE.InstancedMesh;
  private readonly bits: { x: number; y: number; z: number; spin: number; fall: number; sway: number }[] = [];
  private time = 0;

  constructor(top: Entrant[], at: THREE.Vector3, facing: number) {
    this.root.position.copy(at);
    this.root.rotation.y = facing;
    const stone = new THREE.MeshStandardMaterial({ color: 0x24262b, roughness: 0.7 });
    const add = (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, to: THREE.Object3D = this.root) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(x, y, z);
      mesh.castShadow = mesh.receiveShadow = true;
      to.add(mesh);
      return mesh;
    };
    add(new THREE.BoxGeometry(9, 0.3, 4.4), new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.9 }), 0, 0.15, 0);
    // Winner in the middle, second to the left as seen from the front, third to the right.
    [[0, 1.15], [-2.1, 0.8], [2.1, 0.55]].forEach(([x, tall], k) => {
      const who = top[k];
      if (!who) return;
      add(new THREE.BoxGeometry(2, tall, 1.6), stone, x, 0.3 + tall / 2, 0);
      const [el, g] = canvas(256, 96);
      g.fillStyle = `#${who.team.main.toString(16).padStart(6, '0')}`;
      g.fillRect(0, 0, 256, 96);
      g.fillStyle = `#${who.team.accent.toString(16).padStart(6, '0')}`;
      g.fillRect(0, 82, 256, 14);
      g.fillStyle = '#fff';
      g.font = '800 62px "Avenir Next Condensed", "Arial Narrow", system-ui, sans-serif';
      g.textAlign = 'center';
      g.fillText(`${k + 1}  ${who.code}`, 128, 64);
      add(new THREE.PlaneGeometry(1.3, 0.49), new THREE.MeshBasicMaterial({ map: pictureOf(el), toneMapped: false }), x, 0.3 + Math.max(0.27, tall / 2), 0.81);
      const suit = new THREE.MeshStandardMaterial({ color: who.team.main, roughness: 0.8 });
      const trim = new THREE.MeshStandardMaterial({ color: who.team.accent, roughness: 0.7 });
      const skin = new THREE.MeshStandardMaterial({ color: [0xc68e66, 0x8a5a3c, 0xe0b48f][k], roughness: 0.8 });
      const man = new THREE.Group();
      man.position.set(x, 0.3 + tall, 0);
      this.root.add(man);
      for (const s of [-1, 1]) {
        add(new THREE.CapsuleGeometry(0.085, 0.62, 4, 10), suit, s * 0.11, 0.42, 0, man);
        // Arms in the air.
        const arm = add(new THREE.CapsuleGeometry(0.06, 0.5, 4, 10), suit, s * (k === 0 ? 0.2 : 0.36), k === 0 ? 1.62 : 1.55, k === 0 ? 0.1 : 0, man);
        arm.rotation.z = s * (k === 0 ? 0.25 : -0.6);
        add(new THREE.SphereGeometry(0.075, 12, 10), trim, s * (k === 0 ? 0.13 : 0.54), k === 0 ? 1.94 : 1.82, k === 0 ? 0.1 : 0, man);
      }
      add(new THREE.CapsuleGeometry(0.2, 0.42, 6, 16).scale(1, 1, 0.7), suit, 0, 1.12, 0, man);
      add(new THREE.BoxGeometry(0.42, 0.08, 0.3), trim, 0, 1.2, 0, man);
      add(new THREE.SphereGeometry(0.135, 18, 14), skin, 0, 1.62, 0, man);
      add(new THREE.SphereGeometry(0.143, 18, 10, 0, Math.PI * 2, 0, 1.5), trim, 0, 1.64, -0.01, man);
      add(new THREE.BoxGeometry(0.2, 0.02, 0.14), trim, 0, 1.65, 0.16, man);
    });

    const gold = new THREE.MeshStandardMaterial({ color: 0xffc23a, roughness: 0.18, metalness: 1 });
    const shape = [[0, 0], [0.16, 0], [0.16, 0.04], [0.06, 0.08], [0.035, 0.16], [0.05, 0.22], [0.14, 0.3], [0.185, 0.42], [0.2, 0.56], [0.185, 0.56], [0.16, 0.42], [0, 0.3]].map(([x, y]) => new THREE.Vector2(x, y));
    add(new THREE.LatheGeometry(shape, 40), gold, 0, 0, 0, this.cup);
    for (const s of [-1, 1]) add(new THREE.TorusGeometry(0.1, 0.014, 10, 24, Math.PI * 1.15), gold, s * 0.19, 0.42, 0, this.cup).rotation.z = s > 0 ? -Math.PI / 2 - 0.2 : Math.PI / 2 - 0.35;
    this.cup.position.set(0, 0.3 + 1.15 + 1.97, 0.1);
    this.root.add(this.cup);

    this.paper = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.09, 0.05), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), PIECES);
    this.paper.frustumCulled = false;
    const colors = [0xd4ff3a, 0x43209c, 0xffffff, 0xffb31f, 0xe0252b, 0x4a90e8].map((c) => new THREE.Color(c));
    for (let k = 0; k < PIECES; k++) {
      this.bits.push({ x: (Math.random() - 0.5) * 12, y: Math.random() * 7, z: (Math.random() - 0.5) * 7, spin: Math.random() * 6, fall: 0.7 + Math.random() * 0.7, sway: Math.random() * 6 });
      this.paper.setColorAt(k, colors[k % colors.length]);
    }
    this.root.add(this.paper);
  }

  /** Circles slowly in front of the steps. `side`: meters to look past them on the right, where a card may stand. */
  update(camera: THREE.PerspectiveCamera, dt: number, side: number): void {
    this.time += dt;
    const t = this.time;
    this.cup.rotation.y = t * 0.7;
    this.cup.position.y = 0.3 + 1.15 + 1.97 + 0.03 * Math.sin(t * 2.2);
    const m = new THREE.Matrix4();
    const turn = new THREE.Euler();
    this.bits.forEach((b, k) => {
      const y = (((b.y - t * b.fall) % 7) + 7) % 7;
      turn.set(b.spin + t * 3, b.spin * 2 + t * 2.1, t);
      m.makeRotationFromEuler(turn).setPosition(b.x + 0.35 * Math.sin(t * 1.4 + b.sway), y + 0.2, b.z + 0.25 * Math.cos(t * 1.1 + b.sway));
      this.paper.setMatrixAt(k, m);
    });
    this.paper.instanceMatrix.needsUpdate = true;
    const swing = 0.32 * Math.sin(t * 0.16);
    const away = side ? 13 : 9.5;
    const eye = new THREE.Vector3(Math.sin(swing) * away + side, 2.5, Math.cos(swing) * away);
    camera.position.copy(this.root.localToWorld(eye));
    camera.up.set(0, 1, 0);
    // Looking past the steps, so the card beside them does not cover anyone.
    camera.lookAt(this.root.localToWorld(new THREE.Vector3(side, 2, 0)));
    camera.fov = 38;
    camera.updateProjectionMatrix();
  }
}
