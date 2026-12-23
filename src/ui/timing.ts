/** Lap clock, sectors, gap to the ghost and a small map. */
import type { BestLap } from '../records';
import type { LapTimer } from '../sim/lapTimer';
import type { Track } from '../track/build';

export function lapText(seconds: number): string {
  const ms = Math.round(seconds * 1000);
  return `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
}

export const gapText = (seconds: number, places = 3) => `${seconds < 0 ? '−' : '+'}${Math.abs(seconds).toFixed(places)}`;

export const make = (className: string, parent: HTMLElement, tag = 'div') => {
  const el = document.createElement(tag);
  el.className = className;
  parent.append(el);
  return el;
};

export class TimingPanel {
  private readonly root: HTMLElement;
  private readonly clock: HTMLElement;
  private readonly gap: HTMLElement;
  private readonly best: HTMLElement;
  private readonly last: HTMLElement;
  private readonly boxes: HTMLElement[];
  private readonly note: HTMLElement;
  private shown: (number | null)[] = [null, null, null];

  constructor(parent: HTMLElement) {
    this.root = make('timing', parent);
    const top = make('timing-row', this.root);
    const lastBox = make('timing-side', top);
    this.clock = make('timing-clock', top, 'b');
    const bestBox = make('timing-side', top);
    lastBox.append('Last');
    this.last = make('', lastBox, 'b');
    bestBox.append('Best');
    this.best = make('', bestBox, 'b');
    const sectors = make('timing-sectors', this.root);
    this.boxes = [0, 1, 2].map(() => make('timing-sector', sectors));
    this.gap = make('timing-gap', this.root);
    this.note = make('timing-note', this.root);
  }

  /** Remember a finished sector so it can be compared with the best lap. */
  sector(index: number, time: number): void {
    if (index === 0) this.shown = [null, null, null];
    this.shown[index] = time;
  }

  clearSectors(): void {
    this.shown = [null, null, null];
  }

  update(timer: LapTimer, best: BestLap | null, last: { time: number; counts: boolean } | null, gap: number | null): void {
    this.clock.textContent = timer.running ? lapText(timer.time) : 'Out lap';
    this.clock.classList.toggle('void', timer.running && !timer.counts);
    this.best.textContent = best ? lapText(best.time) : '–';
    this.last.textContent = last ? lapText(last.time) : '–';
    this.last.classList.toggle('void', !!last && !last.counts);
    this.boxes.forEach((box, i) => {
      const time = this.shown[i];
      const target = best?.sectors[i];
      // Before a sector is driven, show the time to beat.
      const text = time ?? target;
      const difference = time !== null && target !== undefined ? time - target : null;
      box.textContent = `S${i + 1} ${text === undefined ? '–' : text.toFixed(3)}${difference === null ? '' : ` ${gapText(difference)}`}`;
      box.className = `timing-sector${time === null ? ' waiting' : difference === null ? '' : difference < 0 ? ' faster' : ' slower'}`;
    });
    this.gap.hidden = gap === null;
    if (gap !== null) {
      this.gap.textContent = `${gapText(gap, 2)} ${gap < 0 ? 'ahead of ghost' : 'behind ghost'}`;
      this.gap.classList.toggle('faster', gap < 0);
      this.gap.classList.toggle('slower', gap >= 0);
    }
    this.note.hidden = timer.counts || !timer.running;
    this.note.textContent = 'This lap will not count';
  }
}

export class TrackMap {
  readonly root: HTMLCanvasElement;
  private readonly line: HTMLCanvasElement;
  private readonly scale: number;
  private readonly x0: number;
  private readonly y1: number;
  private static readonly SIZE = [230, 150];

  constructor(parent: HTMLElement, track: Track) {
    const [w, h] = TrackMap.SIZE;
    const pad = 14;
    const minX = Math.min(...track.x);
    const maxX = Math.max(...track.x);
    const minY = Math.min(...track.y);
    const maxY = Math.max(...track.y);
    this.scale = Math.min((w - 2 * pad) / (maxX - minX), (h - 2 * pad) / (maxY - minY));
    this.x0 = minX - (w / this.scale - (maxX - minX)) / 2;
    this.y1 = maxY + (h / this.scale - (maxY - minY)) / 2;
    this.root = make('map', parent, 'canvas') as HTMLCanvasElement;
    this.root.setAttribute('aria-label', `Map of ${track.name}`);
    this.line = document.createElement('canvas');
    for (const el of [this.root, this.line]) { el.width = w * 2; el.height = h * 2; }
    const g = this.line.getContext('2d')!;
    g.scale(2, 2);
    g.lineJoin = 'round';
    const trace = (from: number, to: number) => {
      g.beginPath();
      for (let i = from; i <= to; i += 4) g.lineTo(...this.point(track.x[i % track.count], track.y[i % track.count]));
      g.stroke();
    };
    g.lineWidth = 6; g.strokeStyle = 'rgba(0,0,0,0.55)'; trace(0, track.count + 4);
    g.lineWidth = 3; g.strokeStyle = '#efefef'; trace(0, track.count + 4);
    g.lineWidth = 3; g.strokeStyle = '#d4ff3a'; trace(track.count - 14, track.count + 14);
  }

  private point(x: number, y: number): [number, number] {
    return [(x - this.x0) * this.scale, (this.y1 - y) * this.scale];
  }

  draw(car: { x: number; y: number }, ghost: { x: number; y: number } | null): void {
    this.drawDots([...(ghost ? [{ x: ghost.x, y: ghost.y, color: '#8fd6ff', size: 4 }] : []), { x: car.x, y: car.y, color: '#a06bff', size: 5.5 }]);
  }

  /** The last dot is drawn on top. */
  drawDots(dots: { x: number; y: number; color: string; size: number }[]): void {
    const g = this.root.getContext('2d')!;
    const [w, h] = TrackMap.SIZE;
    g.setTransform(2, 0, 0, 2, 0, 0);
    g.clearRect(0, 0, w, h);
    g.drawImage(this.line, 0, 0, w, h);
    for (const { x, y, color, size } of dots) {
      g.beginPath(); g.arc(...this.point(x, y), size, 0, 7);
      g.fillStyle = color; g.fill();
      g.lineWidth = 1.5; g.strokeStyle = '#191919'; g.stroke();
    }
  }
}
