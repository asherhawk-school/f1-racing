/**
 * Learning by practicing: make small random changes to the line and the pedals,
 * drive them, and keep what is faster without leaving the track.
 *
 * Practice goes in rounds. Every lap in a round tries its own change to the best
 * driver so far. The ones that helped are driven twice more with small
 * disturbances, to throw out flukes, and those that helped in different parts of
 * the lap are then combined. The random numbers are seeded and rounds wait for
 * all their laps, so the same settings always teach the same driver, however
 * many cores are used.
 */
import { randomFrom } from '../track/forest';
import { clamp } from '../sim/math';
import type { Track } from '../track/build';
import type { Attempt, AttemptOptions } from './attempt';
import { KINDS, MARKER_GAP, markerCount, smoothestLine, type Kind, type Skill } from './line';

export interface Snapshot { lap: number; time: number; skill: Skill }

/** What practice produces, and what ships with the game. */
export interface Learned {
  track: string;
  /** Changes when the track's layout does, so an old driver is never used on a new road. */
  shape: string;
  weather: 'dry' | 'wet';
  seed: number;
  laps: number;
  /** Practice laps so far, best lap time by then. */
  history: [number, number][];
  /** The driver as it was at different moments, the first and the last included. */
  snapshots: Snapshot[];
}

/** Drives many laps at once, on as many cores as it likes. Results come back in order. */
export type DriveAll = (jobs: { skill: Skill; options: AttemptOptions }[]) => Promise<Attempt[]>;

interface Change { center: number; width: number; parts: { kind: Kind; amount: number }[] }

/** How much of the lap one change touches, m. */
const WIDTHS = [9, 16, 28, 50, 90].map((m) => m / MARKER_GAP);

const LIMITS: Record<Kind, [number, number]> = { line: [-1, 1], corner: [0.4, 1.15], brake: [0.2, 1.15], drive: [0.1, 1.15] };
const FIRST_STEP: Record<Kind, number> = { line: 0.2, corner: 0.05, brake: 0.07, drive: 0.07 };
const SMALLEST: Record<Kind, number> = { line: 0.012, corner: 0.003, brake: 0.004, drive: 0.004 };
const tidy = (v: number) => Math.round(v * 10000) / 10000;

/** A careful beginner: the smoothest line, using this share of the grip. For racing it also stays off the edges. */
export function beginner(track: Track, care = 0.7, racing = false): Skill {
  const n = markerCount(track);
  const all = (v: number) => new Array<number>(n).fill(tidy(v));
  const narrow = Math.min(...track.half);
  const room = racing ? Math.min(0.79, (narrow - 1.13) / (narrow + 0.3)) : 0.9;
  return { line: smoothestLine(track, room).map(tidy), corner: all(care), brake: all(care * 0.9), drive: all(care * 0.6) };
}

function apply(skill: Skill, changes: Change[]): Skill {
  const out: Skill = { line: [...skill.line], corner: [...skill.corner], brake: [...skill.brake], drive: [...skill.drive] };
  const n = skill.line.length;
  for (const { center, width, parts } of changes) {
    for (const { kind, amount } of parts) {
      const [low, high] = LIMITS[kind];
      for (let k = 0; k < n; k++) {
        let away = Math.abs(k - center);
        away = Math.min(away, n - away);
        const share = width === Infinity ? 1 : Math.exp(-0.5 * (away / width) ** 2);
        if (share > 0.01) out[kind][k] = tidy(clamp(out[kind][k] + amount * share, low, high));
      }
    }
  }
  return out;
}

export interface PracticeOptions {
  track: Track;
  seed: number;
  laps: number;
  drive: DriveAll;
  /** Laps in a round. */
  round?: number;
  /** Laps between saved snapshots. */
  every?: number;
  /** Learn a line for racing: a lap only counts if no wheel ever touches grass or gravel. */
  racing?: boolean;
  /** Learn in the rain with this much water on the road, starting from what was learned in the dry. */
  wet?: { water: number; from: Skill };
  onRound?: (state: { laps: number; time: number; kept: number; off: number; step: Record<Kind, number> }) => void;
}

