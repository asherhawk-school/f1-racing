/** The pit lane in 3D: paving, wall, painted boxes, garages, the speed limit signs and the crews. */
import * as THREE from 'three';
import { FIELD, PLAYER } from '../race/entrants';
import type { Track } from '../track/build';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { canvas, pictureOf } from './world';

/** Everyone in the order of the default boxes. The race says which box belongs to whom. */
export const EVERYONE = [PLAYER, ...FIELD];
const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

/** Height of the ground and the scene position beside the road. */
type At = (i: number, side: number, lift?: number) => THREE.Vector3;

function board(text: string, back: string, ink: string, w = 256, h = 128): THREE.Texture {
  const [el, g] = canvas(w, h);
  g.fillStyle = back;
  g.fillRect(0, 0, w, h);
  g.fillStyle = ink;
  g.font = `800 ${h * 0.72}px "Avenir Next Condensed", "Arial Narrow", system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, w / 2, h * 0.55, w * 0.92);
  return pictureOf(el);
}

/** Someone in overalls and a helmet, facing +x. White parts take the team's color. */
function person(): THREE.BufferGeometry {
  const part = (g: THREE.BufferGeometry, shade: number) => {
    const flat = g.index ? g.toNonIndexed() : g;
    flat.deleteAttribute('uv');
    const n = flat.attributes.position.count;
    return flat.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(shade), 3));
  };
  const limb = (r: number, long: number, x: number, y: number, z: number, lean = 0) => new THREE.CapsuleGeometry(r, long, 2, 7).rotateZ(lean).translate(x, y, z);
  return mergeGeometries([
    part(new THREE.CapsuleGeometry(0.17, 0.36, 3, 9).scale(0.8, 1, 1.15).translate(0, 1.17, 0), 1),
    part(limb(0.085, 0.62, 0, 0.45, 0.1), 0.85), part(limb(0.085, 0.62, 0, 0.45, -0.1), 0.85),
    part(limb(0.06, 0.42, 0.17, 1.16, 0.25, 0.85), 1), part(limb(0.06, 0.42, 0.17, 1.16, -0.25, 0.85), 1),
    part(new THREE.SphereGeometry(0.145, 12, 9).translate(0.02, 1.64, 0), 0.9),
    part(new THREE.SphereGeometry(0.125, 10, 7).scale(0.7, 0.45, 0.95).translate(0.085, 1.65, 0), 0.03),
    part(new THREE.BoxGeometry(0.22, 0.09, 0.1).translate(0.04, 0.045, 0.1), 0.05), part(new THREE.BoxGeometry(0.22, 0.09, 0.1).translate(0.04, 0.045, -0.1), 0.05),
  ]);
}

export class PitBuildings {
  readonly root = new THREE.Group();
  private readonly crew: THREE.InstancedMesh;
  private readonly marker: THREE.Group;
  private readonly boards: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = [];
  private readonly headings: number[];

  constructor(private readonly track: Track, private readonly at: At) {
    const { pit } = track;
    const n = track.count;
    const s = pit.sign;
    const facing = (i: number, side: number, lift = 0) => {
      const g = new THREE.Group();
      g.position.copy(at(((i % n) + n) % n, side, lift));
      g.rotation.y = track.heading[((i % n) + n) % n];
      this.root.add(g);
      return g; // inside: +x forward, -z is left
    };

    // Speed limit lines and signs.
    const white = new THREE.MeshBasicMaterial({ color: 0xe9e7df, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
    const limitSign = new THREE.MeshBasicMaterial({ map: this.limitSign(80), transparent: true });
    for (const [past, isStart] of [[pit.limitFrom, true], [pit.limitTo, false]] as const) {
      const middle = (pit.wallFar + pit.outer) / 2;
      const g = facing(pit.from + past, s * middle, 0.03);
      g.add(new THREE.Mesh(new THREE.PlaneGeometry(0.5, pit.outer - pit.wallFar - 0.4).rotateX(-Math.PI / 2), white));
      if (!isStart) continue;
      const post = facing(pit.from + past, s * (pit.outer - 0.9));
      const face = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.3).rotateY(-Math.PI / 2), limitSign);
      face.position.set(-0.05, 2.5, 0);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2), new THREE.MeshLambertMaterial({ color: 0x777a80 }));
      pole.position.y = 1;
      post.add(face, pole);
    }

    // Garages: one long building with a door, a team color and a number for every box.
    const concrete = new THREE.MeshLambertMaterial({ color: 0xc9c7bf });
    const roof = new THREE.MeshLambertMaterial({ color: 0x2a2c32 });
    const dark = new THREE.MeshLambertMaterial({ color: 0x15161a });
    const gapBetween = ((pit.boxes[1] - pit.boxes[0] + n) % n) * track.gap;
    const back = s * (pit.outer + 4.6);
    pit.boxes.forEach((i) => {
      const g = facing(i, back);
      const toRoad = s; // -z is left, and the road is on the other side of the pits
      const block = new THREE.Mesh(new THREE.BoxGeometry(gapBetween, 5.4, 7.6), concrete);
      block.position.y = 2.7;
      const lid = new THREE.Mesh(new THREE.BoxGeometry(gapBetween, 0.35, 10.4), roof);
      lid.position.set(0, 5.5, toRoad * 1.2);
      const door = new THREE.Mesh(new THREE.BoxGeometry(gapBetween - 3.4, 3.5, 0.1), dark);
      door.position.set(0, 1.75, toRoad * 3.82);
      g.add(block, lid, door);
      const plate = new THREE.Mesh(new THREE.PlaneGeometry(gapBetween - 3.4, 1), new THREE.MeshBasicMaterial());
      plate.position.set(0, 4.35, toRoad * 3.9);
      plate.rotation.y = toRoad > 0 ? 0 : Math.PI;
      g.add(plate);
      this.boards.push(plate as THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>);
      // The painted box.
      const paint = facing(i, s * pit.box, 0.025);
      const line = (x: number, z: number, long: number, wide: number) => {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(long, wide).rotateX(-Math.PI / 2), white);
        m.position.set(x, 0, z);
        paint.add(m);
      };
      line(0, -1.45, 6.2, 0.12); line(0, 1.45, 6.2, 0.12); line(3.1, 0, 0.12, 3); line(-3.1, 0, 0.12, 3);
    });
    this.headings = pit.boxes.map((i) => track.heading[i]);

    // The player's box is lit while a stop is coming.
    this.marker = new THREE.Group();
    const glow = new THREE.MeshBasicMaterial({ color: 0xd4ff3a, transparent: true, opacity: 0.38, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5 });
    this.marker.add(new THREE.Mesh(new THREE.PlaneGeometry(6, 2.8).rotateX(-Math.PI / 2), glow));
    const flag = new THREE.Mesh(new THREE.ConeGeometry(0.5, 1, 4).rotateX(Math.PI), new THREE.MeshBasicMaterial({ color: 0xd4ff3a }));
    flag.position.y = 3.4;
    this.marker.add(flag);
    this.marker.visible = false;
    this.root.add(this.marker);

    this.crew = new THREE.InstancedMesh(person(), new THREE.MeshLambertMaterial({ vertexColors: true }), 12 * 9);
    this.crew.count = 0;
    this.crew.frustumCulled = false;
    this.root.add(this.crew);
    this.assign(EVERYONE.map((_, k) => k));
  }

  private limitSign(limit: number): THREE.Texture {
    const [el, g] = canvas(256, 256);
    g.fillStyle = '#f4f2ea';
    g.beginPath(); g.arc(128, 128, 124, 0, 7); g.fill();
    g.strokeStyle = '#c8261f';
    g.lineWidth = 26;
    g.beginPath(); g.arc(128, 128, 108, 0, 7); g.stroke();
    g.fillStyle = '#17181a';
    g.font = '800 124px "Avenir Next Condensed", "Arial Narrow", system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(limit), 128, 138);
    return pictureOf(el);
  }

  get count(): number {
    return this.track.pit.boxes.length;
  }

  /** Put names over the garage doors: for each box, which entrant it belongs to. */
  assign(entrants: number[], all = EVERYONE): void {
    this.boards.forEach((mesh, k) => {
      const e = all[entrants[k]];
      mesh.material.map?.dispose();
      mesh.material.map = e ? board(`${e.number}  ${e.team.name.toUpperCase()}`, hex(e.team.main), hex(e.team.accent), 1024, 128) : board('', '#2a2c32', '#fff');
      mesh.material.needsUpdate = true;
    });
  }

  /** Light up a box, or none. */
  mark(box: number | null, time: number): void {
    this.marker.visible = box !== null;
    if (box === null) return;
    const i = this.track.pit.boxes[box];
    this.marker.position.copy(this.at(i, this.track.pit.sign * this.track.pit.box, 0.04));
    this.marker.rotation.y = this.headings[box];
    this.marker.children[1].position.y = 3.4 + 0.25 * Math.sin(time * 4);
  }

  /** Crews wait by the garages, and work around cars that are stopped. */
  crews(boxes: { box: number; working: boolean; color: number }[], time: number): void {
    const { pit } = this.track;
    const spot = new THREE.Matrix4();
    const color = new THREE.Color();
    let n = 0;
    for (const { box, working, color: paint } of boxes) {
      const i = pit.boxes[box];
      const h = this.headings[box];
      const base = this.at(i, pit.sign * pit.box);
      color.setHex(paint);
      for (let k = 0; k < 9; k++) {
        // Two at each wheel and one at the front with the board, or a line in front of the garage.
        const forward = working ? (k === 8 ? 3.6 : (k % 4 < 2 ? 1.9 : -1.6) + (k > 3 ? 0.7 : 0)) : -3.2 + k * 0.8;
        const left = working ? (k === 8 ? 0 : (k % 2 ? 1.65 : -1.65)) : pit.sign * 2.15;
        const bob = working && k < 8 ? 0.62 + 0.06 * Math.sin(time * 11 + k * 2.1) : 1;
        // Everyone looks at the car.
        spot.makeRotationY(h + (working ? (k === 8 ? Math.PI : left > 0 ? -Math.PI / 2 : Math.PI / 2) : -pit.sign * Math.PI / 2)).scale(new THREE.Vector3(1, bob, 1));
        spot.setPosition(base.x + Math.cos(h) * forward - Math.sin(h) * left, base.y, base.z - (Math.sin(h) * forward + Math.cos(h) * left));
        this.crew.setMatrixAt(n, spot);
        this.crew.setColorAt(n++, color);
      }
    }
    this.crew.count = n;
    this.crew.instanceMatrix.needsUpdate = true;
    if (this.crew.instanceColor) this.crew.instanceColor.needsUpdate = true;
  }
}
