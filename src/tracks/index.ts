/** Every track, in the order of the championship. */
import type { TrackSource } from '../track/source';
import { harbor } from './harbor';
import { pinewood } from './pinewood';
import { redstone } from './redstone';

export const TRACKS: TrackSource[] = [pinewood, harbor, redstone];

export const trackById = (id: string | null): TrackSource => TRACKS.find((t) => t.id === id) ?? pinewood;
