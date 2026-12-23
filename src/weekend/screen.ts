/** Between the races of a championship: calendar, standings, and what comes next. */
import * as THREE from 'three';
import { RAIN_CHANCE, SEASON_FIELD, entrantByCode, loadSeason, newSeason, nextRound, saveSeason, seasonOver, standings, type Season } from '../race/championship';
import { gridWithoutQualifying } from '../race/qualifying';
import { PLAYER } from '../race/entrants';
import { Backdrop } from '../render/backdrop';
import { go } from '../route';
import { RACE_LEVELS } from '../session/raceSession';
import { trackById } from '../tracks';
import { RACE_LAPS, paint, placeText } from '../ui/race';
import { make } from '../ui/timing';
import { Podium } from './trophy';

const ui = document.querySelector<HTMLElement>('#ui')!;
const view = document.querySelector<HTMLCanvasElement>('#view')!;
const root = make('weekend', ui, 'main');
let season = loadSeason(localStorage);
let podium: Podium | null = null;

const button = (parent: HTMLElement, text: string, run: () => void, main = false) => {
  const b = make(main ? 'go' : '', parent, 'button') as HTMLButtonElement;
  b.type = 'button';
  if (main) b.innerHTML = `<kbd>Enter</kbd> ${text}`;
  else b.textContent = text;
  b.addEventListener('click', () => { b.blur(); run(); });
  return b;
};
/** What Enter does here. */
let next: () => void = () => undefined;
window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (e.code === 'Enter' && !(document.activeElement instanceof HTMLButtonElement)) next();
  else if (e.code === 'Escape') go('menu');
});

function begin(): void {
  root.replaceChildren();
  const card = make('race-card setup', root, 'section');
  make('', card, 'h1').textContent = 'New championship';
  make('card-note', card, 'p').textContent = 'Three weekends: qualify, race, and collect points. Most points after the last race wins the trophy.';
  const picks = { level: 'Easy', laps: 12 };
  const row = <T,>(title: string, all: [string, T][], now: T, pick: (v: T) => void) => {
    const box = make('pick', card, 'fieldset');
    make('', box, 'legend').textContent = title;
    const line = make('pick-row', box);
    const buttons = all.map(([label, value]) => button(line, label, () => { pick(value); buttons.forEach((b, k) => b.setAttribute('aria-pressed', String(all[k][1] === value))); }));
    buttons.forEach((b, k) => b.setAttribute('aria-pressed', String(all[k][1] === now)));
  };
  row('How fast the others are', RACE_LEVELS.map((l) => [l.name, l.name]), picks.level, (v) => { picks.level = v; });
  row('Laps in each race. From 8 laps you need a tire change when it stays dry', RACE_LAPS.map((n) => [String(n), n]), picks.laps, (v) => { picks.laps = v; });
  next = () => {
    season = newSeason(picks.level, picks.laps, 1 + Math.floor(Math.random() * 1e9));
    saveSeason(localStorage, season);
    show(season);
  };
  button(card, 'Start the season', next, true);
  button(make('pick-row under', card), 'Main menu', () => go('menu'));
}

function show(s: Season): void {
  root.replaceChildren();
  const over = seasonOver(s);
  const table = standings(s);
  const me = table.find((r) => r.entrant === PLAYER)!;
  const card = make('race-card weekend-card', root, 'section');
  const upcoming = nextRound(s);
  const where = upcoming ? trackById(upcoming.track) : null;
  make('', card, 'h1').textContent = over ? (me.position === 1 ? 'You are the champion' : `${table[0].entrant.name} is the champion`) : `Round ${s.results.length + 1}: ${where!.name}`;
  if (over) make('card-note', card, 'p').textContent = me.position === 1 ? `The trophy is yours, with ${me.points} points.` : `You finished ${placeText(me.position)} with ${me.points} points.`;

  const calendar = make('calendar', card, 'ol');
  s.rounds.forEach((r, k) => {
    const done = s.results[k];
    const li = make(k === s.results.length ? 'now' : done ? 'done' : '', calendar, 'li');
    make('', li, 'b').textContent = trackById(r.track).name;
    make('', li, 'small').textContent = done ? `${entrantByCode(done.order[0]).name} won. You: ${placeText(done.order.indexOf('YOU') + 1)}` : `${RAIN_CHANCE[r.weather]}, ${s.laps} laps`;
  });

  const list = make('results', card);
  list.innerHTML = `<table><thead><tr><th></th><th></th><th>Driver</th><th>Points</th><th>Wins</th>${s.rounds.map((_, k) => `<th>${k + 1}</th>`).join('')}</tr></thead><tbody>${table.map((r) => `
    <tr class="${r === me ? 'you' : ''}"><td>${r.position}</td><td>${paint(r.entrant)}</td><td>${r.entrant.name}<small>${r.entrant.team.name}</small></td><td>${r.points}</td><td>${r.wins || ''}</td>${s.rounds.map((_, k) => `<td>${r.finishes[k] ? placeText(r.finishes[k]) : '–'}</td>`).join('')}</tr>`).join('')}</tbody></table>`;

  if (over) {
    next = () => { saveSeason(localStorage, null); season = null; begin(); };
    button(card, 'New championship', next, true);
  } else if (s.grid) {
    next = () => go('round', upcoming!.track);
    make('card-note', card, 'p').textContent = `You start the race ${placeText(s.grid.indexOf('YOU') + 1)}.`;
    button(card, 'To the grid', next, true);
  } else {
    next = () => go('qualifying', upcoming!.track);
    button(card, 'Qualifying', next, true);
  }
  const more = make('pick-row under', card);
  if (!over && !s.grid) {
    button(more, 'Skip it and start last', () => {
      s.grid = gridWithoutQualifying(SEASON_FIELD, PLAYER, upcoming!.seed).map((e) => e.code);
      saveSeason(localStorage, s);
      show(s);
    });
  }
  if (!over) {
    let sure = false;
    const b = button(more, 'Give up this season', () => {
      if (!sure) { sure = true; b.textContent = 'Really? Press again'; return; }
      saveSeason(localStorage, null);
      season = null;
      begin();
    });
  }
  button(more, 'Main menu', () => go('menu'));
}

if (season) show(season);
else begin();

setTimeout(() => {
  const over = season && seasonOver(season);
  const at = season && !over ? nextRound(season)!.track : season?.rounds.at(-1)!.track;
  const backdrop = new Backdrop(view, trackById(at ?? null), 0, 1, (dt) => {
    if (!podium) return false;
    podium.update(backdrop.camera, dt, window.innerWidth > 1100 ? -2.6 : 0);
    return true;
  });
  if (over) {
    // On the start line, looking back down the straight.
    const { track } = backdrop.world;
    const [x, y, z, h] = [track.x[0], track.y[0], track.z[0], track.heading[0]];
    document.body.classList.add('party');
    podium = new Podium(standings(season!).slice(0, 3).map((r) => r.entrant), new THREE.Vector3(x, z, -y), h + Math.PI / 2);
    backdrop.world.scene.add(podium.root);
  }
  if (import.meta.env.DEV) Object.assign(window, { weekend: { backdrop, get podium() { return podium; } } });
}, 30);
