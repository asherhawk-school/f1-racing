/**
 * Races other cars.
 *
 * Alone it drives the learned line at the learned speeds. With cars around, it
 * plans about two and a half seconds ahead, 12 times a second: it imagines a
 * handful of paths, works out how fast each can be driven and where the others
 * will be, and takes the one that gets furthest without touching anyone.
 *
 * Passing, following, leaving room and avoiding a spun car all come out of that
 * one choice. Like every driver it only has a wheel and two pedals.
 */
import { GRAVITY, STEP, type Config } from '../config';
import { lapGap } from '../sim/air';
import { BODY, slideAngle, speedOf, type CarState, type Controls } from '../sim/car';
import { PIT, ROAD, isLoose } from '../sim/ground';
import { DEG, clamp, wrapAngle } from '../sim/math';
import { steerForForce } from '../sim/testDriver';
import { carGrip, waterGrip, type Compound } from '../sim/tires';
import type { TrackGround } from '../track/ground';
import { pedals } from './driver';
import { makePlan, type Plan, type Skill } from './line';

/** What anyone can see of a car on the track. */
export interface Seen {
  id: number;
  car: CarState;
  along: number;
  side: number;
  /** Speed along the road and across it, m/s. */
  pace: number;
  drift: number;
  /** Behind the pit wall, out of everyone's way. */
  inPit?: boolean;
}

export interface Style {
  attack: number;
  defend: number;
  space: number;
  mistakes: number;
  /** Confidence lost on a wet road, as a share of grip. */
  rain?: number;
}

const LONG = BODY.front + BODY.rear;
const WIDE = BODY.half * 2;
/** Track samples between points of the path ahead. */
const KNOT = 5;
const KNOTS = 60;
/** The imagined future, in steps of this many seconds. */
const TICK = 0.125;
const TICKS = 20;
/** Physics steps between new plans. */
const THINK_EVERY = 10;
/** How quickly a change of lane settles, per second. */
const SETTLING = 2.6;
/** Most cars to plan around at once, nearest first. */
const CROWD = 6;
/** Wet enough for the line it learned in the rain. */
const WET_LINE = 0.3;
/** Trouble that is further off matters less, since plans change. */
const FADE = Float64Array.from({ length: TICKS }, (_, k) => Math.exp(-k * TICK * 0.55));
const SETTLE = Float64Array.from({ length: TICKS }, (_, k) => 1 - Math.exp(-(k * TICK) / 0.45));
/** Offsets from the racing line to consider, m. */
const LANES = [0, 1.4, -1.4, 2.8, -2.8, 4.2, -4.2, 5.6, -5.6, 7.5, -7.5];

/** `side` if it follows the racing line as usual, `held` if it stays in its lane instead, and how much to worry about that. */
interface Future { seen: Seen; gap: Float64Array; side: Float64Array; held: Float64Array; doubt: number; pace: Float64Array }

export class RacingDriver {
  plan: Plan;
  /** Meters left of the racing line: where the car is asked to be, and where it is heading. */
  offset = 0;
  private offsetRate = 0;
  private offsetPush = 0;
  target = 0;
  /** What it is doing, for the developer view. */
  mood: 'clear' | 'follow' | 'pass' | 'defend' = 'clear';

  private readonly n: number;
  private readonly gap: number;
  private readonly down: number;
  private readonly drag: number;
  private left: Float64Array; // furthest the middle of the car goes to each side, from the middle of the road
  private right: Float64Array;
  private readonly cap = new Float64Array(KNOTS); // speed limits along the chosen path
  private readonly trial = new Float64Array(KNOTS);
  private readonly bent = new Float64Array(KNOTS + 8);
  private capFrom = 0; // sample where `cap` starts
  private onLine = true;
  private countdown: number;
  private defended = -1; // corner where a defensive move was made. One move each.
  private slipCorner = -1; // corner where it is about to brake late
  private slipSize = 0;
  private seenCorner = -1;
  /** How closely each other car has been following the racing line, 0 to 1. Not everyone does. */
  private readonly habit = new Map<number, number>();
  private caution = 0; // braking needed now to stay behind a car whose path crosses ours, m/s2
  private waiting = 0; // seconds spent standing still
  // --- Feel for the grip, compared with ideal tires on a dry road ---
  private planned = 1; // what the plan was made for
  private tireNow = 1; // the tires: type, heat and wear
  private wetNow = 1; // the water around here
  private wetLap = 1; // the water on the whole lap
  private kind: Compound = 'soft';
  private readonly holds = new Float64Array(KNOTS + 8); // grip along the path being judged
  private skillNow: Skill;
  private lookAgain = 0;
  /** Asked for by the pit wall: a little more or less than usual. */
  effort = 1;

