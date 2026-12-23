/** The voice from the pit wall. Watches the race and says what matters, one thing at a time. */
import type { Config } from '../config';
import { TIRE_NAMES, isSlick, meanWear, window, type Compound } from '../sim/tires';
import type { Race, Racer } from './race';

export type Tone = 'info' | 'tires' | 'weather' | 'warning';
export interface Message { text: string; tone: Tone }

/** Quiet time after a message that is not urgent, s. */
const BREATH = 5;
const low = (kind: Compound) => TIRE_NAMES[kind].toLowerCase();

export class Radio {
  private readonly said = new Map<string, number>();
  private readonly waiting: (Message & { urgent: boolean })[] = [];
  private quietUntil = -Infinity;
  private seen = 0;
  private hotFor = 0;
  private last = -Infinity;
  private lap = 0;
  private wasRaining = false;
  readonly log: (Message & { time: number })[] = [];

  constructor(private readonly race: Race, private readonly me: Racer, private readonly c: Config) {
    this.wasRaining = race.rain > 0.05;
  }

  private say(key: string, text: string, tone: Tone, urgent = false, again = Infinity): void {
    const before = this.said.get(key);
    if (before !== undefined && this.race.time - before < again) return;
    this.said.set(key, this.race.time);
    const message = { text, tone, urgent };
    if (urgent) this.waiting.unshift(message);
    else if (this.waiting.length < 2) this.waiting.push(message);
  }

  /** Call a few times a second. Returns something to say now, or null. */
  update(): Message | null {
    const { race, me } = this;
    if (race.time - this.last >= 0.25) {
      const passed = Math.min(1, race.time - this.last);
      this.last = race.time;
      this.think(Number.isFinite(passed) ? passed : 0);
    }
    const next = this.waiting[0];
    if (!next || (!next.urgent && race.time < this.quietUntil) || (me.finish !== null && !next.urgent)) return null;
    this.waiting.shift();
    this.quietUntil = race.time + BREATH;
    this.log.push({ text: next.text, tone: next.tone, time: race.time });
    return next;
  }

