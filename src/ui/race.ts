/** Everything shown during a race: setup, start lights, standings and results. */
import type { Race, Racer } from '../race/race';
import { COMPOUNDS, TIRE_NAMES, type Compound } from '../sim/tires';
import { WEATHER_KINDS, type WeatherKind } from '../race/weather';
import { TRACKS } from '../tracks';
import type { Entrant } from '../race/entrants';
import { tireBadge } from './raceInfo';
import { gapText, lapText, make } from './timing';

const hex = (color: number) => `#${color.toString(16).padStart(6, '0')}`;
/** A small flag in the team's colors. */
export const paint = (e: Entrant) => `<span class="tower-team"><i style="background:linear-gradient(90deg,${hex(e.team.main)} 62%,${hex(e.team.accent)} 62%)"></i></span>`;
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

export const RACE_LAPS = [3, 5, 8, 12];
export interface RaceChoices { cars: number; laps: number; level: string; start: 'front' | 'middle' | 'back'; weather: WeatherKind; tires: Compound | 'team' }
const WEATHER_NAMES: Record<WeatherKind, [string, string]> = { dry: ['Dry', 'No rain'], mixed: ['Changeable', 'Showers likely'], wet: ['Wet', 'Starts in the rain'] };

export class SetupCard {
  readonly root: HTMLElement;
  private readonly pickers;

  constructor(parent: HTMLElement, levels: Choice<string>[], from: RaceChoices, best: string, track: string, goToTrack: (id: string) => void, changed: () => void, go: () => void) {
    this.root = make('race-card setup', parent, 'section');
    make('', this.root, 'h1').textContent = `Race at ${TRACKS.find((t) => t.id === track)!.name}`;
    const where = new Picker(this.root, 'Track', TRACKS.map((t) => ({ label: t.name, note: t.about, value: t.id })), track, () => goToTrack(where.value));
    const pair = () => make('pick-pair', this.root);
    const [one, two] = [pair(), pair()];
    this.pickers = {
      level: new Picker(this.root, `How fast the others are, by lap time. ${best}`, levels, from.level, changed),
      cars: new Picker(one, 'Cars', [4, 8, 12].map((n) => ({ label: String(n), value: n })), from.cars, changed),
      laps: new Picker(one, 'Laps', RACE_LAPS.map((n) => ({ label: String(n), value: n })), from.laps, changed),
      start: new Picker<RaceChoices['start']>(two, 'You start from', [{ label: 'Front', value: 'front' }, { label: 'Middle', value: 'middle' }, { label: 'Back', value: 'back' }], from.start, changed),
      weather: new Picker<WeatherKind>(two, 'Weather', WEATHER_KINDS.map((w) => ({ label: WEATHER_NAMES[w][0], note: WEATHER_NAMES[w][1], value: w })), from.weather, changed),
      tires: new Picker<RaceChoices['tires']>(this.root, 'Your first tires. Races of 8 laps or more need a tire change when dry', [{ label: 'Team picks', value: 'team' }, ...COMPOUNDS.map((t) => ({ label: TIRE_NAMES[t], value: t }))], from.tires, changed),
    };
    const start = make('go', this.root, 'button') as HTMLButtonElement;
    start.type = 'button';
    start.innerHTML = '<kbd>Enter</kbd> Start race';
    start.addEventListener('click', () => { start.blur(); go(); });
  }

  get choices(): RaceChoices {
    const { cars, laps, level, start, weather, tires } = this.pickers;
    return { cars: cars.value, laps: laps.value, level: level.value, start: start.value, weather: weather.value, tires: tires.value };
  }
}

