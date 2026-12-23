/** Live graphs of speed, grip and wheel weight over the last ten seconds. */
import { GRAVITY, STEPS_PER_SECOND } from '../config';
import { WHEELS, speedOf, type CarState } from '../sim/car';

const SECONDS = 10;
const EVERY = 2; // record every second step
const SAMPLES = (SECONDS * STEPS_PER_SECOND) / EVERY;
const NAMES = ['FL', 'FR', 'RL', 'RR'];
const FULL_NAMES = ['front left', 'front right', 'rear left', 'rear right'];
const COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05'];
const INK = '#efefef';
const INK_2 = '#9c9c9c';
const GRID = '#303030';
const AXIS = '#474747';
const SURFACE = '#191919';

interface Series { name: string; color: string; data: Float32Array }

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', parent?: HTMLElement): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  parent?.append(node);
  return node;
}

class Graph {
  readonly root = el('section', 'graph');
  private readonly canvas = el('canvas');
  private readonly g = this.canvas.getContext('2d')!;
  private readonly values: HTMLElement[] = [];
  hover: number | null = null; // seconds ago

  constructor(title: string, private readonly unit: string, private readonly series: Series[], private readonly steps: number[], private readonly shade?: Uint8Array) {
    const h = el('h3', '', this.root);
    h.append(title);
    const headline = el('span', '', h);
    this.root.append(this.canvas);
    if (series.length === 1) this.values.push(headline);
    else {
      headline.textContent = unit;
      const legend = el('div', 'legend', this.root);
      for (const [i, s] of series.entries()) {
        const item = el('span', '', legend);
        item.title = FULL_NAMES[i];
        el('i', '', item).style.background = s.color;
        el('em', '', item).textContent = s.name;
        this.values.push(el('span', '', item));
      }
    }
  }

  get area(): HTMLCanvasElement {
    return this.canvas;
  }

  draw(head: number, count: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (w === 0) return;
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    const g = this.g;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);

    let most = 0;
    for (const s of this.series) for (let k = 0; k < count; k++) most = Math.max(most, s.data[(head - k + SAMPLES) % SAMPLES]);
    const top = this.steps.find((s) => s >= most) ?? this.steps[this.steps.length - 1];

    const left = 30;
    const plotW = w - left - 3;
    const y = (v: number) => h - 4 - (Math.min(v, top * 1.04) / top) * (h - 12);
    const x = (ago: number) => left + plotW * (1 - ago / (SAMPLES - 1));
    const at = (s: Series, ago: number) => s.data[(head - ago + SAMPLES) % SAMPLES];

    if (this.shade) {
      g.fillStyle = 'rgba(255,255,255,0.09)';
      for (let k = 0; k < count; k++) if (this.shade[(head - k + SAMPLES) % SAMPLES]) g.fillRect(x(k) - plotW / SAMPLES, 6, plotW / SAMPLES + 0.6, h - 10);
    }
    g.font = '500 11px "Avenir Next Condensed", system-ui, sans-serif';
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    g.lineWidth = 1;
    for (const f of [0, 0.5, 1]) {
      const yy = Math.round(y(top * f)) + 0.5;
      g.strokeStyle = f === 0 ? AXIS : GRID;
      g.beginPath(); g.moveTo(left, yy); g.lineTo(w - 3, yy); g.stroke();
      g.fillStyle = INK_2;
      g.fillText(String(Math.round(top * f)), left - 5, Math.min(h - 6, Math.max(6, yy)));
    }
    g.lineWidth = this.series.length === 1 ? 2 : 1.6;
    g.lineJoin = 'round';
    for (const s of this.series) {
      g.strokeStyle = s.color;
      g.beginPath();
      for (let k = 0; k < count; k += 2) {
        if (k === 0) g.moveTo(x(k), y(at(s, k)));
        else g.lineTo(x(k), y(at(s, k)));
      }
      g.stroke();
    }
    const ago = this.hover === null ? 0 : Math.min(count - 1, Math.round((this.hover / SECONDS) * (SAMPLES - 1)));
    if (this.hover !== null && ago >= 0) {
      g.strokeStyle = INK_2;
      g.beginPath(); g.moveTo(x(ago), 4); g.lineTo(x(ago), h - 4); g.stroke();
      for (const s of this.series) {
        g.fillStyle = s.color; g.strokeStyle = SURFACE; g.lineWidth = 2;
        g.beginPath(); g.arc(x(ago), y(at(s, ago)), 4, 0, 7); g.fill(); g.stroke();
      }
    }
    this.series.forEach((s, i) => {
      const v = count > 0 ? Math.round(at(s, Math.max(0, ago))) : 0;
      this.values[i].textContent = this.series.length === 1 ? `${v} ${this.unit}` : String(v);
    });
  }
}

