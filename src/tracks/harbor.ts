import type { TrackSource } from '../track/source';

/**
 * Harbor Street: a tight city track between walls, driven counterclockwise.
 *
 * Along the quay, up through the customs yard to the clock tower, a flick
 * through the Arcade, out to the hairpin at the lighthouse, and back down the
 * steps to the ferry landing.
 */
export const harbor: TrackSource = {
  id: 'harbor',
  name: 'Harbor Street',
  theme: 'city',
  about: 'Tight city streets between walls',
  width: 11.5,
  verge: 2.2,
  corners: [
    { name: 'Quayside', x: 520, y: 0, radius: 30, height: 2, width: 13, runoff: 7, bank: 1 },
    { name: 'Customs House', x: 535, y: 170, radius: 24, height: 5, runoff: 4, bank: 1 },
    { name: 'Fishmarket', x: 395, y: 178, radius: 24, height: 7, runoff: 4, bank: 0 },
    { name: 'Clock Tower', x: 385, y: 345, radius: 27, height: 13, runoff: 5, bank: 1 },
    { name: 'Arcade 1', x: 238, y: 335, radius: 38, height: 15, runoff: 3.5, bank: 0 },
    { name: 'Arcade 2', x: 190, y: 378, radius: 38, height: 15, runoff: 3.5, bank: 0 },
    { name: 'Tram Depot', x: 50, y: 372, radius: 26, height: 17, runoff: 4, bank: 0 },
    { name: 'Old Town', x: 40, y: 490, radius: 27, height: 19, runoff: 4, bank: 1 },
    { name: 'Lighthouse', x: -165, y: 520, radius: 19, height: 16, width: 14, runoff: 6, bank: 2 },
    { name: 'Steps', x: -62, y: 310, radius: 26, height: 11, runoff: 5, bank: 0 },
    { name: 'Ferry', x: -250, y: 265, radius: 34, height: 6, runoff: 5, bank: 1 },
    { name: 'Breakwater', x: -285, y: 0, radius: 32, height: 2, width: 13, runoff: 6, bank: 1 },
  ],
  hills: [{ after: 'Breakwater', along: 0.4, height: 2 }],
  startLine: { after: 'Breakwater', along: 0.4 },
  rough: 1.95,
  warm: 1.5,
  pit: { after: 'Breakwater', from: 40, to: 590, side: 'left' },
  sectors: [{ after: 'Arcade 2', along: 0.4 }, { after: 'Lighthouse', along: 0.5 }],
  seed: 21,
};
