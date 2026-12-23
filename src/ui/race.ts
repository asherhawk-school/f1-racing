/** Everything shown during a race: setup, start lights, standings and results. */
import type { Race, Racer } from '../race/race';
import { gapText, lapText, make } from './timing';

const hex = (color: number) => `#${color.toString(16).padStart(6, '0')}`;
const swatch = (r: Racer) => `<i style="background:linear-gradient(90deg,${hex(r.entrant.team.main)} 62%,${hex(r.entrant.team.accent)} 62%)"></i>`;
export const placeText = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

export interface Choice<T> { label: string; note?: string; value: T }

/** A row of buttons where one is picked. */
class Picker<T extends string | number> {
  private readonly buttons: HTMLButtonElement[];

  constructor(parent: HTMLElement, title: string, private readonly choices: Choice<T>[], public value: T, changed: () => void) {
    const row = make('pick', parent, 'fieldset');
    make('', row, 'legend').textContent = title;
    const box = make('pick-row', row);
    this.buttons = choices.map((c) => {
      const b = make('', box, 'button') as HTMLButtonElement;
      b.type = 'button';
      b.textContent = c.label;
      if (c.note) make('', b, 'small').textContent = c.note;
      b.addEventListener('click', () => { this.value = c.value; this.show(); b.blur(); changed(); });
      return b;
    });
    this.show();
  }

  private show(): void {
    this.buttons.forEach((b, k) => b.setAttribute('aria-pressed', String(this.choices[k].value === this.value)));
  }
}

export interface RaceChoices { cars: number; laps: number; level: string; start: 'front' | 'middle' | 'back' }

export class SetupCard {
  readonly root: HTMLElement;
  private readonly pickers;

  constructor(parent: HTMLElement, levels: Choice<string>[], from: RaceChoices, best: string, changed: () => void, go: () => void) {
    this.root = make('race-card setup', parent, 'section');
    make('', this.root, 'h1').textContent = 'Race at Pinewood';
    this.pickers = {
      level: new Picker(this.root, `How fast the others are, by lap time. ${best}`, levels, from.level, changed),
      cars: new Picker(this.root, 'Cars', [4, 8, 12].map((n) => ({ label: String(n), value: n })), from.cars, changed),
      laps: new Picker(this.root, 'Laps', [3, 5, 12].map((n) => ({ label: String(n), value: n })), from.laps, changed),
      start: new Picker<RaceChoices['start']>(this.root, 'You start from', [{ label: 'Front', value: 'front' }, { label: 'Middle', value: 'middle' }, { label: 'Back', value: 'back' }], from.start, changed),
    };
    const start = make('go', this.root, 'button') as HTMLButtonElement;
    start.type = 'button';
    start.innerHTML = '<kbd>Enter</kbd> Start race';
    start.addEventListener('click', () => { start.blur(); go(); });
  }

  get choices(): RaceChoices {
    const { cars, laps, level, start } = this.pickers;
    return { cars: cars.value, laps: laps.value, level: level.value, start: start.value };
  }
}

export class RacePanel {
  private readonly top: HTMLElement;
  private readonly cells: Record<'lap' | 'place' | 'last' | 'best', HTMLElement>;
  private readonly lights: HTMLElement;
  private readonly tower: HTMLElement;
  private readonly sides: HTMLElement[];
  private readonly results: HTMLElement;
  private rows: { row: HTMLElement; gap: HTMLElement; place: HTMLElement; swatch: HTMLElement; code: HTMLElement }[] = [];

  constructor(parent: HTMLElement) {
    this.top = make('timing race-top', parent);
    const cell = (title: string) => {
      const box = make('timing-side', this.top);
      box.append(title);
      return make('', box, 'b');
    };
    this.cells = { place: cell('Position'), lap: cell('Lap'), last: cell('Last lap'), best: cell('Best lap') };
    this.lights = make('lights', parent);
    this.lights.setAttribute('aria-label', 'Start lights');
    for (let k = 0; k < 5; k++) make('', this.lights, 'i');
    this.tower = make('tower', parent, 'ol');
    this.sides = ['left', 'right'].map((side) => {
      const el = make(`beside ${side}`, parent);
      el.textContent = side === 'left' ? '◀ Car' : 'Car ▶';
      return el;
    });
    this.results = make('race-card results', parent, 'section');
  }

