/** What the player has chosen: driving help, view, picture, sound and controls. Saved between visits. */
import type { TractionLevel } from './sim/car';

export const VIEWS = ['chase', 'cockpit', 'helmet', 'onboard'] as const;
export type View = (typeof VIEWS)[number];
export const VIEW_NAMES: Record<View, string> = { chase: 'Behind the car', cockpit: 'Cockpit', helmet: 'Inside the helmet', onboard: 'Above the engine' };

export const QUALITIES = ['auto', 'low', 'medium', 'high'] as const;
export type Quality = (typeof QUALITIES)[number];

export const ACTIONS = ['left', 'right', 'throttle', 'brake', 'gearUp', 'gearDown', 'lookBack', 'view', 'box', 'tires', 'reset'] as const;
export type Action = (typeof ACTIONS)[number];
export const ACTION_NAMES: Record<Action, string> = {
  left: 'Steer left', right: 'Steer right', throttle: 'Throttle', brake: 'Brake', gearUp: 'Gear up', gearDown: 'Gear down',
  lookBack: 'Look back', view: 'Change view', box: 'Call a pit stop', tires: 'Choose tires', reset: 'Back on the road',
};
/** Up to two keys each. */
export const USUAL_KEYS: Record<Action, string[]> = {
  left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'], throttle: ['KeyW', 'ArrowUp'], brake: ['KeyS', 'ArrowDown'],
  gearUp: ['KeyE'], gearDown: ['KeyQ'], lookBack: ['KeyF'], view: ['KeyC'], box: ['KeyB'], tires: ['KeyX'], reset: ['KeyR'],
};

export type LineHelp = 'off' | 'corners' | 'full';

export interface HelpChoice {
  traction: TractionLevel;
  /** Stops the wheels from locking. */
  brakes: boolean;
  slide: boolean;
  /** Shift by hand. */
  manual: boolean;
  /** Follows the road for you. Left and right move the car across it. */
  steer: boolean;
  /** Brakes before corners for you. */
  autoBrake: boolean;
  line: LineHelp;
  /** The crew drives the car through the pits. */
  pits: boolean;
}

export const HELP_SETS: Record<'New driver' | 'Some help' | 'No help', HelpChoice> = {
  'New driver': { traction: 2, brakes: true, slide: true, manual: false, steer: true, autoBrake: true, line: 'full', pits: true },
  'Some help': { traction: 1, brakes: true, slide: true, manual: false, steer: false, autoBrake: false, line: 'corners', pits: true },
  'No help': { traction: 0, brakes: false, slide: false, manual: true, steer: false, autoBrake: false, line: 'off', pits: false },
};

/** How one control of a steering wheel or other pad reports itself. */
export interface AxisUse { index: number; from: number; to: number }
export interface WheelSetup { id: string; steer: AxisUse; throttle: AxisUse; brake: AxisUse; up: number | null; down: number | null }

export interface Settings {
  help: HelpChoice;
  view: View;
  quality: Quality;
  units: 'km/h' | 'mph';
  volume: { all: number; engine: number; tires: number; around: number };
  /** 1 is normal. Higher turns faster. */
  steering: { keys: number; pad: number; wheel: number };
  keys: Record<Action, string[]>;
  wheel: WheelSetup | null;
  shake: number;
}

const KEY = 'f1-racing.settings.v1';
const OLD_HELP = 'f1-racing.help.v1';

export function usualSettings(): Settings {
  return {
    help: { ...HELP_SETS['Some help'] }, view: 'chase', quality: 'auto', units: 'km/h',
    volume: { all: 0.7, engine: 0.7, tires: 0.8, around: 0.7 },
    steering: { keys: 1, pad: 1, wheel: 1 }, keys: structuredClone(USUAL_KEYS), wheel: null, shake: 1,
  };
}

const number = (v: unknown, min: number, max: number, usual: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : usual);
const oneOf = <T>(v: unknown, all: readonly T[], usual: T): T => (all.includes(v as T) ? (v as T) : usual);
const flag = (v: unknown, usual: boolean) => (typeof v === 'boolean' ? v : usual);

/** Anything missing or damaged falls back to its usual value, one by one. */
export function readSettings(text: string | null, oldHelp: string | null = null): Settings {
  const out = usualSettings();
  const parse = (t: string | null): Record<string, any> => { try { const v = JSON.parse(t ?? '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
  const s = parse(text);
  const help = { ...parse(oldHelp), ...(s.help ?? {}) };
  out.help = {
    traction: oneOf(help.traction, [0, 1, 2] as const, out.help.traction), brakes: flag(help.brakes, out.help.brakes), slide: flag(help.slide, out.help.slide),
    manual: flag(help.manual, out.help.manual), steer: flag(help.steer, out.help.steer), autoBrake: flag(help.autoBrake, out.help.autoBrake), line: oneOf(help.line, ['off', 'corners', 'full'] as const, out.help.line), pits: flag(help.pits, out.help.pits),
  };
  out.view = oneOf(s.view, VIEWS, out.view);
  out.quality = oneOf(s.quality, QUALITIES, out.quality);
  out.units = oneOf(s.units, ['km/h', 'mph'] as const, out.units);
  for (const k of ['all', 'engine', 'tires', 'around'] as const) out.volume[k] = number(s.volume?.[k], 0, 1, out.volume[k]);
  for (const k of ['keys', 'pad', 'wheel'] as const) out.steering[k] = number(s.steering?.[k], 0.4, 2, 1);
  for (const a of ACTIONS) {
    const keys = s.keys?.[a];
    if (Array.isArray(keys) && keys.length && keys.every((k) => typeof k === 'string' && k)) out.keys[a] = keys.slice(0, 2);
  }
  const axis = (a: any): a is AxisUse => a && [a.index, a.from, a.to].every(Number.isFinite) && a.from !== a.to;
  if (s.wheel && typeof s.wheel.id === 'string' && axis(s.wheel.steer) && axis(s.wheel.throttle) && axis(s.wheel.brake)) out.wheel = s.wheel;
  out.shake = number(s.shake, 0, 1.5, 1);
  return out;
}

/** The settings of this visit. Everything reads this one object, and `saveSettings` tells everyone it changed. */
export const settings: Settings = typeof localStorage === 'undefined' ? usualSettings() : readSettings(localStorage.getItem(KEY), localStorage.getItem(OLD_HELP));

const listeners = new Set<() => void>();
export const onSettings = (listener: () => void): void => { listeners.add(listener); };

export function saveSettings(): void {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* a private window: the choice lasts for this visit */ }
  for (const l of listeners) l();
}

/** The name on the key: "KeyA" is A and "ArrowLeft" is ←. */
export function keyName(code: string): string {
  const arrows: Record<string, string> = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Space: 'Space', Enter: 'Enter', Escape: 'Esc', Backspace: '⌫', Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Minus: '-', Equal: '=', Backquote: '`', Backslash: '\\' };
  return arrows[code] ?? code.replace(/^Key|^Digit/, '').replace(/^Numpad/, 'Num ').replace(/(Left|Right)$/, ' $1');
}

export const helpSetName = (h: HelpChoice): string | null =>
  Object.entries(HELP_SETS).find(([, set]) => (Object.keys(set) as (keyof HelpChoice)[]).every((k) => set[k] === h[k]))?.[0] ?? null;
