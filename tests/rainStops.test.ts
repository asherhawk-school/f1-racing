/** A shower sends everyone to the pits on the same lap, on tires that hardly grip. Nobody may get stuck there. */
import { expect, test } from 'vitest';
import { raceSkillFor, wetSkillFor } from '../src/ai/learned';
import { defaultConfig } from '../src/config';
import { FIELD, PLAYER } from '../src/race/entrants';
import { Race } from '../src/race/race';
import { freshTires } from '../src/sim/tires';
import { buildTrack } from '../src/track/build';
import { TrackGround } from '../src/track/ground';
import { trackById } from '../src/tracks';

test.each(['pinewood', 'harbor', 'redstone'])('twelve cars on dry tires in the rain can all stop on the same lap at %s', (id) => {
  const c = defaultConfig();
  const track = buildTrack(trackById(id));
  const race = new Race(new TrackGround(track), c, { laps: 3, grid: [...FIELD, PLAYER], limit: 0.6, seed: 5, weather: 'wet', wetSkill: wetSkillFor(track) }, raceSkillFor(track)!);
  for (const r of race.racers) { r.sim.car.tires = freshTires('soft', c); r.ownCalls = true; r.call = 'wet'; }
  race.wet!.fill(0.6);
  const back = () => race.racers.every((r) => r.stops.length > 0 && !r.pit);
  while (!race.over && race.time < 300 && !back()) race.step();
  expect(race.racers).toHaveLength(12);
  expect(race.racers.filter((r) => r.stops.length !== 1 || r.pit).map((r) => r.entrant.code)).toEqual([]);
  // All at once: the last one is done well before the first could be round again.
  const done = race.racers.map((r) => r.stops[0].time);
  expect(Math.max(...done) - Math.min(...done)).toBeLessThan(0.7 * race.lapTime);
  const inPits = race.incidents.filter((i) => { const past = race.lane.past(i.along); return past > 0 && past < track.pit.span; });
  expect(inPits.filter((i) => i.kind === 'stuck')).toHaveLength(0);
});
