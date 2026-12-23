/** Keeps your best lap between visits, in the browser. */
import { defaultConfig, type Config } from './config';
import type { GhostData } from './sim/ghost';

export interface BestLap {
  time: number;
  sectors: number[];
  ghost: GhostData;
}

/** The numbers that change how fast the car can go. Camera or sound changes do not start a new record. */
const PHYSICS = ['car', 'aero', 'tire', 'surface', 'brakes'] as const;
const PREFIX = 'f1-racing.best.v1';
/** Laps with changed physics are kept apart. Only this many, so the browser's storage never fills up. */
const KEEP_TUNED = 6;

export function tuningName(c: Config): string {
  const base = defaultConfig();
  const pick = (config: Config) => JSON.stringify(PHYSICS.map((group) => config[group]));
  const text = pick(c);
  if (text === pick(base)) return 'standard';
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 33) ^ text.charCodeAt(i)) >>> 0;
  return `tuned-${hash.toString(36)}`;
}

export class Records {
  constructor(private readonly store: Storage, private readonly trackId: string, private readonly trackShape: string) {}

  private key(c: Config): string {
    return `${PREFIX}.${this.trackId}.${this.trackShape}.${tuningName(c)}`;
  }

  load(c: Config): BestLap | null {
    try {
      const saved = JSON.parse(this.store.getItem(this.key(c)) ?? 'null') as BestLap | null;
      const ok = saved && saved.time > 0 && Array.isArray(saved.sectors) && saved.ghost?.x?.length > 1 && saved.ghost.x.length === saved.ghost.progress.length;
      return ok ? saved : null;
    } catch {
      return null;
    }
  }

  /** Returns false if the browser refused to save, for example in a private window. */
  save(c: Config, lap: BestLap): boolean {
    const key = this.key(c);
    try {
      this.store.setItem(key, JSON.stringify({ ...lap, savedAt: Date.now() }));
      this.dropOldTuned(key);
      return true;
    } catch {
      return false;
    }
  }

  private dropOldTuned(justSaved: string): void {
    const tuned: { key: string; at: number }[] = [];
    for (let i = 0; i < this.store.length; i++) {
      const key = this.store.key(i)!;
      if (!key.startsWith(PREFIX) || !key.includes('.tuned-') || key === justSaved) continue;
      tuned.push({ key, at: (JSON.parse(this.store.getItem(key) ?? '{}') as { savedAt?: number }).savedAt ?? 0 });
    }
    tuned.sort((a, b) => b.at - a.at).slice(KEEP_TUNED - 1).forEach(({ key }) => this.store.removeItem(key));
  }
}