  constructor(private readonly ground: TrackGround, private readonly skill: Skill, private readonly c: Config, private readonly fullLimit: number,
    private readonly style: Style, private readonly random: () => number, phase = 0, private readonly wetSkill: Skill | null = null) {
    const t = ground.track;
    this.skillNow = skill;
    this.limit = fullLimit;
    this.plan = makePlan(t, skill, c, fullLimit);
    this.n = t.count;
    this.gap = t.gap;
    this.down = (0.5 * c.aero.airDensity * c.aero.downforceArea) / c.car.mass;
    this.drag = (0.5 * c.aero.airDensity * c.aero.dragArea) / c.car.mass;
    [this.left, this.right] = this.edges();
    this.countdown = phase % THINK_EVERY;
  }

  private limit: number;

  /** The learned line may lean over the edge. Everywhere else, stay just inside it. */
  private edges(): [Float64Array, Float64Array] {
    const { half } = this.ground.track;
    return [half.map((h, i) => Math.max(h - 0.9, this.plan.side[i])), half.map((h, i) => Math.min(0.9 - h, this.plan.side[i]))];
  }

  /** Notice what the tires and the road are doing, and plan the lap again when that changed enough. */
  private feel(me: Seen): void {
    const { c, ground, plan, n } = this;
    const { tires } = me.car;
    const { wet } = ground;
    this.kind = tires?.kind ?? 'soft';
    this.tireNow = tires ? carGrip(tires, 0, c) : 1;
    let water = 0;
    if (wet?.any) {
      const i = this.sample(me.along);
      let near = 0;
      for (let k = 0; k < 4; k++) near += waterGrip(this.kind, wet.at((i + k * 12) % n, me.side), c) / 4;
      this.wetNow = near;
      if (this.lookAgain-- <= 0) {
        this.lookAgain = 24;
        water = wet.mean((k) => plan.side[k]);
        this.wetLap = waterGrip(this.kind, water, c);
        const best = this.wetSkill && water > WET_LINE - (this.skillNow === this.wetSkill ? 0.08 : 0) ? this.wetSkill : this.skill;
        // Rain makes some drivers more careful than others.
        this.limit = this.fullLimit * this.effort * (1 - (this.style.rain ?? 0) * Math.min(1, water * 1.6));
        if (best !== this.skillNow) {
          this.skillNow = best;
          this.planned = 0;
        }
      }
    } else {
      this.wetNow = this.wetLap = 1;
      this.limit = this.fullLimit * this.effort;
      if (this.skillNow !== this.skill) { this.skillNow = this.skill; this.planned = 0; }
    }
    const now = this.tireNow * this.wetLap * (this.limit / this.fullLimit);
    if (Math.abs(now / (this.planned || 1e-9) - 1) < 0.012) return;
    const newLine = this.planned === 0;
    this.planned = now;
    const place = plan.side[this.sample(me.along)] + this.offset;
    this.plan = makePlan(ground.track, this.skillNow, c, this.fullLimit * now);
    if (newLine) {
      [this.left, this.right] = this.edges();
      this.offset = place - this.plan.side[this.sample(me.along)];
    }
  }

  /** Grip of these tires around here, before the share this driver dares to use. */
  private get grip(): number {
    return this.c.tire.grip * this.tireNow * this.wetNow;
  }

  /** Start from wherever the car is standing. */
  settle(me: Seen): void {
    this.offset = this.target = this.offsetNow(me);
    this.offsetRate = this.offsetPush = 0;
    this.countdown = 0;
  }

  private sample(along: number): number {
    return ((Math.floor(along / this.gap) % this.n) + this.n) % this.n;
  }

  private offsetNow(me: Seen): number {
    return me.side - this.plan.side[this.sample(me.along)];
  }

