/** Which screen to show, kept in the address so a reload comes back to it: #race/harbor */
import { TRACKS, trackById } from './tracks';
import type { TrackSource } from './track/source';

export const SCREENS = ['menu', 'laps', 'race', 'weekend', 'qualifying', 'round', 'learn', 'pad'] as const;
export type Screen = (typeof SCREENS)[number];

export function readRoute(hash: string): { screen: Screen; track: TrackSource } {
  const [name, track = ''] = hash.replace(/^#/, '').split('/');
  const screen = SCREENS.find((s) => s === name) ?? 'menu';
  return { screen, track: trackById(track) };
}

export const routeTo = (screen: Screen, track = TRACKS[0].id): string => (screen === 'menu' ? '' : screen === 'pad' || screen === 'weekend' ? screen : `${screen}/${track}`);

/** Every screen starts from a clean page. */
export function go(screen: Screen, track?: string): void {
  location.hash = routeTo(screen, track);
  location.reload();
}