export async function practice({ track, seed, laps: budget, drive: send, round = 48, every = 250, racing = false, wet, onRound }: PracticeOptions): Promise<Learned> {
  const drive: DriveAll = (jobs) => send(racing || wet ? jobs.map(({ skill, options }) => ({ skill, options: { ...options, onRoad: true, water: wet?.water } })) : jobs);
  const random = randomFrom(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const n = markerCount(track);
  const step = { ...FIRST_STEP };

  let best = beginner(track, 0.7, racing);
  let [first] = await drive([{ skill: best, options: {} }]);
  if (wet) {
    // The dry line, a little more careful each time until it gets round.
    for (let care = 1; care > 0.6; care -= 0.03) {
      const all = (v: number[]) => v.map((x) => tidy(x * care));
      best = { line: wet.from.line, corner: all(wet.from.corner), brake: all(wet.from.brake), drive: all(wet.from.drive) };
      [first] = await drive([{ skill: best, options: {} }]);
      if (first.time !== null) break;
    }
  }
  if (first.time === null) throw new Error(`The beginner cannot finish a lap: ${first.why} at ${first.at.toFixed(0)} m`);
  let time = first.time;
  let splits = first.splits;
  let laps = 1;
  const history: Learned['history'] = [[1, tidy(time)]];
  const snapshots: Snapshot[] = [{ lap: 1, time: tidy(time), skill: best }];

  const invent = (): Change => {
    // Now and then, be a little braver everywhere at once.
    if (random() < 0.06) {
      const more = Math.abs(normal()) * 0.02;
      return { center: 0, width: Infinity, parts: [{ kind: 'corner', amount: more }, { kind: 'brake', amount: more }, { kind: 'drive', amount: more }] };
    }
    const kinds = new Set<Kind>();
    const pick = () => { const r = random(); return r < 0.42 ? 'line' : r < 0.66 ? 'corner' : r < 0.84 ? 'brake' : 'drive'; };
    kinds.add(pick());
    if (random() < 0.45) kinds.add(pick());
    return {
      center: random() * n,
      width: WIDTHS[Math.floor(random() * WIDTHS.length)],
      parts: [...kinds].map((kind) => ({ kind, amount: normal() * step[kind] })),
    };
  };

  while (laps < budget) {
    const changes = Array.from({ length: round }, invent);
    const tries = await drive(changes.map((change) => ({ skill: apply(best, [change]), options: { beat: splits } })));
    laps += tries.length;

    const won = tries
      .map((attempt, k) => ({ gain: attempt.time === null ? 0 : time - attempt.time, change: changes[k] }))
      .filter((w) => w.gain > 0.0005)
      .sort((a, b) => b.gain - a.gain);

    // A lap only counts as learned if it also works when things are slightly off.
    const top = won.slice(0, 12);
    const shaken = await drive(top.flatMap(({ change }) => [1, -1].map((shake) => ({ skill: apply(best, [change]), options: { shake } }))));
    laps += shaken.length;
    const sure = top.filter((_, k) => shaken[2 * k].time !== null && shaken[2 * k + 1].time !== null).map((w) => w.change);

    // Changes far enough apart do not disturb each other, so try them together.
    const together: Change[] = [];
    for (const change of sure) {
      const clear = together.every((other) => {
        const away = Math.abs(other.center - change.center);
        return Math.min(away, n - away) > 2 * (other.width + change.width) + 30 / MARKER_GAP;
      });
      if (clear) together.push(change);
    }
    if (together.length > 0) {
      // All of them, the better half, or just the best one: whichever is fastest and holds up.
      const lists = [together, together.slice(0, Math.ceil(together.length / 2)), together.slice(0, 1)].filter((l, k, all) => k === 0 || l.length < all[k - 1].length);
      const skills = lists.map((list) => apply(best, list));
      const checks = await drive(skills.flatMap((skill) => [0, 1, -1].map((shake) => ({ skill, options: { shake } }))));
      laps += checks.length;
      skills.forEach((skill, k) => {
        const [real, ...off] = checks.slice(k * 3, k * 3 + 3);
        if (real.time === null || real.time >= time || off.some((o) => o.time === null)) return;
        best = skill;
        time = real.time;
        splits = real.splits;
      });
    }

    // Bigger steps while they keep working, smaller ones when they stop.
    for (const kind of KINDS) {
      const mine = changes.filter((c) => c.width !== Infinity && c.parts.some((p) => p.kind === kind));
      if (mine.length < 4) continue;
      const share = mine.filter((c) => won.some((w) => w.change === c)).length / mine.length;
      step[kind] = clamp(step[kind] * Math.exp((share - 0.2) * 0.8), SMALLEST[kind], FIRST_STEP[kind] * 2.5);
    }

    if (tidy(time) < history[history.length - 1][1]) history.push([laps, tidy(time)]);
    if (laps >= snapshots[snapshots.length - 1].lap + every || laps >= budget) snapshots.push({ lap: laps, time: tidy(time), skill: best });
    onRound?.({ laps, time, kept: together.length, off: tries.filter((t) => t.why === 'track limits' || t.why === 'wall').length, step });
  }
  if (history[history.length - 1][0] < laps) history.push([laps, tidy(time)]);
  return { track: track.id, shape: track.shape, weather: wet ? 'wet' : 'dry', seed, laps, history, snapshots };
}
