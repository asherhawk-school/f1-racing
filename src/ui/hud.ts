/** Everything drawn over the 3D view except the graphs and the developer menu. */
import { speedOf } from '../sim/car';
import type { CircleWatch } from '../sim/circleWatch';
import type { Simulation } from '../sim/simulation';
import type { PadCircle } from '../pad';

const TRACTION = ['OFF', 'LOW', 'HIGH'];

function html(markup: string): HTMLElement {
  const t = document.createElement('template');
  t.innerHTML = markup.trim();
  return t.content.firstElementChild as HTMLElement;
}

export class Hud {
  private readonly dash = html(`<div class="dash">
    <div class="pedal stop" title="Brake"><i></i></div>
    <div class="speed"><b>0</b><span>km/h</span><div class="wheelbar"><i></i></div></div>
    <div class="pedal gas" title="Throttle"><i></i></div></div>`);
  private readonly chips = html(`<div class="help-chips">
    <div class="chip"><kbd>1</kbd><span>Traction control</span><b></b></div>
    <div class="chip"><kbd>2</kbd><span>Brake help</span><b></b></div>
    <div class="chip"><kbd>3</kbd><span>Slide help</span><b></b></div></div>`);
  private readonly keys: HTMLElement;
  private readonly bannerBox = html('<div class="banner" hidden></div>');
  private readonly toastBox = html('<div class="toast" role="status" hidden></div>');
  private toastEnds = 0;
  private shown: [string, string] | null = null;
  private readonly speed = this.dash.querySelector('b')!;
  private readonly gas = this.dash.querySelector<HTMLElement>('.gas i')!;
  private readonly stop = this.dash.querySelector<HTMLElement>('.stop i')!;
  private readonly steer = this.dash.querySelector<HTMLElement>('.wheelbar i')!;

  /** extraKeys are shown between the driving keys and the general ones. */
  constructor(parent: HTMLElement, extraKeys: [string, string][]) {
    const rows: [string, string][] = [
      ['W or ↑', 'Throttle'], ['S or ↓', 'Brake'], ['A D or ← →', 'Steer'], ...extraKeys,
      ['P', 'Pause'], ['G', 'Live graphs'], ['T', 'Developer menu'], ['M', 'Sound on or off'], ['H', 'Hide this card'],
    ];
    const caps = (text: string) => text.split(' ').map((k) => (k === 'or' ? k : `<kbd>${k}</kbd>`)).join(' ');
    this.keys = html(`<div class="keys">${rows.map(([k, what]) => `<div>${caps(k)}</div><span>${what}</span>`).join('')}</div>`);
    parent.append(this.dash, this.chips, this.keys, this.bannerBox, this.toastBox);
  }

  toggleKeys(): void {
    this.keys.hidden = !this.keys.hidden;
  }

  /** The message showing now, if any. */
  banner(): [string, string] | null {
    return this.shown;
  }

  /** Big message in the middle. Pass null to remove it. */
  message(text: string | null, small = ''): void {
    this.shown = text === null ? null : [text, small];
    this.bannerBox.hidden = text === null;
    if (text === null) return;
    this.bannerBox.textContent = text;
    if (small) this.bannerBox.append(Object.assign(document.createElement('small'), { textContent: small }));
  }

  /** A message that goes away by itself. */
  toast(text: string, small = '', seconds = 3): void {
    this.toastBox.hidden = false;
    this.toastBox.textContent = text;
    if (small) this.toastBox.append(Object.assign(document.createElement('small'), { textContent: small }));
    this.toastEnds = performance.now() + seconds * 1000;
  }

  update(sim: Simulation): void {
    if (!this.toastBox.hidden && performance.now() > this.toastEnds) this.toastBox.hidden = true;
    const { car, controls, help } = sim;
    this.speed.textContent = String(Math.round(speedOf(car) * 3.6));
    this.gas.style.transform = `scaleY(${controls.throttle.toFixed(3)})`;
    this.stop.style.transform = `scaleY(${controls.brake.toFixed(3)})`;
    this.steer.style.left = `${(50 - controls.steer * 50).toFixed(1)}%`;

    const states: [string, boolean, boolean][] = [
      [TRACTION[help.traction], help.traction > 0, car.tractionActive],
      [help.brakes ? 'ON' : 'OFF', help.brakes, car.brakeHelpActive],
      [help.slide ? 'ON' : 'OFF', help.slide, false],
    ];
    states.forEach(([label, on, busy], i) => {
      const chip = this.chips.children[i];
      chip.querySelector('b')!.textContent = label;
      chip.classList.toggle('off', !on);
      chip.classList.toggle('busy', busy);
    });
  }
}

/** Shown while following a painted circle on the test pad. */
export class CircleCard {
  private readonly root = html('<div class="circle" hidden><h2><i></i><span></span></h2><p></p></div>');

  constructor(parent: HTMLElement) {
    parent.append(this.root);
  }

  update(watch: CircleWatch<PadCircle>, testing: string | null): void {
    const c = watch.current;
    this.root.hidden = !c && !testing;
    if (this.root.hidden) return;
    const dot = this.root.querySelector<HTMLElement>('h2 i')!;
    const title = this.root.querySelector<HTMLElement>('h2 span')!;
    const line = this.root.querySelector('p')!;
    dot.style.display = c ? '' : 'none';
    if (c) dot.style.borderColor = `#${c.color.toString(16).padStart(6, '0')}`;
    title.textContent = testing ?? `${c!.name} circle`;
    if (!c) {
      line.textContent = 'Press any driving key to take over';
      return;
    }
    const best = watch.best.get(c);
    const target = Number.isFinite(c.target) ? `Target ${c.target} km/h` : 'Target: flat out';
    line.innerHTML = best
      ? `${target} · Your best <b>${(best * 3.6).toFixed(0)} km/h</b>`
      : `${target} · Hold the line for 2 seconds (${watch.heldFor.toFixed(1)})`;
    if (testing && best) line.innerHTML = `${target} · Held <b>${(best * 3.6).toFixed(0)} km/h</b>`;
  }
}
