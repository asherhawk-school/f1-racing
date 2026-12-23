/** Tires, weather and the radio, shown while racing. */
import type { Config } from '../config';
import type { Race, Racer } from '../race/race';
import type { Message } from '../race/radio';
import { TIRE_COLORS, TIRE_LETTERS, TIRE_NAMES, window, type Compound } from '../sim/tires';
import { make } from './timing';

export const tireBadge = (kind: Compound) => `<i class="tire" style="--tire:${TIRE_COLORS[kind]}" title="${TIRE_NAMES[kind]}">${TIRE_LETTERS[kind]}</i>`;

/** Blue when cold, green when right, red when hot. */
function heatColor(heat: number, from: number, to: number): string {
  if (heat < from) return `hsl(${200 - 45 * Math.max(0, 1 - (from - heat) / 30)} 75% 46%)`;
  if (heat > to) return `hsl(${Math.max(2, 48 - ((heat - to) / 30) * 46)} 88% 50%)`;
  return 'hsl(142 55% 42%)';
}

export class TirePanel {
  readonly root: HTMLElement;
  private readonly title: HTMLElement;
  private readonly boxes: { root: HTMLElement; heat: HTMLElement; wear: HTMLElement }[];
  private readonly next: HTMLElement;
  private readonly sky: HTMLElement;

  constructor(parent: HTMLElement) {
    this.root = make('tire-panel', parent);
    this.title = make('tire-title', this.root);
    const car = make('tire-car', this.root);
    // Seen from above, front at the top.
    this.boxes = [0, 1, 2, 3].map(() => {
      const root = make('tire-box', car);
      const heat = make('', root, 'b');
      const bar = make('tire-wear', root);
      return { root, heat, wear: make('', bar, 'i') };
    });
    this.next = make('tire-next', this.root);
    this.sky = make('tire-sky', this.root);
  }

  update(race: Race, me: Racer, next: Compound, c: Config): void {
    const { tires } = me.car;
    if (!tires) return;
    const [from, to] = window(tires.kind, c);
    const age = Math.max(0, Math.floor(Math.max(0, me.total) / race.ground.track.length - me.fittedAt));
    const title = `${tireBadge(tires.kind)}<span>${TIRE_NAMES[tires.kind]}</span><small>${age === 0 ? 'new' : `${age} lap${age > 1 ? 's' : ''} old`}</small>`;
    if (this.title.innerHTML !== title) this.title.innerHTML = title;
    this.boxes.forEach((b, i) => {
      const left = Math.max(0, 1 - tires.wear[i]);
      b.heat.textContent = `${Math.round(tires.heat[i])}°`;
      b.root.style.background = heatColor(tires.heat[i], from, to);
      b.wear.style.width = `${(left * 100).toFixed(0)}%`;
      b.wear.style.background = left > 0.4 ? '#f1eee6' : left > 0.12 ? '#ffbf3d' : '#ff5a4d';
      b.root.title = `${Math.round(left * 100)}% of its good laps left`;
    });
    const calling = me.call !== null;
    this.next.classList.toggle('on', calling);
    const text = me.pit?.phase === 'stopped' ? `Changing to ${tireBadge(me.pit.tires)}` : `<kbd>B</kbd> ${calling ? 'Boxing for' : 'Box for'} ${tireBadge(me.call ?? next)} <kbd>X</kbd>`;
    if (this.next.innerHTML !== text) this.next.innerHTML = text;
    this.sky.hidden = race.weather.kind === 'dry';
    if (this.sky.hidden) return;
    const { chance, strength } = race.weather.outlook(race.time, race.time, race.time + 3 * race.lapTime);
    const now = race.rain < 0.03 ? 'No rain' : race.rain < 0.4 ? 'Light rain' : race.rain < 0.7 ? 'Rain' : 'Heavy rain';
    const road = race.water < 0.02 ? 'dry' : race.water < 0.15 ? 'damp' : race.water < 0.5 ? 'wet' : 'soaked';
    const words = `<b>${now}, line is ${road}</b><span>Next 3 laps: ${Math.round(chance * 100)}% ${chance > 0.05 ? strength : ''} rain</span>`;
    if (this.sky.innerHTML !== words) this.sky.innerHTML = words;
  }
}

/** The engineer's latest words, for a few seconds. */
export class RadioPanel {
  private readonly root: HTMLElement;
  private ends = 0;

  constructor(parent: HTMLElement) {
    this.root = make('radio', parent);
    this.root.setAttribute('role', 'status');
    this.root.hidden = true;
  }

  show({ text, tone }: Message): void {
    this.root.className = `radio ${tone}`;
    this.root.textContent = text;
    this.root.hidden = false;
    this.ends = performance.now() + 3200 + text.length * 45;
  }

  tick(): void {
    if (!this.root.hidden && performance.now() > this.ends) this.root.hidden = true;
  }

  clear(): void {
    this.root.hidden = true;
  }
}
