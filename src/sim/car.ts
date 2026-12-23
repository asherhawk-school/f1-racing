/**
 * The car. Four wheels, each with its own weight, slip and grip.
 *
 * This file has no graphics, no clock, no randomness and no globals, so the
 * same code runs in the browser and in Node, and the same inputs always give
 * the same result. Player and AI cars both use exactly this.
 *
 * Axes: x and y are the ground plane, heading 0 points along +x, and positive
 * heading turns left. In the car's own frame, forward is +x and left is +y.
 * Positive steering is left.
 *
 * The car always stays on the ground. Slopes and banking pull it downhill, dips
 * press it into the road and crests make it light.
 */
import { GRAVITY, STEP, SUBSTEPS, type Config } from '../config';
import { FLAT, PIT, ROAD, newPoint, type Ground, type SurfaceKind } from './ground';
import { REVERSE, autoGear, gearForce, gearTop } from './gears';
import { DEG, approach, clamp } from './math';
import { gripCurve, gripPerSlip } from './tire';
import { tireGrip, useTires, waterGrip, type Tires } from './tires';

export const FL = 0;
export const FR = 1;
export const RL = 2;
export const RR = 3;
export const WHEELS = [FL, FR, RL, RR] as const;

/** Slip angles are worked out as if moving at least this fast, so the car can come to a clean stop. */
const MIN_SLIP_SPEED = 3;

export type TractionLevel = 0 | 1 | 2; // off, low, high

/** What a driver, human or AI, asks the car to do. */
export interface Controls {
  steer: number; // -1 (right) to 1 (left)
  throttle: number; // 0 to 1
  brake: number; // 0 to 1
}

/** Driving help. Every car has the same options and none of them add grip or power. */
export interface Help {
  traction: TractionLevel;
  brakes: boolean;
  slide: boolean;
  /** Shift by hand. Never faster than the automatic, which is what everyone else has. */
  manual?: boolean;
}

export interface Wheel {
  spin: number; // rad/s
  load: number; // weight on the wheel, N
  slip: number; // total slip, in peaks
  slipLong: number; // wheelspin (+) or lockup (-), in peaks
  slipSide: number; // sideways slip, in peaks
  forceLong: number; // N, along the wheel
  forceSide: number; // N, across the wheel, positive left
  gripUsed: number; // force made divided by the most this tire could make right now, 0 to 1
  surface: SurfaceKind; // what the tire is on
  water: number; // how wet it is there, 0 to 1
}

export interface CarState {
  x: number;
  y: number;
  heading: number;
  vx: number; // world velocity
  vy: number;
  yawRate: number;
  steerAngle: number; // front wheel angle, rad
  accelLong: number; // smoothed, car frame, m/s2. Drives weight shift.
  accelSide: number;
  wheels: [Wheel, Wheel, Wheel, Wheel];
  tractionActive: boolean;
  brakeHelpActive: boolean;
  z: number; // ground height under the car, m
  slopeX: number; // ground slope under the car, rise per meter along world x and y
  slopeY: number;
  heave: number; // smoothed push from dips (+) and crests (-), m/s2
  place: number; // where on the track the car is, used by Ground to find it again
  impact: number; // speed into a wall during the last step, m/s. 0 = no contact.
  bump: number; // closing speed against another car during the last step, m/s. 0 = no contact.
  air: Air;
  /** 1 to 8, or -1 for reverse. */
  gear: number;
  /** The set of tires on the car, or null for tires that are always at their best. */
  tires: Tires | null;
  /** Grip of the front and rear tires right now from their type, heat, wear and the water, compared with ideal. */
  gripFront: number;
  gripRear: number;
}

/** The air this car is driving through. All 1 when nobody is ahead. */
export interface Air {
  drag: number; // share of normal drag
  down: number; // share of normal downforce
  front: number; // share of the normal front wing balance
}

/** The body as a rectangle, for hitting walls. */
export const BODY = { front: 2.75, rear: 2.35, half: 0.95 };

const newWheel = (): Wheel => ({
  spin: 0, load: 0, slip: 0, slipLong: 0, slipSide: 0, forceLong: 0, forceSide: 0, gripUsed: 0, surface: ROAD, water: 0,
});

// Scratch space, so a step creates no garbage. Always filled before it is read.
const here = newPoint();
const under = [newPoint(), newPoint(), newPoint(), newPoint()] as const;
const hold = new Float64Array(4); // share of ideal grip each tire has
const rub = new Float64Array(4); // power each tire turns into heat by sliding, W