  /** Clear everything for a new race. */
  begin(cars: number): void {
    this.tower.replaceChildren();
    this.rows = Array.from({ length: cars }, () => {
      const row = make('', this.tower, 'li');
      return { row, place: make('tower-place', row, 'span'), swatch: make('tower-team', row, 'span'), code: make('', row, 'b'), gap: make('tower-gap', row, 'span') };
    });
    this.results.hidden = true;
  }

  show(racing: boolean): void {
    this.top.hidden = this.tower.hidden = !racing;
    if (!racing) this.lights.hidden = this.results.hidden = this.sides[0].hidden = this.sides[1].hidden = true;
  }

  update(race: Race, me: Racer): void {
    const { setup, order } = race;
    this.lights.hidden = race.time > 1.2;
    [...this.lights.children].forEach((el, k) => el.classList.toggle('on', k < race.lights));
    this.lights.classList.toggle('go', race.racing);

    this.cells.place.innerHTML = `${me.position}<small>/${order.length}</small>`;
    this.cells.lap.innerHTML = `${Math.min(me.lapsDone + 1, setup.laps)}<small>/${setup.laps}</small>`;
    this.cells.last.textContent = me.lastLap === null ? '–' : lapText(me.lastLap);
    this.cells.best.textContent = me.bestLap === null ? '–' : lapText(me.bestLap);

    order.forEach((r, k) => {
      const { row, place, swatch: team, code, gap } = this.rows[k];
      row.classList.toggle('you', r === me);
      row.classList.toggle('home', r.finish !== null);
      place.textContent = String(k + 1);
      const name = r.entrant.code;
      if (code.textContent !== name) { code.textContent = name; team.innerHTML = swatch(r); row.title = r.entrant.name; }
      gap.textContent = this.gapOf(race, r, k);
    });
  }

  private gapOf(race: Race, r: Racer, k: number): string {
    if (!race.racing || race.time < 3) return '';
    if (k === 0) return r.finish === null ? 'Leader' : 'Winner';
    const ahead = race.order[k - 1];
    if (r.lapsDown > 0) return `+${r.lapsDown} lap${r.lapsDown > 1 ? 's' : ''}`;
    const gap = race.gapTo(r, ahead);
    return gap === null ? '' : gapText(Math.max(0, gap), 1);
  }

  /** Warn about cars alongside, which the camera behind the car can miss. */
  beside(left: boolean, right: boolean): void {
    this.sides[0].hidden = !left;
    this.sides[1].hidden = !right;
  }

  showResults(race: Race, me: Racer): void {
    const [winner] = race.order;
    const fastest = race.racers.reduce<Racer | null>((a, b) => (b.bestLap !== null && (a === null || b.bestLap < a.bestLap!) ? b : a), null);
    const rows = race.order.map((r, k) => {
      const moved = r.gridSlot + 1 - r.position;
      const time = r.finish === null ? 'Still racing' : r.lapsDown > 0 ? `+${r.lapsDown} lap${r.lapsDown > 1 ? 's' : ''}` : k === 0 ? lapText(r.finish) : gapText(r.finish - winner.finish!);
      return `<tr class="${r === me ? 'you' : ''}"><td>${k + 1}</td><td class="tower-team">${swatch(r)}</td><td>${r.entrant.name}<small>${r.entrant.style}</small></td>
        <td>${moved > 0 ? `▲${moved}` : moved < 0 ? `▼${-moved}` : '–'}</td><td>${time}</td><td class="${r === fastest ? 'fastest' : ''}">${r.bestLap === null ? '–' : lapText(r.bestLap)}</td></tr>`;
    });
    this.results.hidden = false;
    this.results.innerHTML = `<h1>${me.finish === null ? 'Race over' : `You finished ${placeText(me.position)}`}</h1>
      <table><thead><tr><th></th><th></th><th>Driver</th><th title="Places won or lost since the start">Places</th><th>Time</th><th>Best lap</th></tr></thead><tbody>${rows.join('')}</tbody></table>
      <p><kbd>Enter</kbd> Race again</p>`;
  }
}