/** The grid before a championship race, two by two as the cars stand. */
export function gridCard(parent: HTMLElement, title: string, note: string, grid: Entrant[], start: () => void): HTMLElement {
  const root = make('race-card grid-card', parent, 'section');
  make('', root, 'h1').textContent = title;
  make('card-note', root, 'p').textContent = note;
  const list = make('grid-list', root, 'ol');
  grid.forEach((e, k) => {
    const row = make(e.code === 'YOU' ? 'you' : '', list, 'li');
    row.innerHTML = `<span class="tower-place">${k + 1}</span>${paint(e)}<b>${e.name}</b>`;
  });
  const b = make('go', root, 'button') as HTMLButtonElement;
  b.type = 'button';
  b.innerHTML = '<kbd>Enter</kbd> Start race';
  b.addEventListener('click', () => { b.blur(); start(); });
  return root;
}

export class RacePanel {
  private readonly top: HTMLElement;
  private readonly cells: Record<'lap' | 'place' | 'last' | 'best', HTMLElement>;
  private readonly lights: HTMLElement;
  private readonly tower: HTMLElement;
  private readonly sides: HTMLElement[];
  private readonly results: HTMLElement;
  private rows: { row: HTMLElement; gap: HTMLElement; place: HTMLElement; swatch: HTMLElement; code: HTMLElement; tire: HTMLElement }[] = [];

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
      return { row, place: make('tower-place', row, 'span'), swatch: make('tower-team', row, 'span'), code: make('', row, 'b'), tire: make('', row, 'span'), gap: make('tower-gap', row, 'span') };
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
      const { row, place, swatch: team, code, gap, tire } = this.rows[k];
      row.classList.toggle('you', r === me);
      row.classList.toggle('far', k > 0 && Math.abs(r.position - me.position) > 2);
      row.classList.toggle('home', r.finish !== null);
      place.textContent = String(k + 1);
      const name = r.entrant.code;
      if (code.textContent !== name) { code.textContent = name; team.innerHTML = swatch(r); row.title = r.entrant.name; }
      const badge = r.car.tires ? tireBadge(r.car.tires.kind) : '';
      if (tire.innerHTML !== badge) tire.innerHTML = badge;
      gap.textContent = r.inPit ? 'In pits' : this.gapOf(race, r, k) + (r.penalty ? ` +${r.penalty}s` : '');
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

  showResults(race: Race, me: Racer, next: string): void {
    const [winner] = race.order;
    const fastest = race.racers.reduce<Racer | null>((a, b) => (b.bestLap !== null && (a === null || b.bestLap < a.bestLap!) ? b : a), null);
    const rows = race.order.map((r, k) => {
      const moved = r.gridSlot + 1 - r.position;
      const time = r.finish === null ? 'Still racing' : r.lapsDown > 0 ? `+${r.lapsDown} lap${r.lapsDown > 1 ? 's' : ''}` : k === 0 ? lapText(r.result!) : gapText(r.result! - winner.result!);
      const used = [r.stops[0]?.from ?? r.car.tires?.kind, ...r.stops.map((s) => s.to)].map((t) => (t ? tireBadge(t) : '')).join('');
      return `<tr class="${r === me ? 'you' : ''}"><td>${k + 1}</td><td class="tower-team">${swatch(r)}</td><td>${r.entrant.name}<small>${r.entrant.style}</small></td>
        <td>${moved > 0 ? `▲${moved}` : moved < 0 ? `▼${-moved}` : '–'}</td><td>${time}${r.penalty ? `<small>with ${r.penalty} s penalty</small>` : ''}</td><td>${used}</td><td class="${r === fastest ? 'fastest' : ''}">${r.bestLap === null ? '–' : lapText(r.bestLap)}</td></tr>`;
    });
    this.results.hidden = false;
    this.results.innerHTML = `<h1>${me.finish === null ? 'Race over' : `You finished ${placeText(me.position)}`}</h1>
      <table><thead><tr><th></th><th></th><th>Driver</th><th title="Places won or lost since the start">Places</th><th>Time</th><th>Tires</th><th>Best lap</th></tr></thead><tbody>${rows.join('')}</tbody></table>
      <p><kbd>Enter</kbd> ${next} <kbd>Y</kbd> Watch the replay</p>`;
  }
}
