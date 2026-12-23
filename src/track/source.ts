/**
 * How a track is written down.
 *
 * A track is a loop of corners. Each corner is the point where two straights
 * would meet, and a radius that rounds it off. Move a point or change a radius
 * and everything else, road, curbs, gravel, walls and forest, follows.
 */
export interface CornerSource {
  name: string;
  /** Where the straights on either side would cross, in meters. x is east, y is north. */
  x: number;
  y: number;
  radius: number;
  /** Height of the road at the middle of the corner, m. */
  height: number;
  /** Tilt into the corner, degrees. */
  bank?: number;
  /** Road width through the corner, m. */
  width?: number;
  /** Distance from road to wall on the outside, m. */
  runoff?: number;
  /** Fill the outside run-off with gravel. */
  gravel?: boolean;
}

/** A spot on the straight after a corner. along: 0 = leaving that corner, 1 = reaching the next. */
export interface Spot {
  after: string;
  along: number;
}

export interface TrackSource {
  id: string;
  name: string;
  /** Usual road width, m. */
  width: number;
  /** Usual distance from road to wall, m. */
  verge: number;
  corners: CornerSource[];
  /** Extra height points between corners, for crests and dips. */
  hills: (Spot & { height: number })[];
  startLine: Spot;
  /** Where sector 1 and sector 2 end. */
  sectors: [Spot, Spot];
  /** Changes the random forest. */
  seed: number;
}
