/** A season: one weekend on each track, points for the first ten, and a trophy at the end. */
import { randomFrom } from '../track/forest';
import { TRACKS } from '../tracks';
import { FIELD, PLAYER, type Entrant } from './entrants';
import type { Race } from './race';
import { WEATHER_KINDS, type WeatherKind } from './weather';

export const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
export const SEASON_FIELD: Entrant[] = [PLAYER, ...FIELD];
const KEY = 'f1-racing.season.v1';

export interface Round { track: string; weather: WeatherKind; seed: number }
/** Driver codes, winner first, and who set the fastest lap. */
export interface RoundResult { order: string[]; fastest: string | null; pole: string | null }

export interface Season {
  level: string;
  laps: number;
  rounds: Round[];
  results: RoundResult[];
  /** Grid for the next race, once qualifying is done. */
  grid: string[] | null;
}

/** Rain chance written on the calendar. A shower in "mixed" weather may still stay away. */
export const RAIN_CHANCE: Record<WeatherKind, string> = { dry: 'Dry', mixed: 'Showers likely', wet: 'Rain' };

export const entrantByCode = (code: string): Entrant => SEASON_FIELD.find((e) => e.code === code) ?? PLAYER;

export function newSeason(level: string, laps: number, seed: number): Season {
  const random = randomFrom(seed);
  // At least one round is dry and at most one starts in the rain, so every season has variety.
  const kinds: WeatherKind[] = ['dry', random() < 0.75 ? 'mixed' : 'dry', random() < 0.4 ? 'wet' : random() < 0.5 ? 'mixed' : 'dry'];
  const rounds = TRACKS.map((t) => ({ track: t.id, weather: kinds.splice(Math.floor(random() * kinds.length), 1)[0], seed: 1 + Math.floor(random() * 1e6) }));
  return { level, laps, rounds, results: [], grid: null };
}

export const seasonOver = (s: Season) => s.results.length >= s.rounds.length;
export const nextRound = (s: Season): Round | null => s.rounds[s.results.length] ?? null;

export function resultOf(race: Race): RoundResult {
  const fastest = race.racers.reduce<Race['racers'][number] | null>((a, b) => (b.bestLap !== null && (!a || b.bestLap < a.bestLap!) ? b : a), null);
  return { order: race.order.map((r) => r.entrant.code), fastest: fastest?.entrant.code ?? null, pole: race.setup.grid[0]?.code ?? null };
}

export interface Standing { entrant: Entrant; points: number; wins: number; podiums: number; finishes: number[]; position: number }

/** Most points first. Equal points go to whoever has more wins, then more second places, and so on. */
export function standings(s: Season): Standing[] {
  const table = SEASON_FIELD.map((entrant) => {
    const finishes = s.results.map((r) => r.order.indexOf(entrant.code) + 1);
    return {
      entrant, finishes, points: finishes.reduce((sum, p) => sum + (POINTS[p - 1] ?? 0), 0),
      wins: finishes.filter((p) => p === 1).length, podiums: finishes.filter((p) => p >= 1 && p <= 3).length, position: 0,
    };
  });
  const count = (row: { finishes: number[] }, place: number) => row.finishes.filter((p) => p === place).length;
  table.sort((a, b) => {
    if (a.points !== b.points) return b.points - a.points;
    for (let place = 1; place <= SEASON_FIELD.length; place++) if (count(a, place) !== count(b, place)) return count(b, place) - count(a, place);
    return a.entrant.traits.pace - b.entrant.traits.pace;
  });
  table.forEach((row, k) => { row.position = k + 1; });
  return table;
}

export function loadSeason(store: Storage): Season | null {
  try {
    const s = JSON.parse(store.getItem(KEY) ?? 'null') as Season | null;
    const known = (code: string) => SEASON_FIELD.some((e) => e.code === code);
    const ok = s && typeof s.level === 'string' && s.laps > 0 && Array.isArray(s.results) && s.rounds?.length === TRACKS.length
      && s.rounds.every((r) => TRACKS.some((t) => t.id === r.track) && WEATHER_KINDS.includes(r.weather) && Number.isFinite(r.seed))
      && s.results.every((r) => r.order.length === SEASON_FIELD.length && r.order.every(known))
      && (s.grid === null || (s.grid.length === SEASON_FIELD.length && s.grid.every(known)));
    return ok ? s : null;
  } catch {
    return null;
  }
}

export function saveSeason(store: Storage, s: Season | null): boolean {
  try {
    if (s) store.setItem(KEY, JSON.stringify(s));
    else store.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}
