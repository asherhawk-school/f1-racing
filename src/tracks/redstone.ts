import type { TrackSource } from '../track/source';

/**
 * Redstone: a fast desert track with long straights, driven clockwise.
 *
 * Flat out past the pits, hard on the brakes for Canyon Gate, through two fast
 * sweeps to the hairpin under the mesa, then the longest straight there is.
 */
export const redstone: TrackSource = {
  id: 'redstone',
  name: 'Redstone',
  theme: 'desert',
  about: 'Fast desert road with long straights',
  width: 15,
  verge: 12,
  corners: [
    { name: 'Canyon Gate', x: 700, y: 0, radius: 48, height: 12, runoff: 34, gravel: true, bank: 3 },
    { name: 'Switchblade', x: 640, y: -280, radius: 85, height: 6, runoff: 20 },
    { name: 'Rattle', x: 850, y: -520, radius: 135, height: 2, runoff: 24 },
    { name: 'Mesa', x: 720, y: -880, radius: 32, height: 16, width: 16, runoff: 30, gravel: true, bank: 4 },
    { name: 'Long Haul', x: 120, y: -640, radius: 420, height: 30, runoff: 14 },
    { name: 'Dust Bowl', x: -500, y: -690, radius: 95, height: 22, runoff: 26, gravel: true, bank: 3 },
    { name: 'Arroyo', x: -590, y: -420, radius: 72, height: 13, runoff: 20 },
    { name: 'Vulture', x: -860, y: -350, radius: 80, height: 8, runoff: 22, gravel: true },
    { name: 'Sundown', x: -800, y: 0, radius: 70, height: 9, runoff: 24, bank: 4 },
  ],
  hills: [
    { after: 'Mesa', along: 0.5, height: 25 },
    { after: 'Sundown', along: 0.5, height: 10 },
  ],
  startLine: { after: 'Sundown', along: 0.3 },
  rough: 0.66,
  warm: 0.9,
  pit: { after: 'Sundown', from: 90, to: 720, side: 'right' },
  sectors: [{ after: 'Rattle', along: 0.6 }, { after: 'Dust Bowl', along: 0.3 }],
  seed: 33,
};
