/** The trained drivers that ship with the game. Made by `npm run practice`, and `npm run practice -- --race` for racing. */
import type { Track } from '../../track/build';
import type { Skill } from '../line';
import type { Learned } from '../practice';
import pinewood from './pinewood.json';
import pinewoodRace from './pinewood-race.json';
import pinewoodWet from './pinewood-wet.json';
import harbor from './harbor.json';
import harborRace from './harbor-race.json';
import harborWet from './harbor-wet.json';
import redstone from './redstone.json';
import redstoneRace from './redstone-race.json';
import redstoneWet from './redstone-wet.json';

const HOT_LAPS = [pinewood, harbor, redstone] as unknown as Learned[];
const RACES = [pinewoodRace, harborRace, redstoneRace] as unknown as Learned[];
const WET_RACES = [pinewoodWet, harborWet, redstoneWet] as unknown as Learned[];

const find = (all: Learned[], track: Track) => all.find((d) => d.track === track.id && d.shape === track.shape) ?? null;

/** What was learned on this track, or null if the track has changed since. */
export const learnedFor = (track: Track): Learned | null => find(HOT_LAPS, track);

/** The driver that learned to keep every wheel on the road, for racing. */
export const raceSkillFor = (track: Track): Skill | null => find(RACES, track)?.snapshots.at(-1)?.skill ?? null;

/** The same, learned on a soaked road with wet tires. */
export const wetSkillFor = (track: Track): Skill | null => find(WET_RACES, track)?.snapshots.at(-1)?.skill ?? null;
