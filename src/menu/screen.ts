/** The main menu, over a live race. */
import { loadSeason, seasonOver } from '../race/championship';
import { Records } from '../records';
import { defaultConfig } from '../config';
import { Backdrop } from '../render/backdrop';
import { go, readRoute, type Screen } from '../route';
import { HELP_SETS, helpSetName, saveSettings, settings } from '../settings';
import { buildTrack } from '../track/build';
import { TRACKS, trackById } from '../tracks';
import { SettingsPanel } from '../ui/settingsPanel';
import { lapText, make } from '../ui/timing';

const ui = document.querySelector<HTMLElement>('#ui')!;
const root = make('menu', ui, 'nav');
root.setAttribute('aria-label', 'Main menu');
make('', root, 'h1').textContent = 'F1 racing';

const season = loadSeason(localStorage);
const config = defaultConfig();
let track = readRoute(location.hash).track.id;
let settingsCard: SettingsPanel | null = null;
/** Building a track takes a moment, so its best time is worked out once. */
const best = new Map<string, number | null>();
const bestOn = (id: string): number | null => {
  if (!best.has(id)) { const t = buildTrack(trackById(id)); best.set(id, new Records(localStorage, id, t.shape).load(config)?.time ?? null); }
  return best.get(id)!;
};

const items = make('menu-items', root);
const item = (label: string, note: string, run: () => void) => {
  const b = make('', items, 'button') as HTMLButtonElement;
  b.type = 'button';
  make('', b, 'b').textContent = label;
  const small = make('', b, 'small');
  small.textContent = note;
  b.addEventListener('click', run);
  return small;
};
const visit = (screen: Screen) => () => go(screen, track);
const round = season && !seasonOver(season) ? season.results.length + 1 : 0;
item('Championship', round ? `Round ${round} of ${season!.rounds.length}, ${trackById(season!.rounds[round - 1].track).name}` : season ? 'See who won, or start again' : `${TRACKS.length} tracks, 12 cars, one trophy`, visit('weekend'));
item('Single race', 'Choose the weather, laps and rivals', visit('race'));
const lapNote = item('Hot laps', '', visit('laps'));
item('Watch the AI learn', 'Its first lap next to a practiced one', visit('learn'));
item('Test pad', 'An empty parking lot to slide around', visit('pad'));
item('Settings', 'Driving help, controls, picture and sound', () => openSettings());

/** A row where one is picked. */
function row(title: string, options: string[], now: () => string, pick: (name: string) => void): () => void {
  const box = make('menu-pick', root, 'fieldset');
  make('', box, 'legend').textContent = title;
  const line = make('pick-row', box);
  const buttons = options.map((name) => {
    const b = make('', line, 'button') as HTMLButtonElement;
    b.type = 'button';
    b.textContent = name;
    b.addEventListener('click', () => { pick(name); show(); b.blur(); });
    return b;
  });
  const show = () => buttons.forEach((b, k) => b.setAttribute('aria-pressed', String(options[k] === now())));
  show();
  return show;
}

const showTrack = () => {
  const time = bestOn(track);
  lapNote.textContent = time ? `Beat your ${lapText(time)}` : 'Alone against the clock and your own ghost';
};
row('Track', TRACKS.map((t) => t.name), () => trackById(track).name, (name) => { track = TRACKS.find((t) => t.name === name)!.id; showTrack(); });
const showHelp = row('Driving help', Object.keys(HELP_SETS), () => helpSetName(settings.help) ?? '', (name) => { Object.assign(settings.help, HELP_SETS[name as keyof typeof HELP_SETS]); saveSettings(); });
showTrack();

function openSettings(): void {
  if (settingsCard) return;
  root.hidden = true;
  settingsCard = new SettingsPanel(ui, () => { settingsCard = null; root.hidden = false; showHelp(); });
}

window.addEventListener('keydown', (e) => {
  if (settingsCard || (e.code !== 'ArrowDown' && e.code !== 'ArrowUp')) return;
  const all = [...root.querySelectorAll<HTMLButtonElement>('.menu-items button')];
  const at = all.indexOf(document.activeElement as HTMLButtonElement);
  all[(at + (e.code === 'ArrowDown' ? 1 : all.length - 1) + (at < 0 && e.code === 'ArrowUp' ? 1 : 0)) % all.length].focus();
  e.preventDefault();
});

// The menu can be used at once. The picture behind it follows a moment later.
setTimeout(() => {
  const backdrop = new Backdrop(document.querySelector<HTMLCanvasElement>('#view')!, trackById(track), 6, 1 + Math.floor(performance.now()) % 997, undefined, root.offsetWidth);
  if (import.meta.env.DEV) Object.assign(window, { menu: { backdrop } });
}, 30);
