/** The field. Every team and driver is made up. */

export interface Team {
  name: string;
  main: number;
  accent: number;
}

/** What makes one driver different from another. The car is always the same. */
export interface Traits {
  /** Share of grip given up compared with the best driver at this level. */
  pace: number;
  /** How keen to try a pass: 0 waits for a sure one, 1 goes for any gap. */
  attack: number;
  /** How hard to move over to protect the inside. */
  defend: number;
  /** Room left beside another car, m. */
  space: number;
  /** Chance of braking late at a corner. */
  mistakes: number;
  /** Confidence lost in the rain, as a share of grip. */
  rain: number;
}

export interface Entrant {
  name: string;
  code: string;
  number: number;
  team: Team;
  style: string;
  traits: Traits;
}

const TEAMS = {
  nightjar: { name: 'Nightjar', main: 0x43209c, accent: 0xd4ff3a },
  copperline: { name: 'Copperline', main: 0xb4481c, accent: 0xf7e7d3 },
  halcyon: { name: 'Halcyon', main: 0x0f7f8c, accent: 0xffffff },
  tidewater: { name: 'Tidewater', main: 0x14409c, accent: 0xffb31f },
  emberoak: { name: 'Emberoak', main: 0x7d1026, accent: 0xe9b95a },
  northlight: { name: 'Northlight', main: 0xe6e8ea, accent: 0xe0252b },
} satisfies Record<string, Team>;

const STYLES = {
  attacker: { attack: 1, defend: 0.5, space: 0.45, mistakes: 0.02, rain: 0.035 },
  careful: { attack: 0.35, defend: 0.3, space: 0.8, mistakes: 0.004, rain: 0.03 },
  rain: { attack: 0.55, defend: 0.5, space: 0.6, mistakes: 0.012, rain: 0 },
  defender: { attack: 0.4, defend: 1, space: 0.5, mistakes: 0.01, rain: 0.03 },
  wild: { attack: 0.9, defend: 0.6, space: 0.45, mistakes: 0.05, rain: 0.045 },
};
const STYLE_NAMES = { attacker: 'Attacker', careful: 'Careful', rain: 'Rain expert', defender: 'Defender', wild: 'Wild card' };

const driver = (name: string, code: string, number: number, team: keyof typeof TEAMS, style: keyof typeof STYLES, pace: number): Entrant =>
  ({ name, code, number, team: TEAMS[team], style: STYLE_NAMES[style], traits: { ...STYLES[style], pace } });

/** The player's seat, also used when an AI drives in the player's place. */
export const PLAYER: Entrant = { ...driver('You', 'YOU', 27, 'nightjar', 'attacker', 0.005), style: '' };

/** In the order they join: a race with 4 cars takes the first 3 of these and the player. */
export const FIELD: Entrant[] = [
  driver('Otto Hale', 'HAL', 8, 'copperline', 'attacker', 0.004),
  driver('Noa Harrow', 'HAR', 61, 'northlight', 'rain', 0.016),
  driver('Bram Osei', 'OSE', 14, 'halcyon', 'defender', 0.01),
  driver('Caleb Marsh', 'MAR', 73, 'northlight', 'wild', 0),
  driver('Ines Moravec', 'MOR', 9, 'copperline', 'careful', 0.013),
  driver('Kai Solano', 'SOL', 32, 'tidewater', 'attacker', 0.012),
  driver('Lena Tarrow', 'TAR', 15, 'halcyon', 'careful', 0.008),
  driver('Viktor Aldane', 'ALD', 48, 'emberoak', 'wild', 0.006),
  driver('Sofia Dunmore', 'DUN', 33, 'tidewater', 'rain', 0.018),
  driver('Priya Stroud', 'STR', 49, 'emberoak', 'defender', 0.02),
  driver('Wren Castell', 'CAS', 28, 'nightjar', 'attacker', 0.015),
];
