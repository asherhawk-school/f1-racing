/**
 * Teaches a driver a track, with no graphics, on several cores at once.
 *
 *   npm run practice
 *   npm run practice -- --laps 5000 --seed 1 --cores 8
 *   npm run practice -- --track harbor
 *   npm run practice -- --race     learn a line for racing, with every wheel on the road
 *   npm run practice -- --wet      the same in heavy rain, starting from the dry race driver
 *
 * It runs at low priority, and leaves two cores free unless told otherwise.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism, setPriority } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { attemptLap } from '../src/ai/attempt';
import { raceSkillFor } from '../src/ai/learned';
import { practice } from '../src/ai/practice';
import { defaultConfig } from '../src/config';
import { buildTrack } from '../src/track/build';
import { TrackGround } from '../src/track/ground';
import { TRACKS } from '../src/tracks';

const { values } = parseArgs({ options: { track: { type: 'string', default: 'pinewood' }, laps: { type: 'string', default: '5000' }, seed: { type: 'string', default: '1' }, cores: { type: 'string' }, race: { type: 'boolean', default: false }, wet: { type: 'boolean', default: false }, from: { type: 'string' }, out: { type: 'string' } } });
/** Heavy rain, with no dry line. */
const WET_PRACTICE = 0.7;
const source = TRACKS.find((t) => t.id === values.track);
if (!source) throw new Error(`There is no track called ${values.track}. Choose from ${TRACKS.map((t) => t.id).join(', ')}`);
const track = buildTrack(source);

if (!isMainThread) {
  const ground = new TrackGround(track);
  const config = defaultConfig();
  parentPort.on('message', ({ id, job }) => parentPort.postMessage({ id, result: attemptLap(ground, job.skill, config, job.options) }));
} else {
  const out = values.out ?? `src/ai/learned/${track.id}${values.wet ? '-wet' : values.race ? '-race' : ''}.json`;
  const dry = !values.wet ? null : values.from ? JSON.parse(readFileSync(values.from, 'utf8')).snapshots.at(-1).skill : raceSkillFor(track);
  if (values.wet && !dry) throw new Error('Practice for races in the dry first: npm run practice -- --race');
  setPriority(10);
  const cores = Number(values.cores ?? Math.max(1, availableParallelism() - 2));
  const workers = Array.from({ length: cores }, () => new Worker(fileURLToPath(import.meta.url), { argv: process.argv.slice(2) }));

  /** Hand out one lap at a time, so a slow core never holds up the rest. */
  const drive = (jobs) => new Promise((resolve, reject) => {
    if (!jobs.length) return resolve([]); // a round where nothing helped
    const results = new Array(jobs.length);
    let next = 0;
    let done = 0;
    for (const worker of workers) {
      worker.removeAllListeners('message');
      worker.removeAllListeners('error');
      worker.on('error', reject);
      const give = () => { if (next < jobs.length) { worker.postMessage({ id: next, job: jobs[next] }); next++; } };
      worker.on('message', ({ id, result }) => {
        results[id] = result;
        if (++done === jobs.length) resolve(results);
        else give();
      });
      give();
    }
  });

  const started = Date.now();
  let said = 0;
  console.log(`Practicing ${track.name} on ${cores} cores`);
  const learned = await practice({
    track, seed: Number(values.seed), laps: Number(values.laps), drive, racing: values.race, wet: dry ? { water: WET_PRACTICE, from: dry } : undefined,
    onRound: ({ laps, time, off, step }) => {
      if (laps < said) return;
      said = laps + 250;
      const seconds = (Date.now() - started) / 1000;
      console.log(`lap ${String(laps).padStart(5)}  best ${time.toFixed(3)} s  crashed or off ${off}/48  steps ${Object.values(step).map((s) => s.toFixed(3)).join(' ')}  ${(laps / seconds).toFixed(1)} laps/s`);
    },
  });
  await Promise.all(workers.map((w) => w.terminate()));
  mkdirSync('src/ai/learned', { recursive: true });
  // Races only need the finished driver. The learning screen needs all of them.
  if (values.race || values.wet) learned.snapshots = learned.snapshots.slice(-1);
  writeFileSync(out, `${JSON.stringify(learned)}\n`);
  const [first, last] = [learned.history[0][1], learned.history.at(-1)[1]];
  console.log(`First clean lap ${first.toFixed(3)} s, best ${last.toFixed(3)} s, ${((1 - last / first) * 100).toFixed(1)}% faster. Saved to ${out}`);
}
