import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../src/config';
import { newPoint } from '../src/sim/ground';
import { buildTrack } from '../src/track/build';
import { Land, landGrid, plantTrees } from '../src/track/forest';
import { TrackGround } from '../src/track/ground';
import { pinewood } from '../src/tracks/pinewood';
import { gapText, lapText } from '../src/ui/timing';

const track = buildTrack(pinewood);
const ground = new TrackGround(track);
const land = new Land(track);

describe('land and trees', () => {
  it('never comes up through the road or the grass beside it', () => {
    const cell = 7;
    const { nx, heights } = landGrid(land, cell);
    const point = newPoint();
    const c = defaultConfig();
    let closest = Infinity;
    let where = '';
    for (let i = 0; i < track.count; i += 2) {
      for (let f = -1; f <= 1; f += 0.2) {
        const side = f * (f > 0 ? track.wall[0][i] : track.wall[1][i]);
        const x = track.x[i] - Math.sin(track.heading[i]) * side;
        const y = track.y[i] + Math.cos(track.heading[i]) * side;
        ground.sample(x, y, i, c, point);
        const gx = (x - land.bounds.x0) / cell;
        const gy = (y - land.bounds.y0) / cell;
        const [ix, iy] = [Math.floor(gx), Math.floor(gy)];
        const [fx, fy] = [gx - ix, gy - iy];
        const at = (a: number, b: number) => heights[(iy + b) * (nx + 1) + ix + a];
        // The same two triangles that are drawn.
        const h = fx + fy < 1 ? at(0, 0) + fx * (at(1, 0) - at(0, 0)) + fy * (at(0, 1) - at(0, 0))
          : at(1, 1) + (1 - fx) * (at(0, 1) - at(1, 1)) + (1 - fy) * (at(1, 0) - at(1, 1));
        if (point.height - h < closest) { closest = point.height - h; where = `${i} m, ${side.toFixed(1)} m to the side`; }
      }
    }
    expect(closest, where).toBeGreaterThan(0.05);
  });

  it('keeps every tree behind the walls, and plants the same forest every time', () => {
    const trees = plantTrees(land, track.seed);
    expect(trees.length).toBeGreaterThan(5000);
    // Measured directly against every piece of wall, not with the land's own shortcut.
    const near = trees.filter((t) => land.at(t.x, t.y).clear < 60);
    let closest = Infinity;
    for (let i = 0; i < track.count; i++) {
      const cos = Math.cos(track.heading[i]);
      const sin = Math.sin(track.heading[i]);
      for (const t of near) {
        const dx = t.x - track.x[i];
        const dy = t.y - track.y[i];
        if (Math.abs(dx * cos + dy * sin) > 0.6) continue;
        const side = -dx * sin + dy * cos;
        if (Math.abs(side) < 60) closest = Math.min(closest, Math.abs(side) - track.wall[side > 0 ? 0 : 1][i]);
      }
    }
    expect(closest).toBeGreaterThan(3);
    expect(JSON.stringify(plantTrees(land, track.seed)) === JSON.stringify(trees)).toBe(true);
  });
});

describe('time text', () => {
  it('reads like a lap time', () => {
    expect(lapText(66.8414)).toBe('1:06.841');
    expect(lapText(59.9996)).toBe('1:00.000');
    expect(gapText(-0.25)).toBe('−0.250');
    expect(gapText(1.5, 2)).toBe('+1.50');
  });
});