  /** Where a car that wants to be this far off the line really can be, since the road has edges. */
  private reach(i: number, offset: number): number {
    return clamp(this.plan.side[i] + offset, this.right[i], this.left[i]) - this.plan.side[i];
  }

  /** Square of the fastest speed through a bend. */
  private bendSpeed(i: number, curve: number, grip: number, air: number): number {
    const t = this.ground.track;
    const slope = (t.slope[(i + 1) % this.n] - t.slope[(i + this.n - 1) % this.n]) / (2 * this.gap);
    const tilt = Math.sign(curve) * GRAVITY * t.tilt[i];
    const need = Math.abs(curve) - grip * (slope + this.down * air);
    return need <= 1e-6 ? 1e4 : Math.min(1e4, Math.max(9, grip * GRAVITY - tilt) / need);
  }

  /** Hardest braking (or pushing) the tires have left at this speed and bend, m/s2. */
  private spare(i: number, v: number, curve: number, share: number, air: number, grip: number): number {
    const t = this.ground.track;
    const press = Math.max(1, GRAVITY + this.down * air * v * v);
    const side = v * v * curve + GRAVITY * t.tilt[i];
    return Math.sqrt(Math.max(0, (grip * Math.max(this.plan.corner[i], share) * press) ** 2 - side * side)) * share;
  }

  /**
   * Speed limits along the path to this offset, written into `out`. The path
   * starts from the sideways move already under way, so a car that is still
   * crossing the road when a corner comes knows it has to slow down for both.
   */
  private limits(me: Seen, target: number, air: number, limit: number, out: Float64Array): void {
    const { plan, n, bent, holds } = this;
    const { wet } = this.ground;
    const dry = this.c.tire.grip * this.tireNow * limit;
    const from = this.sample(me.along);
    const h = KNOT * this.gap;
    const pace = h / Math.max(me.pace, 12); // seconds per knot
    // Beyond what it can reach in time, limits do not matter.
    const knots = Math.min(KNOTS, Math.ceil((me.pace * TICK * TICKS + 60) / h));
    const a = this.offset - target;
    const b = this.offsetRate + SETTLING * a;
    let fade = 1;
    const step = Math.exp(-SETTLING * pace);
    for (let k = -4; k < knots + 4; k++) {
      const t = k * pace;
      const want = k <= 0 ? this.offset + this.offsetRate * t : target + (a + b * t) * (fade *= step);
      bent[k + 4] = this.reach((from + k * KNOT + n) % n, want);
    }
    for (let k = 0; k < knots; k++) {
      const i = (from + k * KNOT) % n;
      const d = bent[k + 4];
      const extra = (bent[k] - 2 * d + bent[k + 8]) / (16 * h * h);
      const curve = plan.curve[i] + plan.curve[i] ** 2 * d + extra;
      // Off the practiced line it leaves a little in hand.
      const care = 1 - 0.03 * Math.min(1, Math.abs(d) / 1.5);
      holds[k] = wet?.any ? dry * waterGrip(this.kind, wet.at(i, plan.side[i] + d), this.c) : dry;
      out[k] = Math.sqrt(this.bendSpeed(i, curve, holds[k] * plan.corner[i] * care, air));
      if (Math.abs(d) < 0.3 && air > 0.98 && limit <= this.limit && !wet?.any) out[k] = Math.min(out[k], plan.cap[i]);
    }
    for (let k = knots; k < KNOTS; k++) out[k] = out[knots - 1];
    for (let k = knots - 2; k >= 0; k--) {
      const i = (from + k * KNOT) % n;
      const next = out[k + 1];
      if (out[k] <= next) continue;
      const slow = 0.96 * this.spare(i, next, plan.curve[i], plan.brake[i], air, holds[k]) + this.drag * next * next + GRAVITY * this.ground.track.slope[i];
      out[k] = Math.min(out[k], Math.sqrt(next * next + 2 * Math.max(1, slow) * h));
    }
  }

  private capAt(cap: Float64Array, metersPastStart: number): number {
    const at = clamp(metersPastStart / (KNOT * this.gap), 0, KNOTS - 1.001);
    const k = Math.floor(at);
    return cap[k] + (cap[k + 1] - cap[k]) * (at - k);
  }