export function createCar(c: Config, x = 0, y = 0, heading = 0, speed = 0, ground: Ground = FLAT, place = 0): CarState {
  ground.sample(x, y, place, c, here);
  const car: CarState = {
    x, y, heading,
    vx: Math.cos(heading) * speed,
    vy: Math.sin(heading) * speed,
    yawRate: 0, steerAngle: 0, accelLong: 0, accelSide: 0,
    wheels: [newWheel(), newWheel(), newWheel(), newWheel()],
    tractionActive: false,
    brakeHelpActive: false,
    z: here.height, slopeX: here.slopeX, slopeY: here.slopeY, heave: 0, place: here.place, impact: 0, bump: 0,
    air: { drag: 1, down: 1, front: 1 }, gear: autoGear(1, speed, c),
    tires: null, gripFront: 1, gripRear: 1,
  };
  for (const w of car.wheels) w.spin = speed / c.tire.radius;
  updateLoads(car, c, speed);
  return car;
}

export const speedOf = (car: CarState) => Math.hypot(car.vx, car.vy);

/** Angle between where the nose points and where the car is going, rad. Positive means moving left of the nose. */
export function slideAngle(car: CarState): number {
  const cos = Math.cos(car.heading);
  const sin = Math.sin(car.heading);
  const forward = car.vx * cos + car.vy * sin;
  const side = -car.vx * sin + car.vy * cos;
  if (Math.hypot(forward, side) < 1) return 0;
  return Math.atan2(side, forward);
}

/** Downforce in newtons per (m/s)^2 of forward speed. */
const downforcePer = (c: Config) => 0.5 * c.aero.airDensity * c.aero.downforceArea;

/** Hardest cornering the tires could give at this speed, m/s2. `hold` is the share of their ideal grip they have now. */
export const cornerLimit = (c: Config, speed: number, hold = 1) =>
  c.tire.grip * hold * (GRAVITY + (downforcePer(c) * speed * speed) / c.car.mass);

/**
 * Steering angle at full input. Just enough to make the tightest corner the
 * tires can manage, plus the slip angle they need to do it, so holding full
 * steering at speed uses the front tires fully instead of scrubbing them.
 */
export function steeringLimit(c: Config, speed: number, hold = 1): number {
  const v2 = Math.max(speed * speed, 1);
  const forCorner = Math.atan((c.car.wheelbase * cornerLimit(c, speed, hold)) / v2);
  return Math.min(c.steering.maxAngle * DEG, forCorner + c.tire.peakAngleFront * c.steering.slipReach * DEG);
}

/** Steps 1 and 2 of the plan: where the weight is, plus downforce. */
function updateLoads(car: CarState, c: Config, forwardSpeed: number): void {
  const v = Math.max(0, forwardSpeed); // wings do nothing useful going backward
  const down = downforcePer(c) * v * v * car.air.down;
  // Weight pressing square onto the road: a little less on a slope, more in a dip, less over a crest.
  const steep = 1 + car.slopeX * car.slopeX + car.slopeY * car.slopeY;
  const weight = (c.car.mass * Math.max(0, GRAVITY + car.heave)) / Math.sqrt(steep);
  const shiftLong = (c.car.mass * car.accelLong * c.car.cgHeight) / c.car.wheelbase;
  const total = weight + down;
  const front = clamp(weight * c.car.frontWeight + down * c.aero.frontShare * car.air.front - shiftLong, 0, total);
  const rear = total - front;
  const shiftSide = (c.car.mass * car.accelSide * c.car.cgHeight) / c.car.trackWidth;
  // Accelerating left pushes weight onto the right wheels. A wheel can lift but never pull down.
  const sideFront = clamp(shiftSide * c.car.rollFront, -front / 2, front / 2);
  const sideRear = clamp(shiftSide * (1 - c.car.rollFront), -rear / 2, rear / 2);
  car.wheels[FL].load = front / 2 - sideFront;
  car.wheels[FR].load = front / 2 + sideFront;
  car.wheels[RL].load = rear / 2 - sideRear;
  car.wheels[RR].load = rear / 2 + sideRear;
}

