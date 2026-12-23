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
  private readonly keys = html(`<div class="keys">
    <div><kbd>W</kbd> or <kbd>↑</kbd></div><span>Throttle</span>
    <div><kbd>S</kbd> or <kbd>↓</kbd></div><span>Brake</span>
    <div><kbd>A</kbd> <kbd>D</kbd> or <kbd>←</kbd> <kbd>→</kbd></div><span>Steer</span>
    <div><kbd>R</kbd></div><span>Back to start</span>
    <div><kbd>P</kbd></div><span>Pause</span>
    <div><kbd>G</kbd></div><span>Live graphs</span>
    <div><kbd>T</kbd></div><span>Developer menu</span>
    <div><kbd>M</kbd></div><span>Sound on or off</span>
    <div><kbd>H</kbd></div><span>Hide this card</span></div>`);
  private readonly circle = html('<div class="circle" hidden><h2><i></i><span></span></h2><p></p></div>');
  private readonly banner = html('<div class="banner" hidden></div>');
  private readonly speed = this.dash.querySelector('b')!;
  private readonly gas = this.dash.querySelector<HTMLElement>('.gas i')!;
  private readonly stop = this.dash.querySelector<HTMLElement>('.stop i')!;
  private readonly steer = this.dash.querySelector<HTMLElement>('.wheelbar i')!;

  constructor(parent: HTMLElement) {
    parent.append(this.dash, this.chips, this.keys, this.circle, this.banner);
  }

  toggleKeys(): void {
    this.keys.hidden = !this.keys.hidden;
  }

  /** Big message in the middle. Pass null to remove it. */
  message(text: string | null, small = ''): void {
    this.banner.hidden = text === null;
    if (text === null) return;
    this.banner.textContent = text;
    if (small) this.banner.append(Object.assign(document.createElement('small'), { textContent: small }));
  }

  update(sim: Simulation, watch: CircleWatch<PadCircle>, testing: string | null): void {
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

    const c = watch.current;
    this.circle.hidden = !c && !testing;
    if (this.circle.hidden) return;
    const dot = this.circle.querySelector<HTMLElement>('h2 i')!;
    const title = this.circle.querySelector<HTMLElement>('h2 span')!;
    const line = this.circle.querySelector('p')!;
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