  /** Hardest the engine and rear tires can push, m/s2, before air drag. */
  private launch(v: number, air: number): number {
    const c = this.c;
    const rear = 1 - c.car.frontWeight;
    const press = GRAVITY * rear + this.down * air * v * v * (1 - c.aero.frontShare);
    const grip = (0.9 * this.grip * press) / (1 - (this.grip * c.car.cgHeight) / c.car.wheelbase);
    return Math.min(grip, c.car.maxDriveForce / c.car.mass, c.car.power / c.car.mass / Math.max(v, 1));
  }

  /** Braking to count on when judging a gap, m/s2. */
  private brakes(v: number): number {
    return Math.min(50, 0.75 * this.grip * this.limit * (GRAVITY + this.down * v * v));
  }

  /** Fastest speed that still avoids the car ahead if it brakes as hard as it can. */
  private safeSpeed(v: number, room: number, ahead: number): number {
    const b = this.brakes(v);
    const late = 0.11;
    if (room <= 0) return Math.max(0, ahead - 2);
    return -b * late + Math.sqrt(b * b * late * late + 2 * b * room + ahead * ahead);
  }

  /** Where another car will probably be over the next seconds. */
  private imagine(me: Seen, seen: Seen): Future {
    const { plan, n } = this;
    const gap = new Float64Array(TICKS);
    const side = new Float64Array(TICKS);
    const held = new Float64Array(TICKS);
    const pace = new Float64Array(TICKS);
    let i = this.sample(seen.along);
    const usual = plan.speed[i];
    const off = seen.side - plan.side[i];
    // How fast it is crossing the road, beyond what the line itself does here.
    const lineDrift = ((plan.side[(i + 3) % n] - plan.side[i]) / (3 * this.gap)) * seen.pace;
    let habit = this.habit.get(seen.id) ?? 0.7;
    if (Math.abs(lineDrift) > 0.8 && seen.pace > 10) {
      habit += 0.06 * (clamp(seen.drift / lineDrift, 0, 1) - habit);
      this.habit.set(seen.id, habit);
    }
    const slip = clamp(seen.drift - habit * lineDrift, -4, 4) * 0.45;
    const line = plan.side[i];
    // Someone slow who is not speeding up will probably stay slow, for whatever reason.
    const share = clamp(seen.pace / usual, seen.car.accelLong > 4 ? 0.82 : 0.55, 1.06);
    const lost = seen.pace < usual * 0.5 && seen.car.accelLong < 2;
    let at = lapGap(me.along, seen.along, n * this.gap);
    let v = Math.max(0, seen.pace);
    for (let k = 0; k < TICKS; k++) {
      gap[k] = at;
      pace[k] = v;
      const settle = SETTLE[k];
      side[k] = lost ? seen.side + clamp(seen.drift, -5, 5) * 0.5 * settle : clamp(habit * plan.side[i] + (1 - habit) * line + off + slip * settle, this.right[i], this.left[i]);
      held[k] = seen.side + slip * settle;
      if (!lost) v = Math.min(v + (this.launch(v, 1) - this.drag * v * v) * TICK, plan.cap[i] * share, Math.max(v, plan.speed[i] * 1.04));
      // Someone already braking hard probably keeps at it for a moment, wherever we would brake.
      if (k < 4 && seen.car.accelLong < -10) v = Math.max(0, Math.min(v, pace[k] + seen.car.accelLong * TICK));
      at += v * TICK;
      i = this.sample(seen.along + (at - gap[0]));
    }
    return { seen, gap, side, held, doubt: clamp((0.95 - habit) * 2.5, 0, 1), pace };
  }

