/** The trained drivers that ship with the game. Made by `npm run practice`. */
import type { Track } from '../../track/build';
import type { Learned } from '../practice';
import pinewood from './pinewood.json';

const DRIVERS = [pinewood as unknown as Learned];

/** What was learned on this track, or null if the track has changed since. */
export const learnedFor = (track: Track): Learned | null => DRIVERS.find((d) => d.track === track.id && d.shape === track.shape) ?? null;
