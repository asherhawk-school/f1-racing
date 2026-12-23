/** The goal of stage 6: when to change tires in the rain decides races. */
import { describe, expect, test } from 'vitest';
import { raceSkillFor, wetSkillFor } from '../src/ai/learned';
import { defaultConfig } from '../src/config';
import { FIELD } from '../src/race/entrants';
import { Race } from '../src/race/race';
import { buildTrack } from '../src/track/build';
import { TrackGround } from '../src/track/ground';
import { trackById } from '../src/tracks';

const c = defaultConfig();

/** A shower comes on lap 2 of 5 and stays. One car starts second and changes to wet tires this many laps after the road gets wet. */
function changing(late: number) {
  const track = buildTrack(trackById('pinewood'));
  const race = new Race(new TrackGround(track), c, { laps: 5, grid: FIELD.slice(0, 4), limit: 0.8, seed: 340, weather: 'mixed', wetSkill: wetSkillFor(track) }, raceSkillFor(track)!);
  const me = race.racers[1];
  me.ownCalls = true;
  let since: number | null = null;
  while (!race.over) {
    race.step();
    if (since === null && race.water > 0.12) since = race.time;
    if (!me.stops.length && !me.pit) me.call = since !== null && race.time - since >= late * race.lapTime ? 'wet' : null;
  }
  return { place: me.position, time: me.finish!, stops: me.stops.length };
}

describe('changing tires when it rains', () => {
  test('at the right moment it wins the race, and two laps late it loses it', () => {
    const [well, badly] = [changing(0), changing(2)];
    expect(well.stops).toBe(1);
    expect(badly.stops).toBe(1);
    expect(well.place).toBe(1);
    expect(badly.place).toBeGreaterThan(2);
    expect(badly.time - well.time).toBeGreaterThan(10);
  });
});