  /** How good a path at this offset looks, in meters gained. */
  private judge(me: Seen, target: number, futures: Future[], air: number, limit: number, boxed: boolean): number {
    const { plan, trial, style } = this;
    this.limits(me, target, air, limit, trial);
    let s = 0;
    let v = Math.max(1, me.pace);
    let d = this.offset;
    let rate = this.offsetRate;
    let score = 0;
    for (let k = 0; k < TICKS; k++) {
      const i = this.sample(me.along + s);
      const side = plan.side[i] + d;
      const soon = FADE[k];
      let most = this.capAt(trial, s);
      for (const f of futures) {
        const gap = f.gap[k] - s;
        if (gap > 90 || gap < -40) continue;
        const beside = Math.abs(f.side[k] - side) - WIDE;
        if (Math.abs(gap) < LONG + 0.4) {
          // Side by side. Touching is terrible, close is uncomfortable.
          if (beside < 0.12) score -= gap > LONG - 1.2 ? 1.5 * soon : (gap < -LONG + 1.2 ? 1 : 9) * soon;
          else if (beside < style.space + 0.2) score -= 1.1 * soon * (style.space + 0.2 - beside) / style.space;
          // It may not follow the line at all. Do not turn in on it.
          if (f.doubt > 0 && beside >= 0.12 && Math.abs(gap) < LONG - 0.6 && Math.abs(f.held[k] - side) - WIDE < 0.25) score -= 6 * f.doubt * soon;
        }
        if (gap > 0 && beside < 0.3) most = Math.min(most, this.safeSpeed(v, gap - LONG - 0.6, f.pace[k]));
        // Do not move across the nose of a car that is about to arrive.
        if (gap < -LONG + 0.5 && gap > -LONG - 6 - Math.max(0, f.pace[k] - v) * 0.6 && beside < 0.4 && k > 1) {
          const already = Math.abs(f.side[0] - me.side) < WIDE;
          if (!already) score -= 1.6 * soon * (1.2 - 0.5 * style.defend);
        }
      }
      if (most < v) {
        // Tires that are cornering have less left for braking.
        const busy = (v * v * plan.curve[i]) / (this.grip * this.limit * (GRAVITY + this.down * v * v));
        v = Math.max(most, v - this.brakes(v) * 1.15 * Math.sqrt(Math.max(0.12, 1 - busy * busy)) * TICK);
      }
      else v = Math.min(most, v + Math.max(0, this.launch(v, air) - this.drag * v * v) * TICK);
      // Same smooth sideways movement the car really makes.
      const push = this.swerve(i, v, d, rate, target, air);
      rate += push * TICK;
      d += rate * TICK;
      s += v * TICK;
    }
    score += s + 0.35 * v;
    // Prefer the racing line when nothing is gained by leaving it, and prefer making up its mind.
    score -= 0.12 * Math.abs(target) * (boxed ? 0.4 : 1.4 - style.attack);
    if (Math.abs(target - this.target) > 0.5) score -= 1.1;
    return score;
  }

  /** Braking needed from now on to stay behind every car that will be in the way of the chosen path, m/s2. */
  private needed(me: Seen, futures: Future[]): number {
    let most = 0;
    for (const f of futures) {
      // Alongside, behind, or barely being caught: the usual following distance is enough.
      if (f.gap[0] < LONG || me.pace - f.seen.pace < 7) continue;
      for (let k = 2; k < 14; k++) {
        const t = k * TICK;
        const room = f.gap[k] - LONG - 0.8;
        const over = me.pace * t - room;
        if (over <= 0) continue;
        const i = this.sample(me.along + Math.max(0, room));
        const mine = this.plan.side[i] + this.reach(i, this.target + (this.offset - this.target) * Math.exp(-1.3 * t));
        if (Math.abs(f.side[k] - mine) < WIDE + 0.15) most = Math.max(most, (2 * over) / (t * t));
      }
    }
    return most;
  }

  /** Sideways push toward an offset, m/s2. Gentle in corners, where the tires are already busy. */
  private swerve(i: number, v: number, offset: number, rate: number, target: number, air: number): number {
    const used = Math.abs(v * v * this.plan.curve[i]);
    const most = this.grip * this.limit * (GRAVITY + this.down * air * v * v);
    const free = clamp(0.6 * (most - used), 3, 8) * clamp(v / 12, 0.1, 1);
    // Never cross the road faster than it can stop crossing it. Where the line itself crosses, staying in lane is always allowed.
    const { side } = this.plan;
    const flow = ((side[(i + 3) % this.n] - side[i]) / (3 * this.gap)) * v;
    const pace = clamp(SETTLING * (this.reach(i, target) - offset) * 0.5, -4.5 - Math.max(0, flow), 4.5 - Math.min(0, flow));
    return clamp(2 * SETTLING * (pace - rate), -free, free);
  }

