/**
 * The car. Four wheels on flat ground, each with its own weight, slip and grip.
 *
 * This file has no graphics, no clock, no randomness and no globals, so the
 * same code runs in the browser and in Node, and the same inputs always give
 * the same result. Player and AI cars both use exactly this.
 *
 * Axes: x and y are the ground plane, heading 0 points along +x, and positive
 * heading turns left. In the car's own frame, forward is +x and left is +y.
 * Positive steering is left.
 */
import { GRAVITY, STEP, SUBSTEPS, type Config } from '../config';
import { DEG, approach, clamp } from './math';
import { gripCurve, gripPerSlip } from './tire';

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
}

const newWheel = (): Wheel => ({
  spin: 0, load: 0, slip: 0, slipLong: 0, slipSide: 0, forceLong: 0, forceSide: 0, gripUsed: 0,
});

export function createCar(c: Config, x = 0, y = 0, heading = 0, speed = 0): CarState {
  const car: CarState = {
    x, y, heading,
    vx: Math.cos(heading) * speed,
    vy: Math.sin(heading) * speed,
    yawRate: 0, steerAngle: 0, accelLong: 0, accelSide: 0,
    wheels: [newWheel(), newWheel(), newWheel(), newWheel()],
    tractionActive: false,
    brakeHelpActive: false,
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

/** Hardest cornering the tires could give at this speed, m/s2. */
export const cornerLimit = (c: Config, speed: number) =>
  c.tire.grip * (GRAVITY + (downforcePer(c) * speed * speed) / c.car.mass);

/**
 * Steering angle at full input. Just enough to make the tightest corner the
 * tires can manage, plus the slip angle they need to do it, so holding full
 * steering at speed uses the front tires fully instead of scrubbing them.
 */
export function steeringLimit(c: Config, speed: number): number {
  const v2 = Math.max(speed * speed, 1);
  const forCorner = Math.atan((c.car.wheelbase * cornerLimit(c, speed)) / v2);
  return Math.min(c.steering.maxAngle * DEG, forCorner + c.tire.peakAngleFront * c.steering.slipReach * DEG);
}

/** Steps 1 and 2 of the plan: where the weight is, plus downforce. */
function updateLoads(car: CarState, c: Config, forwardSpeed: number): void {
  const v = Math.max(0, forwardSpeed); // wings do nothing useful going backward
  const down = downforcePer(c) * v * v;
  const weight = c.car.mass * GRAVITY;
  const shiftLong = (c.car.mass * car.accelLong * c.car.cgHeight) / c.car.wheelbase;
  const total = weight + down;
  const front = clamp(weight * c.car.frontWeight + down * c.aero.frontShare - shiftLong, 0, total);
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
export function stepCar(car: CarState, input: Controls, help: Help, c: Config): void {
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

  for (let sub = 0; sub < SUBSTEPS; sub++) {
    const cos = Math.cos(car.heading);
    const sin = Math.sin(car.heading);
    const vForward = car.vx * cos + car.vy * sin;
    const vSide = -car.vx * sin + car.vy * cos;
    const speed = Math.hypot(vForward, vSide);

    // --- Steering ---
    let target = steer * steeringLimit(c, speed);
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
    const drive = throttle * Math.min(c.car.maxDriveForce, c.car.power / Math.max(rearSpin * radius, 1));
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
      const maxForce = c.tire.grip * (1 - loadSensitivity * uneven) * w.load;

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
      if (!isFront && throttle > 0 && help.traction > 0 && brake === 0) {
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
      w.gripUsed = w.load > 1 ? gripCurve(slip, slideGrip, falloff) : 0;

      const fx = fl * cs - fs * sn;
      const fy = fl * sn + fs * cs;
      forceX += fx;
      forceY += fy;
      torque += px * fy - py * fx;
    }

    // --- Air drag, straight back along the direction of travel ---
    const drag = 0.5 * c.aero.airDensity * c.aero.dragArea * speed;
    forceX -= drag * vForward;
    forceY -= drag * vSide;

    // --- Move ---
    const ax = forceX / mass;
    const ay = forceY / mass;
    car.accelLong += (ax - car.accelLong) * shiftBlend;
    car.accelSide += (ay - car.accelSide) * shiftBlend;
    car.vx += (ax * cos - ay * sin) * dt;
    car.vy += (ax * sin + ay * cos) * dt;
    car.yawRate += (torque / yawInertia) * dt;
    car.x += car.vx * dt;
    car.y += car.vy * dt;
    car.heading += car.yawRate * dt;
  }
}