  private think(dt: number): void {
    const { race, me, c } = this;
    const tires = me.car.tires!;
    const lapsLeft = race.setup.laps - me.lapsDone;
    const long = race.setup.laps >= 4;

    if (race.time < 0) {
      const plan = race.advice(me);
      const stop = plan?.stop ? ` Plan is to box around lap ${Math.max(1, Math.min(race.setup.laps - 1, Math.round(plan.when + 0.4)))} for ${low(plan.stop)}s.` : race.mustStop ? '' : ' No stop needed.';
      this.say('hello', `Radio check. ${TIRE_NAMES[tires.kind]} tires on, ${race.setup.laps} laps.${stop}`, 'info');
      return;
    }

    while (this.seen < race.events.length) this.hear(race.events[this.seen++]);
    if (me.finish !== null) {
      this.say('home', me.position === 1 ? 'You won! Brilliant drive!' : me.position <= 3 ? `P${me.position}. That is a podium. Great job!` : `That is P${me.position}. Good work out there.`, 'info', true);
      return;
    }

    // --- Tires ---
    const wear = meanWear(tires);
    const [, tooHot] = window(tires.kind, c);
    const heat = (tires.heat[0] + tires.heat[1] + tires.heat[2] + tires.heat[3]) / 4;
    this.hotFor = heat > tooHot + 4 ? this.hotFor + dt : 0;
    const stint = me.stops.length;
    if (!me.pit && long) {
      const best = race.advice(me);
      const soon = best?.stop && best.when < 1.1;
      if (wear > 0.95 && lapsLeft > 1 && me.call === null) this.say(`gone-${stint}-${me.lapsDone}`, soon ? `Tires are going, box ${best!.when < 0.5 ? 'this' : 'next'} lap. ${TIRE_NAMES[best!.stop!]}s are ready.` : 'Tires are going. Take care of them to the end.', 'tires');
      else if (wear > 0.72 && lapsLeft > 1) this.say(`going-${stint}`, 'Tires are starting to go. Think about a stop soon.', 'tires');
      if (this.hotFor > 6) this.say(`hot-${stint}`, 'Tires are too hot. Ease off through the corners.', 'tires', false, 90);
      const must = race.mustStop && !me.stops.length && !me.usedWet;
      if (must && lapsLeft <= 3 && me.call === null) this.say(`must-${lapsLeft}`, 'You still have to change tires. Box this lap.', 'warning', lapsLeft <= 2);
      // --- Weather decides ---
      if (best?.stop && soon && isSlick(best.stop) !== isSlick(tires.kind) && me.call === null) {
        this.say(`swap-${stint}-${me.lapsDone}`, isSlick(best.stop) ? `The line is dry enough. Box for ${low(best.stop)}s.` : `Too wet for these. Box for ${best.stop === 'wet' ? 'full wets' : 'intermediates'}.`, 'weather', true);
      }
    }
    const raining = race.rain > 0.05;
    if (raining && !this.wasRaining && race.time > 5) this.say('rain', 'It is starting to rain. Careful off the line.', 'weather', true, 60);
    if (!raining && this.wasRaining) this.say('dry', 'The rain has stopped. Look for the dry line.', 'weather', false, 60);
    this.wasRaining = raining;
    if (!raining && race.weather.kind !== 'dry') {
      const { chance, strength } = race.weather.outlook(race.time, race.time + 5, race.time + 3 * race.lapTime);
      if (chance >= 0.35) this.say(`outlook-${Math.round(chance * 4)}`, `${Math.round(chance * 100)}% chance of ${strength} rain in the next three laps.`, 'weather', false, 120);
    }

    // --- Once a lap ---
    if (me.lapsDone !== this.lap) {
      this.lap = me.lapsDone;
      if (lapsLeft === 1) this.say('last', 'Last lap. Bring it home.', 'info', true);
      else if (long) {
        const ahead = race.order[me.position - 2];
        const behind = race.order[me.position];
        const gap = ahead ? race.gapTo(me, ahead) : null;
        const back = behind ? race.gapTo(behind, me) : null;
        const who = ahead && gap !== null && gap >= 0 ? `${gap.toFixed(1)} to ${ahead.entrant.name.split(' ').at(-1)} ahead.` : behind && back !== null ? `${behind.entrant.name.split(' ').at(-1)} is ${back.toFixed(1)} behind.` : '';
        this.say(`lap-${this.lap}`, `P${me.position}, ${lapsLeft} laps to go. ${who}`, 'info');
      }
    }
  }

  private hear(event: Race['events'][number]): void {
    const { me, race } = this;
    const { who } = event;
    const name = who.entrant.name.split(' ').at(-1);
    if (who === me) {
      if (event.type === 'penalty') this.say(`penalty-${me.penalties.length}`, `${event.penalty.seconds} second penalty: ${event.penalty.reason.toLowerCase()}.`, 'warning', true);
      if (event.type === 'warning') this.say(`warning-${event.count}`, `Track limits. That is warning ${event.count} of ${this.c.rules.warnings}.`, 'warning');
      if (event.type === 'pit-in' && me.finish === null) this.say(`in-${me.stops.length}`, race.pitHelp ? 'We have the car. Sit tight.' : `Mind the limit, ${this.c.pits.limit}. Stop at your lit box.`, 'info', true);
      if (event.type === 'pit-out' && me.stops.length) this.say(`out-${me.stops.length}`, 'Good stop. The tires are cold, so build up to it.', 'tires', true);
      return;
    }
    if (event.type !== 'pit-in' || me.finish !== null || who.finish !== null) return;
    const apart = Math.abs(who.total - me.total) / Math.max(20, me.pace);
    if (Math.abs(who.position - me.position) > 2 || apart > 6) return;
    if (who.position < me.position) this.say(`ahead-${who.id}`, `${name} ahead is stopping. Push now and we can jump them.`, 'info', false, 60);
    else this.say(`behind-${who.id}`, `${name} behind is stopping. They will be quick on new tires.`, 'info', false, 60);
  }
}