  /** Whatever the plan says, never lean on a car that is right alongside. */
  private makeRoom(me: Seen, others: readonly Seen[], push: number): number {
    let out = push;
    for (const o of others) {
      if (o.id === me.id || o.inPit) continue;
      if (Math.abs(lapGap(me.along, o.along, this.n * this.gap)) > LONG + 0.3) continue;
      const toward = Math.sign(o.side - me.side);
      const room = Math.abs(o.side - me.side) - WIDE;
      const closing = (me.drift - o.drift) * toward;
      if (room > 1.6 || room < -1 || closing < 0.2 || room - closing * 0.45 > 0.15) continue;
      // The edge of the road is there too: moving over must stay possible.
      const i = this.sample(me.along);
      const free = toward > 0 ? me.side - this.right[i] : this.left[i] - me.side;
      if (free > 0.3) out = toward > 0 ? Math.min(out, -6) : Math.max(out, 6);
    }
    return out;
  }

  private nextCorner(i: number): number {
    const { corners } = this.ground.track;
    const k = corners.findIndex((c) => c.apex > i);
    return k < 0 ? 0 : k;
  }

  private think(me: Seen, others: readonly Seen[]): void {
    this.feel(me);
    const { style, plan } = this;
    const t = this.ground.track;
    const length = this.n * this.gap;
    const from = this.sample(me.along);
    const corner = this.nextCorner(from);
    if (corner !== this.seenCorner) {
      this.seenCorner = corner;
      this.slipCorner = this.random() < style.mistakes ? corner : -1;
      this.slipSize = 0.025 + 0.04 * this.random();
    }
    const air = me.car.air.down;
    const near: { o: Seen; gap: number }[] = [];
    for (const o of others) {
      if (o.id === me.id || o.inPit) continue;
      const gap = lapGap(me.along, o.along, length);
      if (gap > -35 && gap < 30 + me.pace * 1.6 && (gap < 40 || o.pace < me.pace + 3)) near.push({ o, gap: Math.abs(gap) });
    }
    near.sort((a, b) => a.gap - b.gap);
    if (near.length > CROWD) near.length = CROWD;
    this.mood = 'clear';
    let limit = this.limit;
    this.caution = 0;
    if (!near.length) this.target = 0;
    else {
      const futures = near.map(({ o }) => this.imagine(me, o));
      const ahead = futures.filter((f) => f.gap[0] > 1);
      const beside = futures.some((f) => Math.abs(f.gap[0]) < LONG + 1);
      const chasing = ahead.some((f) => f.gap[0] < 12 + me.pace * 0.35);
      // A keen driver pushes a little harder to get a pass done, but never past what it has learned to hold.
      if (chasing) limit = Math.min(1, this.limit * (1 + 0.02 * style.attack));
      const lanes = [this.target, ...LANES];
      for (const f of futures.slice(0, 3)) {
        if (Math.abs(f.gap[0]) > 45) continue;
        const off = f.side[0] - plan.side[this.sample(f.seen.along)];
        lanes.push(off + WIDE + style.space + 0.25, off - WIDE - style.space - 0.25);
        // Room beside someone who holds their lane while the line sweeps across.
        if (f.doubt < 0.2 || f.gap[0] < -LONG || f.gap[0] > 25) continue;
        const then = f.held[6] - plan.side[this.sample(me.along + me.pace * 6 * TICK)];
        lanes.push(then + WIDE + style.space + 0.25, then - WIDE - style.space - 0.25);
      }
      // Someone right behind on the way to a braking zone: cover the inside, once.
      let cover = 0;
      const chaser = futures.find((f) => f.gap[0] < -LONG && f.gap[0] > -LONG - 4 - me.pace * 0.35 && f.seen.pace > me.pace - 2);
      const bend = t.corners[corner];
      const toBend = lapGap(me.along, bend.from * this.gap, length);
      const brakes = plan.speed[bend.apex] < 0.8 * me.pace;
      if (chaser && !beside && brakes && toBend > 40 && toBend < 260) cover = Math.sign(bend.turn);
      let best = -Infinity;
      let pick = this.target;
      // Lanes the road does not have room for all end up at its edge, so one of those is enough.
      const here = Math.floor(from + (me.pace * 0.5) / this.gap) % this.n;
      const tried: number[] = [];
      for (const lane of lanes) {
        const real = lane === 0 ? 0 : this.reach(here, lane);
        if (Math.abs(lane) > 11 || (lane !== 0 && Math.abs(lane - real) > 3) || tried.some((x) => Math.abs(x - lane) < 0.45 && lane !== 0)) continue;
        tried.push(lane);
        let score = this.judge(me, lane, futures, air, limit, beside);
        if (cover && this.defended !== corner && lane * cover > 1 && lane * cover < 4.5) score += 2.4 * style.defend;
        if (cover && this.defended === corner && Math.abs(lane - this.target) < 0.5) score += 2;
        if (score > best) { best = score; pick = lane; }
      }
      if (cover && this.defended !== corner && pick * cover > 1 && Math.abs(pick - this.target) > 0.5) this.defended = corner;
      if (this.defended === corner && cover) this.mood = 'defend';
      else if (Math.abs(pick) > 0.7 && chasing) this.mood = 'pass';
      else if (chasing) this.mood = 'follow';
      this.target = pick;
      this.caution = this.needed(me, futures);
    }
    this.limits(me, this.target, air, limit, this.cap);
    this.capFrom = me.along;
    this.onLine = this.target === 0 && air > 0.985 && limit === this.limit && !this.ground.wet?.any;
  }