export class LiveGraphs {
  readonly root = el('aside', 'graphs');
  private head = -1;
  private count = 0;
  private skip = 0;
  private readonly speed = new Float32Array(SAMPLES);
  private readonly grip = NAMES.map(() => new Float32Array(SAMPLES));
  private readonly weight = NAMES.map(() => new Float32Array(SAMPLES));
  private readonly sliding = new Uint8Array(SAMPLES);
  private readonly graphs: Graph[];
  private readonly status = el('span');
  private readonly wheels = el('canvas', 'wheels-canvas');

  constructor(parent: HTMLElement) {
    const header = el('header', '', this.root);
    header.append('Last 10 seconds');
    header.append(this.status);
    const four = (data: Float32Array[]) => data.map((d, i) => ({ name: NAMES[i], color: COLORS[i], data: d }));
    this.graphs = [
      new Graph('Speed', 'km/h', [{ name: 'Speed', color: COLORS[0], data: this.speed }], [100, 200, 300, 400]),
      new Graph('Grip used', '% of peak, shaded = sliding', four(this.grip), [100], this.sliding),
      new Graph('Weight on each wheel', 'kg', four(this.weight), [400, 600, 800, 1200, 1600, 2000]),
    ];
    for (const graph of this.graphs) {
      this.root.append(graph.root);
      graph.area.addEventListener('pointermove', (e) => {
        const r = graph.area.getBoundingClientRect();
        const ago = SECONDS * (1 - (e.clientX - r.left - 30) / (r.width - 33));
        for (const other of this.graphs) other.hover = Math.min(SECONDS, Math.max(0, ago));
      });
      graph.area.addEventListener('pointerleave', () => { for (const other of this.graphs) other.hover = null; });
    }
    this.root.append(this.wheels);
    parent.append(this.root);
  }

  /** Call once per fixed step. */
  record(car: CarState): void {
    if (this.skip++ % EVERY) return;
    this.head = (this.head + 1) % SAMPLES;
    this.count = Math.min(SAMPLES, this.count + 1);
    this.speed[this.head] = speedOf(car) * 3.6;
    let past = 0;
    for (const i of WHEELS) {
      this.grip[i][this.head] = car.wheels[i].gripUsed * 100;
      this.weight[i][this.head] = car.wheels[i].load / GRAVITY;
      if (car.wheels[i].slip > 1.15 && car.wheels[i].load > 200) past = 1;
    }
    this.sliding[this.head] = past;
  }

  clear(): void {
    this.head = -1;
    this.count = 0;
  }

  draw(car: CarState, fps: number): void {
    this.status.textContent = `${Math.round(fps)} fps`;
    for (const graph of this.graphs) graph.draw(Math.max(0, this.head), this.count);
    this.drawWheels(car);
  }

  /** The car from above. Bigger circle = more weight. The arrow is the force the tire makes. */
  private drawWheels(car: CarState): void {
    const canvas = this.wheels;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w === 0) return;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const g = canvas.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const cx = w / 2;
    g.strokeStyle = AXIS;
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(cx, 6); g.lineTo(cx + 9, h * 0.34); g.lineTo(cx + 13, h * 0.74); g.lineTo(cx + 5, h - 8);
    g.lineTo(cx - 5, h - 8); g.lineTo(cx - 13, h * 0.74); g.lineTo(cx - 9, h * 0.34); g.closePath();
    g.stroke();
    for (const i of WHEELS) {
      const wheel = car.wheels[i];
      const left = i % 2 === 0;
      const x = cx + (left ? -44 : 44);
      const y = i < 2 ? h * 0.28 : h * 0.74;
      const r = 5 + Math.sqrt(Math.max(0, wheel.load)) * 0.17;
      const sliding = wheel.slip > 1.15 && wheel.load > 200;
      g.beginPath(); g.arc(x, y, r, 0, 7);
      g.fillStyle = COLORS[i];
      g.globalAlpha = 0.25 + 0.6 * wheel.gripUsed;
      g.fill();
      g.globalAlpha = 1;
      if (sliding) { g.strokeStyle = INK; g.lineWidth = 2; g.stroke(); }
      const angle = i < 2 ? car.steerAngle : 0;
      const forward = wheel.forceLong * Math.cos(angle) - wheel.forceSide * Math.sin(angle);
      const side = wheel.forceLong * Math.sin(angle) + wheel.forceSide * Math.cos(angle);
      g.strokeStyle = INK; g.lineWidth = 2; g.lineCap = 'round';
      g.beginPath(); g.moveTo(x, y); g.lineTo(x - side * 0.0035, y - forward * 0.0035); g.stroke();
      g.font = '500 12px "Avenir Next Condensed", system-ui, sans-serif';
      g.textBaseline = 'middle';
      g.textAlign = left ? 'right' : 'left';
      g.fillStyle = sliding ? INK : INK_2;
      const lift = wheel.load < 20;
      g.fillText(lift ? 'in the air' : sliding ? 'sliding' : NAMES[i], x + (left ? -1 : 1) * (r + 8), y);
    }
  }
}
