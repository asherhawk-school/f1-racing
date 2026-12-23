/** The learning curve: best lap time against laps practiced. Click or drag along it to pick a moment. */
import type { Learned } from '../ai/practice';
import { lapText } from '../ui/timing';

const NS = 'http://www.w3.org/2000/svg';
const MARGIN = { left: 46, right: 20, top: 16, bottom: 22 };
export const COLORS = { early: '#8fd6ff', late: '#a06bff' } as const;

function draw(name: string, attributes: Record<string, string | number>, text?: string): SVGElement {
  const el = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attributes)) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
}

export class LearningCurve {
  readonly root = document.createElement('div');
  private readonly svg = draw('svg', { role: 'img' }) as SVGSVGElement;
  private readonly tip = document.createElement('div');
  private hover: number | null = null;
  private picked = 0;

  constructor(private readonly learned: Learned, private readonly yourBest: number | null, private readonly pick: (snapshot: number) => void) {
    this.root.className = 'curve';
    this.tip.className = 'curve-tip';
    this.tip.hidden = true;
    this.root.append(this.svg, this.tip);
    const [first, last] = [learned.history[0], learned.history[learned.history.length - 1]];
    this.svg.setAttribute('aria-label', `Best lap time by laps practiced, from ${lapText(first[1])} on lap 1 to ${lapText(last[1])} after ${last[0].toLocaleString('en')} laps`);
    this.root.addEventListener('pointermove', (e) => {
      this.hover = this.lapAt(e.clientX);
      if (e.buttons & 1) this.pick(this.nearest(this.hover));
      this.render();
    });
    this.root.addEventListener('pointerdown', (e) => this.pick(this.nearest(this.lapAt(e.clientX))));
    this.root.addEventListener('pointerleave', () => { this.hover = null; this.render(); });
    new ResizeObserver(() => this.render()).observe(this.root);
  }

  show(snapshot: number): void {
    this.picked = snapshot;
    this.render();
  }

  private get most(): number {
    return this.learned.laps;
  }

  private lapAt(clientX: number): number {
    const box = this.svg.getBoundingClientRect();
    const share = (clientX - box.left - MARGIN.left) / (box.width - MARGIN.left - MARGIN.right);
    return Math.max(1, Math.min(this.most, share * this.most));
  }

  private nearest(lap: number): number {
    const all = this.learned.snapshots;
    let best = 0;
    all.forEach((s, k) => { if (Math.abs(s.lap - lap) < Math.abs(all[best].lap - lap)) best = k; });
    return best;
  }

  /** Best time after this many laps. */
  private bestBy(lap: number): number {
    let time = this.learned.history[0][1];
    for (const [l, t] of this.learned.history) if (l <= lap) time = t;
    return time;
  }

  private render(): void {
    const w = this.root.clientWidth;
    const h = this.root.clientHeight;
    if (w < 50) return;
    const { history, snapshots } = this.learned;
    const times = history.map(([, t]) => t);
    if (this.yourBest !== null) times.push(this.yourBest);
    const step = Math.max(...times) - Math.min(...times) > 12 ? 5 : 2;
    const low = Math.floor(Math.min(...times) / step) * step;
    const high = Math.max(...times) + 0.5;
    const x = (lap: number) => MARGIN.left + (lap / this.most) * (w - MARGIN.left - MARGIN.right);
    const y = (t: number) => MARGIN.top + ((high - t) / (high - low)) * (h - MARGIN.top - MARGIN.bottom);
    const short = (t: number) => `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}`;
    const parts: SVGElement[] = [];
    for (let t = low; t <= high; t += step) {
      parts.push(draw('line', { x1: MARGIN.left, x2: w - MARGIN.right, y1: y(t), y2: y(t), class: 'curve-grid' }));
      parts.push(draw('text', { x: MARGIN.left - 8, y: y(t) + 4, 'text-anchor': 'end' }, short(t)));
    }
    const every = [50, 100, 200, 500, 1000, 2000, 5000].find((e) => this.most / e <= 6) ?? 10000;
    for (let lap = 0; lap <= this.most; lap += every) {
      parts.push(draw('text', { x: x(lap), y: h - 5, 'text-anchor': 'middle' }, lap === 0 ? '0 laps' : lap.toLocaleString('en')));
    }
    if (this.yourBest !== null) {
      parts.push(draw('line', { x1: MARGIN.left, x2: w - MARGIN.right, y1: y(this.yourBest), y2: y(this.yourBest), class: 'curve-yours' }));
      parts.push(draw('text', { x: w - MARGIN.right, y: y(this.yourBest) - 5, 'text-anchor': 'end' }, `Your best ${lapText(this.yourBest)}`));
    }
    // The best time holds until a lap beats it, so the line goes in steps.
    let path = `M${x(1)},${y(history[0][1])}`;
    for (const [lap, t] of history) path += `H${x(lap).toFixed(1)}V${y(t).toFixed(1)}`;
    parts.push(draw('path', { d: path, class: 'curve-line' }));
    for (const [k, color] of [[0, COLORS.early], [this.picked, COLORS.late]] as const) {
      parts.push(draw('circle', { cx: x(snapshots[k].lap), cy: y(snapshots[k].time), r: 6, fill: color, class: 'curve-dot' }));
    }
    this.tip.hidden = this.hover === null;
    if (this.hover !== null) {
      const lap = Math.round(this.hover);
      const t = this.bestBy(lap);
      parts.push(draw('line', { x1: x(lap), x2: x(lap), y1: MARGIN.top, y2: h - MARGIN.bottom, class: 'curve-cross' }));
      parts.push(draw('circle', { cx: x(lap), cy: y(t), r: 4, class: 'curve-point' }));
      this.tip.textContent = `After ${lap.toLocaleString('en')} ${lap === 1 ? 'lap' : 'laps'}: ${lapText(t)}`;
      this.tip.style.left = `${Math.max(90, Math.min(w - 90, x(lap)))}px`;
    }
    this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    this.svg.replaceChildren(...parts);
  }
}
