/**
 * Rain during a race, and a forecast of it.
 *
 * Possible showers are drawn at the start, each with a chance. Whether each one
 * really comes is decided by that same chance, so the forecast is honest: 70%
 * means it rains 7 times out of 10, and stays away the other 3.
 */
import { clamp } from '../sim/math';
import { randomFrom } from '../track/forest';

export const WEATHER_KINDS = ['dry', 'mixed', 'wet'] as const;
export type WeatherKind = (typeof WEATHER_KINDS)[number];

interface Shower { from: number; to: number; peak: number; chance: number; comes: boolean }

export interface Outlook {
  /** Chance of rain, 0 to 1. */
  chance: number;
  /** How hard, if it comes. */
  strength: 'light' | 'steady' | 'heavy';
}

const smooth = (t: number) => { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); };
const strengthOf = (peak: number): Outlook['strength'] => (peak < 0.4 ? 'light' : peak < 0.7 ? 'steady' : 'heavy');

export class Weather {
  readonly showers: Shower[] = [];

  /** `seconds`: about how long the race takes. */
  constructor(readonly kind: WeatherKind, readonly seconds: number, seed: number) {
    const random = randomFrom(seed * 31 + 17);
    const add = (from: number, length: number, peak: number, chance: number, comes = random() < chance) =>
      this.showers.push({ from, to: from + length, peak, chance, comes });
    if (kind === 'mixed') {
      // One likely shower somewhere in the middle, and perhaps another.
      add(seconds * (0.12 + 0.4 * random()), seconds * (0.22 + 0.25 * random()), 0.3 + 0.65 * random(), 0.6 + 0.35 * random());
      add(seconds * (0.62 + 0.25 * random()), seconds * (0.2 + 0.2 * random()), 0.25 + 0.6 * random(), 0.15 + 0.5 * random());
    } else if (kind === 'wet') {
      // Raining from the start. It may stop, and it may come back.
      add(-600, 600 + seconds * (0.3 + 0.6 * random()), 0.5 + 0.5 * random(), 1);
      add(seconds * (0.7 + 0.2 * random()), seconds * 0.4, 0.3 + 0.6 * random(), 0.2 + 0.4 * random());
    }
  }

  /** How hard it rains, 0 to 1. */
  rain(time: number): number {
    let most = 0;
    for (const s of this.showers) {
      if (!s.comes) continue;
      const build = Math.min(25, (s.to - s.from) / 3);
      most = Math.max(most, s.peak * smooth((time - s.from) / build) * smooth((s.to - time) / build));
    }
    return most;
  }

  /** What the team expects between two moments, asked at `now`. Clouds that are nearly here are easier to judge. */
  outlook(now: number, from: number, to: number): Outlook {
    let stays = 1;
    let peak = 0;
    for (const s of this.showers) {
      if (s.to < from || s.from > to) continue;
      const near = clamp(1 - (s.from - now) / 40, 0, 1);
      const chance = s.chance + ((s.comes ? 1 : 0) - s.chance) * near;
      stays *= 1 - chance;
      if (chance > 0.05) peak = Math.max(peak, s.peak);
    }
    return { chance: Math.round((1 - stays) * 20) / 20, strength: strengthOf(peak) };
  }
}
