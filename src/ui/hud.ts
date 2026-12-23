/** Everything drawn over the 3D view except the graphs and the developer menu. */
import { ACTIONS, keyName, onSettings, settings, type Action } from '../settings';
import { speedOf } from '../sim/car';
import { REVERSE, rpmOf } from '../sim/gears';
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
    <div class="speed"><b>0</b><span></span><div class="revs"><i></i></div><div class="wheelbar"><i></i></div></div>
    <div class="gear" title="Gear">1</div>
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

  private readonly unit = this.dash.querySelector<HTMLElement>('.speed span')!;
  private readonly gear = this.dash.querySelector<HTMLElement>('.gear')!;
  private readonly revs = this.dash.querySelector<HTMLElement>('.revs i')!;

  /** Keys the player can change, then fixed ones. */
  constructor(parent: HTMLElement, private readonly actions: Action[], private readonly fixed: [string, string][]) {
    this.keys = html('<div class="keys"></div>');
    this.listKeys();
    onSettings(() => this.listKeys());
    parent.append(this.dash, this.chips, this.keys, this.bannerBox, this.toastBox);
  }

  private listKeys(): void {
    const { keys, help } = settings;
    // The second choice of keys, such as the arrows, comes after an "or".
    const all = (...list: Action[]) => [0, 1].map((k) => list.map((a) => keys[a][k]).filter(Boolean).map(keyName).join(' ')).filter(Boolean).join(' or ');
    const names: Partial<Record<Action, string>> = { reset: 'Back on the road', box: 'Pit stop', tires: 'Choose tires', view: 'Change view', lookBack: 'Look back' };

    const rows: [string, string][] = [
      [all('throttle'), 'Throttle'], [all('brake'), 'Brake'], [all('left', 'right'), 'Steer'],
      ...(help.manual ? [[all('gearUp', 'gearDown'), 'Gear up, down'] as [string, string]] : []),
      ...ACTIONS.filter((a) => this.actions.includes(a)).map((a) => [all(a), names[a] ?? a] as [string, string]),
      ...this.fixed, ['Esc', 'Pause and settings'], ['H', 'Hide this card'],
    ];
    const caps = (text: string) => text.split(' ').map((k) => (k === 'or' ? k : `<kbd>${k}</kbd>`)).join(' ');
    this.keys.innerHTML = rows.map(([k, what]) => `<div>${caps(k)}</div><span>${what}</span>`).join('');
  }

  toggleKeys(show = Boolean(this.keys.hidden)): void {
    this.keys.hidden = !show;
  }

  /** Hide the speed when the steering wheel shows it, and everything during a replay. */
  dress(dash: boolean, rest: boolean): void {
    this.dash.hidden = !dash;
    this.chips.hidden = !rest;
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

  update(sim: Simulation, busy: { braking: boolean } = { braking: false }): void {
    if (!this.toastBox.hidden && performance.now() > this.toastEnds) this.toastBox.hidden = true;
    const { car, controls, help } = sim;
    const { units } = settings;
    this.speed.textContent = String(Math.round(speedOf(car) * (units === 'mph' ? 2.23694 : 3.6)));
    this.unit.textContent = units;
    this.gear.textContent = car.gear === REVERSE ? 'R' : String(car.gear);
    const c = sim.config;
    const rev = rpmOf(car.gear, ((car.wheels[2].spin + car.wheels[3].spin) / 2) * c.tire.radius, controls.throttle, c) / c.gearbox.redline;
    this.revs.style.transform = `scaleX(${Math.min(1, rev).toFixed(3)})`;
    this.dash.classList.toggle('shift', rev > 0.955);
    this.gas.style.transform = `scaleY(${controls.throttle.toFixed(3)})`;
    this.stop.style.transform = `scaleY(${controls.brake.toFixed(3)})`;
    this.steer.style.left = `${(50 - controls.steer * 50).toFixed(1)}%`;

    const states: [string, boolean, boolean][] = [
      [TRACTION[help.traction], help.traction > 0, car.tractionActive],
      [settings.help.autoBrake ? 'FULL' : help.brakes ? 'ON' : 'OFF', help.brakes || settings.help.autoBrake, car.brakeHelpActive || busy.braking],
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