/** Advance the car by one fixed step of 1/120 s. */
export function stepCar(car: CarState, input: Controls, help: Help, c: Config, ground: Ground = FLAT): void {
  const dt = STEP / SUBSTEPS;
  const steer = clamp(input.steer, -1, 1);
  const throttle = clamp(input.throttle, 0, 1);
  const brake = clamp(input.brake, 0, 1);

  const { mass, wheelbase, trackWidth, yawInertia } = c.car;
  const toFront = wheelbase * (1 - c.car.frontWeight);
  const toRear = wheelbase - toFront;
  const halfTrack = trackWidth / 2;
  const { radius, slideGrip, falloff, loadSensitivity } = c.tire;
  const peakFront = Math.tan(c.tire.peakAngleFront * DEG);
  const peakRear = Math.tan(c.tire.peakAngleRear * DEG);
  const peakSlip = c.tire.peakSlip;
  const shiftBlend = 1 - Math.exp(-dt / c.car.weightShiftTime);

  car.tractionActive = false;
  car.brakeHelpActive = false;
  const inReverse = car.gear === REVERSE;
  if (!inReverse && !help.manual) car.gear = autoGear(car.gear, Math.max(0, (car.wheels[RL].spin + car.wheels[RR].spin) / 2) * radius, c);
  readGround(car, c, ground, toFront, toRear, halfTrack);
  feelTires(car, c);

  for (let sub = 0; sub < SUBSTEPS; sub++) {
    const cos = Math.cos(car.heading);
    const sin = Math.sin(car.heading);
    const vForward = car.vx * cos + car.vy * sin;
    const vSide = -car.vx * sin + car.vy * cos;
    const speed = Math.hypot(vForward, vSide);

    // --- Steering ---
    let target = steer * steeringLimit(c, speed, car.gripFront);
    if (help.slide && vForward > 4) {
      // When the rear steps out, the front wheels of a real car swing toward the
      // direction of travel by themselves. This does the same, and eases off any
      // steering that would tighten the slide into a spin.
      const rearAngle = Math.atan2(vSide - car.yawRate * toRear, vForward);
      const start = c.steering.slideHelpStart * c.tire.peakAngleRear * DEG;
      const excess = Math.max(0, Math.abs(rearAngle) - start);
      const tightening = steer * rearAngle < 0;
      if (tightening) target *= clamp(1 - excess / (c.steering.slideHold * DEG), 0, 1);
      target += Math.sign(rearAngle) * excess * c.steering.slideHelp;
    }
    const lock = c.steering.slideLock * DEG;
    car.steerAngle = approach(car.steerAngle, clamp(target, -lock, lock), c.steering.rate * DEG * dt);

    // --- Weight on each wheel ---
    updateLoads(car, c, vForward);

    // --- Engine: constant power, limited by gearing at low speed ---
    const rearSpin = Math.max(0, (car.wheels[RL].spin + car.wheels[RR].spin) / 2);
    const drive = inReverse
      ? -throttle * c.gearbox.reverseForce * clamp(3 * (1 + (car.wheels[RL].spin * radius) / gearTop(REVERSE, c)), 0, 1)
      : throttle * Math.min(c.car.maxDriveForce, help.manual ? gearForce(car.gear, rearSpin * radius, c) : c.car.power / Math.max(rearSpin * radius, 1));
    const coast = (1 - throttle) * c.car.coastForce;
    const diff = clamp(car.wheels[RL].spin - car.wheels[RR].spin, -40, 40) * c.car.diffLock * 0.5;

    let forceX = 0;
    let forceY = 0;
    let torque = 0;

    for (const i of WHEELS) {
      const w = car.wheels[i];
      const isFront = i <= FR;
      const px = isFront ? toFront : -toRear;
      const py = i === FL || i === RL ? halfTrack : -halfTrack;

      // Speed of the road under this wheel, turned into the wheel's own frame.
      const cx = vForward - car.yawRate * py;
      const cy = vSide + car.yawRate * px;
      const angle = isFront ? car.steerAngle : 0;
      const cs = Math.cos(angle);
      const sn = Math.sin(angle);
      const along = cx * cs + cy * sn;
      const across = -cx * sn + cy * cs;
      const ref = Math.max(Math.abs(along), MIN_SLIP_SPEED);

      const slipSide = -across / ref / (isFront ? peakFront : peakRear);

      // Grip available. A tire carrying more than its share of the axle is a little less efficient.
      const axleMean = isFront
        ? (car.wheels[FL].load + car.wheels[FR].load) / 2
        : (car.wheels[RL].load + car.wheels[RR].load) / 2;
      const uneven = axleMean > 1 ? w.load / axleMean - 1 : 0;
      const maxForce = c.tire.grip * hold[i] * under[i].grip * under[i].ripple * (1 - loadSensitivity * uneven) * w.load;

      // Torques on the wheel.
      let driveTorque = 0;
      let dragTorque = c.tire.rollingResistance * w.load * radius;
      const share = isFront ? c.brakes.frontShare / 2 : (1 - c.brakes.frontShare) / 2;
      const brakeTorque = brake * c.brakes.maxForce * share * radius;
      if (!isFront) {
        driveTorque = (drive / 2) * radius + (i === RL ? -diff : diff);
        dragTorque += (coast / 2) * radius;
      }

      // Slip turns into force, and force changes wheel speed, which changes slip.
      // Solving the two together keeps the wheel steady at any speed.
      const inertia = c.tire.spinInertia;
      const solve = (wheelTorque: number, resist: number): number => {
        let spin = w.spin;
        for (let k = 0; k < 3; k++) {
          const sl = (spin * radius - along) / ref / peakSlip;
          const gain = (maxForce * gripPerSlip(Math.hypot(sl, slipSide), slideGrip, falloff)) / (ref * peakSlip);
          const eff = inertia + dt * radius * radius * gain;
          const free = (inertia * w.spin + dt * (wheelTorque + radius * gain * along)) / eff;
          spin = approach(free, 0, (dt * resist) / eff);
        }
        return spin;
      };

      let spin = solve(driveTorque, dragTorque + brakeTorque);

      // Traction control and brake help only ever take torque away.
      if (!isFront && !inReverse && throttle > 0 && help.traction > 0 && brake === 0) {
        const allowed = help.traction === 2
          ? Math.sqrt(Math.max(0.02, c.help.tractionHighSlip ** 2 - slipSide * slipSide))
          : c.help.tractionLowSlip;
        const limit = (along + allowed * peakSlip * ref) / radius;
        if (spin > limit) {
          spin = Math.max(limit, solve(0, dragTorque));
          car.tractionActive = true;
        }
      }
      if (help.brakes && brake > 0 && along > 1.5) {
        const allowed = Math.sqrt(Math.max(0.1, c.help.brakeSlip ** 2 - slipSide * slipSide));
        const limit = (along - allowed * peakSlip * ref) / radius;
        if (spin < limit) {
          spin = Math.min(limit, solve(driveTorque, dragTorque));
          car.brakeHelpActive = true;
        }
      }
      w.spin = spin;

      const slipLong = (spin * radius - along) / ref / peakSlip;
      const slip = Math.hypot(slipLong, slipSide);
      const perSlip = maxForce * gripPerSlip(slip, slideGrip, falloff);
      const fl = perSlip * slipLong;
      const fs = perSlip * slipSide;

      w.slip = slip;
      w.slipLong = slipLong;
      w.slipSide = slipSide;
      w.forceLong = fl;
      w.forceSide = fs;
      rub[i] = (Math.abs(fl * slipLong) * peakSlip + Math.abs(fs * slipSide) * (isFront ? peakFront : peakRear)) * ref;
      w.gripUsed = w.load > 1 ? gripCurve(slip, slideGrip, falloff) : 0;

      // Grass and gravel drag on the tire whichever way it is moving.
      const plow = (under[i].drag * w.load) / Math.max(Math.hypot(cx, cy), 1);
      const fx = fl * cs - fs * sn - plow * cx;
      const fy = fl * sn + fs * cs - plow * cy;
      forceX += fx;
      forceY += fy;
      torque += px * fy - py * fx;
    }

    // --- Air drag, straight back along the direction of travel ---
    const drag = 0.5 * c.aero.airDensity * c.aero.dragArea * speed * car.air.drag;
    forceX -= drag * vForward;
    forceY -= drag * vSide;

    // --- Move ---
    const ax = forceX / mass;
    const ay = forceY / mass;
    car.accelLong += (ax - car.accelLong) * shiftBlend;
    car.accelSide += (ay - car.accelSide) * shiftBlend;
    // Gravity pulls downhill. On a banked corner that is toward the inside.
    const downhill = Math.max(0, GRAVITY + car.heave) / (1 + car.slopeX * car.slopeX + car.slopeY * car.slopeY);
    car.vx += (ax * cos - ay * sin - downhill * car.slopeX) * dt;
    car.vy += (ax * sin + ay * cos - downhill * car.slopeY) * dt;
    car.yawRate += (torque / yawInertia) * dt;
    car.x += car.vx * dt;
    car.y += car.vy * dt;
    car.heading += car.yawRate * dt;
  }
  if (car.tires) useTires(car.tires, rub, loadOn(car), waterUnder, speedOf(car), here.rough, here.warm, c, STEP);
  car.bump = 0;
  hitWalls(car, c, ground);
}

