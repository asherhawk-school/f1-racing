import type { TrackSource } from '../track/source';

/**
 * Pinewood: a hilly forest track, driven clockwise.
 *
 * Over the start line and downhill through the Ripples, four quick direction
 * changes, into the Hollow, the lowest point. Then a long climb to Crow's Nest,
 * the highest, and a fast left over the crest back to the start.
 */
export const pinewood: TrackSource = {
  id: 'pinewood',
  name: 'Pinewood',
  theme: 'forest',
  about: 'Hilly forest with quick direction changes',
  width: 13,
  verge: 8,
  corners: [
    { name: 'Sawmill', x: 440, y: 0, radius: 56, height: 38, runoff: 24, gravel: true, bank: 3 },
    { name: 'Ripple 1', x: 530, y: -190, radius: 82, height: 29, width: 12, runoff: 13 },
    { name: 'Ripple 2', x: 705, y: -232, radius: 74, height: 21, width: 12, runoff: 13 },
    { name: 'Ripple 3', x: 750, y: -400, radius: 76, height: 13, width: 12, runoff: 13 },
    { name: 'Ripple 4', x: 920, y: -448, radius: 72, height: 7, width: 12, runoff: 14 },
    { name: 'Hollow', x: 945, y: -680, radius: 30, height: 0, width: 14, runoff: 20, gravel: true, bank: 4 },
    { name: 'Long Climb', x: 565, y: -548, radius: 230, height: 17, runoff: 12 },
    { name: 'Woodpile', x: 305, y: -596, radius: 68, height: 28, runoff: 20, gravel: true },
    { name: 'Fernside', x: 170, y: -392, radius: 72, height: 37, runoff: 15 },
    { name: "Crow's Nest", x: -40, y: -345, radius: 95, height: 48, runoff: 18, gravel: true },
    { name: 'Deer Leap', x: -190, y: -185, radius: 125, height: 44, runoff: 14 },
    { name: 'Stag', x: -450, y: -128, radius: 44, height: 31, runoff: 24, gravel: true, bank: 3 },
    { name: 'Homestead', x: -438, y: 0, radius: 62, height: 30, runoff: 18, bank: 4 },
  ],
  hills: [
    { after: "Crow's Nest", along: 0.5, height: 50 },
    { after: 'Homestead', along: 0.4, height: 32 },
    { after: 'Homestead', along: 0.78, height: 40 },
  ],
  startLine: { after: 'Homestead', along: 0.38 },
  rough: 1,
  warm: 1,
  pit: { after: 'Homestead', from: 50, to: 590, side: 'right' },
  sectors: [{ after: 'Ripple 4', along: 0.35 }, { after: "Crow's Nest", along: 0.5 }],
  seed: 7,
};
