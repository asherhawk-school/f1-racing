/** Remembers where every car was, 30 times a second, so a drive can be watched again. No graphics in here. */
import type { Config } from '../config';
import { WHEELS, type CarState } from '../sim/car';
import type { SurfaceKind } from '../sim/ground';
import { lerp, wrapAngle } from '../sim/math';
import { COMPOUNDS, freshTires } from '../sim/tires';
import type { Wetness } from '../sim/wetness';

/** Physics steps between pictures. */
export const EVERY = 4;
const RATE = 30;
/** Numbers kept per car and picture. */
const SIZE = 16;
/** Pictures per block of memory: 20 seconds. */
const BLOCK = RATE * 20;
/** Longest drive kept. Older parts are dropped. */
const MOST_BLOCKS = 75;

export interface Taped { car: CarState; throttle: number; brake: number }

export interface Moment { throttle: number; brake: number }

export class Tape {
  private readonly blocks: Float32Array[] = [];
  /** Rain and other things that are the same for everyone. */
  private readonly skies: Float32Array[] = [];
  private frames = 0;
  /** The water on the road every now and then, as bytes. */
  private waters: { frame: number; water: Uint8Array }[] = [];
  private shownWater: Uint8Array | null = null;
  private steps = 0;

  constructor(readonly cars: number) {}

  get seconds(): number {
    return Math.max(0, (this.frames - 1) / RATE);
  }

  /** Call every physics step. */
  record(cars: readonly Taped[], rain: number, wet: Wetness | null = null): void {
    if (this.steps++ % EVERY !== 0) return;
    const at = this.frames;
    const block = Math.floor(at / BLOCK);
    if (!this.blocks[block]) {
      if (this.blocks.length >= MOST_BLOCKS) {
        this.blocks.shift();
        this.skies.shift();
        this.frames -= BLOCK;
        this.waters = this.waters.map((w) => ({ ...w, frame: w.frame - BLOCK })).filter((w, k, all) => w.frame >= 0 || (all[k + 1]?.frame ?? 1) > 0);
        this.steps--;
        return this.record(cars, rain, wet);
      }
      this.blocks[block] = new Float32Array(BLOCK * SIZE * this.cars);
      this.skies[block] = new Float32Array(BLOCK);
    }
    const out = this.blocks[block];
    const row = at % BLOCK;
    this.skies[block][row] = rain;
    cars.forEach(({ car, throttle, brake }, k) => {
      const j = (row * this.cars + k) * SIZE;
      const [a, b, c, d] = car.wheels;
      out[j] = car.x; out[j + 1] = car.y; out[j + 2] = car.z; out[j + 3] = car.heading;
      out[j + 4] = car.slopeX; out[j + 5] = car.slopeY; out[j + 6] = car.steerAngle; out[j + 7] = (c.spin + d.spin) / 2;
      out[j + 8] = throttle; out[j + 9] = brake; out[j + 10] = car.accelLong; out[j + 11] = car.accelSide;
      out[j + 12] = a.surface + 8 * b.surface + 64 * c.surface + 512 * d.surface;
      out[j + 13] = car.gear + 1 + 16 * (car.tires ? COMPOUNDS.indexOf(car.tires.kind) + 1 : 0);
      out[j + 14] = Math.max(a.slip, b.slip, c.slip, d.slip);
      out[j + 15] = (c.water + d.water) / 2;
    });
    if (wet && at % (RATE * 8) === 0) this.waters.push({ frame: at, water: Uint8Array.from(wet.water, (v) => Math.min(255, Math.round(v * 255))) });
    this.frames++;
  }

  rainAt(time: number): number {
    const f = Math.min(this.frames - 1, Math.max(0, Math.round(time * RATE)));
    return this.skies[Math.floor(f / BLOCK)]?.[f % BLOCK] ?? 0;
  }

  get wasWet(): boolean {
    return this.waters.length > 0;
  }

  /** Put the road's water back to how it was, to within a few seconds. */
  readWater(time: number, wet: Wetness): void {
    let best = this.waters[0];
    for (const w of this.waters) if (w.frame <= time * RATE) best = w;
    if (best.water === this.shownWater) return;
    this.shownWater = best.water;
    wet.water.set(Float32Array.from(best.water, (v) => v / 255));
    wet.any = best.water.some((v) => v > 0);
    wet.version++;
  }

  /** Make `car` look the way car number k did at this time. Between two pictures it glides. */
  read(k: number, time: number, car: CarState, c: Config): Moment {
    const f = Math.min(Math.max(0, time * RATE), Math.max(0, this.frames - 1));
    const first = Math.min(Math.floor(f), Math.max(0, this.frames - 2));
    const second = Math.min(first + 1, this.frames - 1);
    const part = f - first;
    const [A, B] = [this.blocks[Math.floor(first / BLOCK)], this.blocks[Math.floor(second / BLOCK)]];
    const a = ((first % BLOCK) * this.cars + k) * SIZE;
    const b = ((second % BLOCK) * this.cars + k) * SIZE;
    // A car that was put back on the road jumps instead of gliding there.
    const t = Math.hypot(B[b] - A[a], B[b + 1] - A[a + 1]) > 6 ? Math.round(part) : part;
    const mix = (n: number) => lerp(A[a + n], B[b + n], t);
    car.x = mix(0); car.y = mix(1); car.z = mix(2);
    car.heading = A[a + 3] + wrapAngle(B[b + 3] - A[a + 3]) * t;
    const jumped = t !== part;
    car.vx = jumped ? 0 : (B[b] - A[a]) * RATE;
    car.vy = jumped ? 0 : (B[b + 1] - A[a + 1]) * RATE;
    car.yawRate = jumped ? 0 : wrapAngle(B[b + 3] - A[a + 3]) * RATE;
    car.slopeX = mix(4); car.slopeY = mix(5); car.steerAngle = mix(6);
    car.accelLong = mix(10); car.accelSide = mix(11);
    const surfaces = A[a + 12];
    const slip = mix(14);
    const water = mix(15);
    const moving = Math.hypot(car.vx, car.vy);
    for (const i of WHEELS) {
      const w = car.wheels[i];
      w.spin = i < 2 ? moving / c.tire.radius : mix(7);
      w.surface = (Math.floor(surfaces / 8 ** i) % 8) as SurfaceKind;
      w.slip = slip;
      w.load = 2500;
      w.water = water;
    }
    const packed = A[a + 13];
    car.gear = (packed % 16) - 1;
    const kind = COMPOUNDS[Math.floor(packed / 16) - 1];
    if (kind && car.tires?.kind !== kind) car.tires = freshTires(kind, c);
    return { throttle: mix(8), brake: mix(9) };
  }
}