/** Look at the ground under the car and under each wheel. Once per step is plenty. */
function readGround(car: CarState, c: Config, ground: Ground, toFront: number, toRear: number, halfTrack: number): void {
  ground.sample(car.x, car.y, car.place, c, here);
  // How fast the slope changes along the way the car is going is what presses it down or lifts it.
  const bend = (car.vx * (here.slopeX - car.slopeX) + car.vy * (here.slopeY - car.slopeY)) / STEP;
  car.heave += (clamp(bend, -1.5 * GRAVITY, 3 * GRAVITY) - car.heave) * (1 - Math.exp(-STEP / c.car.weightShiftTime));
  car.z = here.height;
  car.slopeX = here.slopeX;
  car.slopeY = here.slopeY;
  car.place = here.place;
  const cos = Math.cos(car.heading);
  const sin = Math.sin(car.heading);
  for (const i of WHEELS) {
    const px = i <= FR ? toFront : -toRear;
    const py = i === FL || i === RL ? halfTrack : -halfTrack;
    ground.sample(car.x + px * cos - py * sin, car.y + px * sin + py * cos, car.place, c, under[i]);
    car.wheels[i].surface = under[i].kind;
    car.wheels[i].water = under[i].water;
  }
}

const waterUnder = (i: number) => under[i].water;
const loadOn = (car: CarState) => (i: number) => car.wheels[i].load;