  drive(me: Seen, others: readonly Seen[]): Controls {
    if (this.countdown-- <= 0) {
      this.countdown = THINK_EVERY - 1;
      this.think(me, others);
    }
    const { plan, n, c } = this;
    const t = this.ground.track;
    const { car } = me;
    const speed = speedOf(car);
    const { index, part, side } = this.ground.locate(car.x, car.y, car.place);
    const ahead = (seconds: number) => (index + Math.round(part + (speed * seconds) / t.gap)) % n;

    // Knocked well off the path: start a new one from here instead of jerking back.
    const lineSide = plan.side[index] + (plan.side[(index + 1) % n] - plan.side[index]) * part;
    if (Math.abs(side - lineSide - this.offset) > 1.6) {
      this.offset = side - lineSide;
      this.offsetRate = clamp(speed * Math.sin(wrapAngle(Math.atan2(car.vy, car.vx) - plan.heading[index])), -3, 3);
    }
    this.offsetPush = this.makeRoom(me, others, this.swerve(index, speed, this.offset, this.offsetRate, this.target, car.air.down));
    this.offsetRate += this.offsetPush * STEP;
    this.offset += this.offsetRate * STEP;
    if (this.target === 0 && Math.abs(this.offset) < 0.02 && Math.abs(this.offsetRate) < 0.02) this.offset = this.offsetRate = this.offsetPush = 0;

    const near = ahead(0.05);
    const off = side - lineSide - this.offset;
    const drifting = speed * Math.sin(wrapAngle(Math.atan2(car.vy, car.vx) - plan.heading[index])) - this.offsetRate;
    const curve = plan.curve[near] + plan.curve[near] ** 2 * this.offset;
    const wanted = speed * speed * curve + GRAVITY * t.tilt[near] + this.offsetPush - 5 * off - 4.5 * drifting;
    let steer = steerForForce(car, wanted, c);
    if (speed < 6) {
      // Too slow for tire slip to mean much. Point the wheels where to go.
      const aim = plan.heading[ahead(0.4)] - clamp(off * 0.12, -0.5, 0.5);
      steer = clamp(wrapAngle(aim - car.heading) * 2.2, -1, 1);
    }

    // --- Speed ---
    const soon = ahead(0.03);
    const since = lapGap(this.capFrom, me.along, n * t.gap);
    const late = this.slipCorner >= 0 && this.slipCorner === this.seenCorner ? 1 + this.slipSize : 1;
    const loose = car.wheels.filter((w) => isLoose(w.surface)).length / 4; // wheels on grass or gravel
    const grip = 1 - 0.5 * loose;
    let cap: number;
    let capAccel: number;
    if (this.onLine && Math.abs(this.offset) < 0.3 && !loose) {
      cap = plan.cap[soon];
      capAccel = (plan.cap[(soon + 1) % n] ** 2 - cap * cap) / (2 * t.gap);
    } else {
      cap = this.capAt(this.cap, since + speed * 0.03);
      const next = this.capAt(this.cap, since + speed * 0.03 + KNOT * t.gap);
      capAccel = (next * next - cap * cap) / (2 * KNOT * t.gap);
      cap *= 1 - 0.25 * loose;
    }
    cap *= late;
    // Stay on the pedal until the limit is really there, then follow it down.
    let accel = capAccel + (cap > speed ? 14 : 7) * (cap - speed);
    const airDrag = this.drag * car.air.drag * speed * speed;
    const hill = GRAVITY * t.slope[index];
    // The tires share one budget. Cornering comes first, the pedals get what is left.
    const budget = c.tire.grip * Math.min(car.gripFront, car.gripRear) * Math.max(1, GRAVITY + this.down * car.air.down * speed * speed) * grip;
    const cornering = Math.min(Math.abs(wanted), budget);
    const left = Math.sqrt(budget * budget - cornering * cornering);
    // How hard to press was learned at full speed. Well below that, such as at the start, the rear tires decide.
    const slow = clamp((1 - speed / plan.speed[index]) * 4, 0, 1);
    const learned = this.spare(index, speed, curve, plan.drive[index], car.air.down, this.grip * this.limit * grip);
    const push = Math.min(this.launch(speed, car.air.down) * grip * (slow > 0 ? Math.min(1, left / budget + 0.05) : 1),
      Math.max(learned, slow * left)) - airDrag - hill;
    if (this.onLine && !loose && Math.abs(speed - plan.speed[soon]) < 1 && late === 1) {
      accel = Math.min(accel, plan.accel[soon] + 5 * (plan.speed[soon] - speed));
    } else accel = Math.min(accel, push);

    // Never run into the car ahead. Stuck right behind a stopped one, creep around it.
    this.waiting = speed < 1.5 ? this.waiting + STEP : speed < 3.5 ? this.waiting : 0;
    const creep = this.waiting > 0.8 ? 3 : 0;
    for (const o of others) {
      if (o.id === me.id || o.inPit) continue;
      const gap = lapGap(me.along, o.along, n * t.gap);
      if (gap < 1.5 || gap > 70) continue;
      const apart = Math.abs(o.side + o.drift * 0.25 - (me.side + me.drift * 0.25));
      if (Math.min(apart, Math.abs(o.side - me.side)) > WIDE + 0.25) continue;
      if (gap < LONG && Math.abs(o.side - me.side) > WIDE - 0.3) continue; // alongside, not ahead
      const safe = Math.max(creep, this.safeSpeed(speed, gap - LONG - 0.6, Math.max(0, o.pace)));
      accel = Math.min(accel, 8 * (safe - speed));
    }

    if (this.caution > 0.4 * this.brakes(speed)) accel = Math.min(accel, -this.caution);

    accel = Math.max(accel, -Math.max(0.12 * budget, 0.92 * left) - airDrag - hill);

    const slide = Math.abs(slideAngle(car));
    const calm = clamp(1.6 - slide / (9 * DEG), 0, 1);
    // Feel for wheels that lock or spin, and ease off.
    let lock = 0;
    let spin = 0;
    for (const w of car.wheels) {
      lock = Math.max(lock, -w.slipLong);
      spin = Math.max(spin, w.slipLong);
    }
    const feelBrake = clamp(2.1 - 1.1 * lock, 0.15, 1);
    const feelGas = clamp(2.3 - 1.1 * spin, 0.1, 1);
    const force = c.car.mass * (accel + hill + airDrag);
    const pedal = pedals(force, speed, c);
    // In a big slide, neither pedal. Just enough throttle to stop the engine dragging the rear tires.
    const balance = pedals(0, speed, c).throttle;
    return { steer, throttle: feelGas * (calm * pedal.throttle + (1 - calm) * Math.min(1, balance) * (speed > 8 ? 1 : 0)), brake: feelBrake * pedal.brake * (0.25 + 0.75 * calm) * (car.wheels.some((w) => w.surface === ROAD || w.surface === PIT) ? 1 : 0.6) };
  }
}
