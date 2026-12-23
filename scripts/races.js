/**
 * Runs races with no graphics, on several cores, and reports crashes and passes.
 *
 *   npm run races
 *   npm run races -- --track harbor --weather mixed
 *   npm run races -- --races 20 --cars 12 --laps 5 --level 3 --details
 *   npm run races -- --set traffic.dragCut=0.5,traffic.downforceCut=0.2
 */
import { availableParallelism, setPriority } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { LEVELS } from '../src/ai/driver';
import { raceSkillFor, wetSkillFor } from '../src/ai/learned';
import { defaultConfig } from '../src/config';
import { runRace } from '../src/race/report';
import { buildTrack } from '../src/track/build';
import { TrackGround } from '../src/track/ground';
import { TIRE_LETTERS } from '../src/sim/tires';
import { trackById } from '../src/tracks';

const text = (value) => ({ type: 'string', default: value });
const { values } = parseArgs({ options: { track: text('pinewood'), weather: text('dry'), races: text('20'), cars: text('12'), laps: text('5'), level: text('3'), seed: text('1'), cores: { type: 'string' }, set: text(''), details: { type: 'boolean', default: false } } });
const track = buildTrack(trackById(values.track));

if (!isMainThread) {
  const ground = new TrackGround(track);
  const skill = raceSkillFor(track);
  parentPort.on('message', (job) => {
    const config = defaultConfig();
    for (const [name, value] of job.set) { const [group, key] = name.split('.'); config[group][key] = Number(value); }
    parentPort.postMessage(runRace(ground, skill, config, { ...job, wetSkill: wetSkillFor(track) }));
  });
} else {
  setPriority(10);
  const cores = Number(values.cores ?? Math.max(1, availableParallelism() - 2));
  const jobs = Array.from({ length: Number(values.races) }, (_, k) => ({ seed: Number(values.seed) + k, cars: Number(values.cars), weather: values.weather, laps: Number(values.laps), limit: LEVELS[Number(values.level) - 1], set: values.set.split(',').filter(Boolean).map((x) => x.split('=')) }));
  const reports = [];
  const started = Date.now();
  await Promise.all(Array.from({ length: Math.min(cores, jobs.length) }, async () => {
    const worker = new Worker(fileURLToPath(import.meta.url), { argv: process.argv.slice(2) });
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      reports.push(await new Promise((resolve, reject) => { worker.once('message', resolve); worker.once('error', reject); worker.postMessage(job); }));
    }
    await worker.terminate();
  }));
  reports.sort((a, b) => a.seed - b.seed);
  const total = (f) => reports.reduce((sum, r) => sum + f(r), 0);
  for (const r of reports) {
    const last = r.results.at(-1);
    const spread = last.time === null ? 'someone never finished' : `${(last.time - r.results[0].time).toFixed(1)} s first to last`;
    console.log(`race ${String(r.seed).padStart(2)}  won by ${r.winner} from ${String(r.results[0].grid).padStart(2)}  big crashes ${r.bigCrashes.length}  touches ${String(r.touches).padStart(2)}  passes ${String(r.passes).padStart(2)} (${r.latePasses} after lap 1)  best lap ${Math.min(...r.results.map((x) => x.best ?? 999)).toFixed(2)}  ${spread}`);
    if (values.details) for (const x of r.results) console.log(`        ${String(x.finish).padStart(2)} ${x.code} from ${String(x.grid).padStart(2)}  ${x.time === null ? 'did not finish' : `+${(x.time - r.results[0].time).toFixed(1).padStart(5)}`}  ${TIRE_LETTERS[x.start]}${x.stops.map((s) => ` ${s.lap}→${TIRE_LETTERS[s.to]}`).join('')}${x.penalty ? `  penalty ${x.penalty} s` : ''}${x.rescues ? `  put back ${x.rescues}` : ''}`);
    if (values.details) for (const i of r.bigCrashes) console.log(`        ${i.time.toFixed(1)} s at ${i.along.toFixed(0)} m  ${i.kind} ${i.speed.toFixed(1)} m/s  ${i.who.join(' ')}`);
  }
  console.log(`${reports.length} races, ${values.cars} cars, ${values.laps} laps, level ${values.level}: ${(total((r) => r.bigCrashes.length) / reports.length).toFixed(2)} big crashes, ${(total((r) => r.touches) / reports.length).toFixed(1)} touches and ${(total((r) => r.passes) / reports.length).toFixed(1)} passes per race. After lap 1: ${(total((r) => r.latePasses) / reports.length).toFixed(1)}. Races without a pass: ${reports.filter((r) => !r.passes).length}, after lap 1: ${reports.filter((r) => !r.latePasses).length}. ${((Date.now() - started) / 1000).toFixed(0)} s`);
}