/** How much of its ideal grip each tire has at this moment. */
function feelTires(car: CarState, c: Config): void {
  for (const i of WHEELS) {
    const { water, kind } = under[i];
    hold[i] = car.tires ? tireGrip(car.tires, i, water, c) : waterGrip('soft', water, c);
    if (water > 0 && kind !== ROAD && kind !== PIT) hold[i] *= 1 - c.rubber.edgeWater * Math.min(1, water * 2);
  }
  car.gripFront = (hold[FL] + hold[FR]) / 2;
  car.gripRear = (hold[RL] + hold[RR]) / 2;
}

/** Bounce the corners of the car off walls. Nothing breaks, but it costs speed. */
function hitWalls(car: CarState, c: Config, ground: Ground): void {
  car.impact = 0;
  ground.sample(car.x, car.y, car.place, c, here);
  if (here.gap > 4) return;
  for (let k = 0; k < 4; k++) {
    const cos = Math.cos(car.heading);
    const sin = Math.sin(car.heading);
    const px = k < 2 ? BODY.front : -BODY.rear;
    const py = k % 2 === 0 ? BODY.half : -BODY.half;
    const rx = px * cos - py * sin;
    const ry = px * sin + py * cos;
    ground.sample(car.x + rx, car.y + ry, car.place, c, here);
    if (here.gap >= 0) continue;
    const nx = here.wallX;
    const ny = here.wallY;
    car.x -= nx * here.gap;
    car.y -= ny * here.gap;
    // Speed of this corner of the car, into the wall and along it.
    const cvx = car.vx - car.yawRate * ry;
    const cvy = car.vy + car.yawRate * rx;
    const into = cvx * nx + cvy * ny;
    if (into >= 0) continue;
    car.impact = Math.max(car.impact, -into);
    const armN = rx * ny - ry * nx;
    const push = (-(1 + c.surface.wallBounce) * into) / (1 / c.car.mass + (armN * armN) / c.car.yawInertia);
    const tx = -ny;
    const ty = nx;
    const armT = rx * ty - ry * tx;
    const stick = -(cvx * tx + cvy * ty) / (1 / c.car.mass + (armT * armT) / c.car.yawInertia);
    const rub = clamp(stick, -c.surface.wallScrape * push, c.surface.wallScrape * push);
    const jx = push * nx + rub * tx;
    const jy = push * ny + rub * ty;
    car.vx += jx / c.car.mass;
    car.vy += jy / c.car.mass;
    car.yawRate += (rx * jy - ry * jx) / c.car.yawInertia;
  }
}
