/**
 * Every tuning number in the game lives here.
 *
 * Each entry is [value, slider min, slider max, slider step, what it does].
 * The developer menu builds its sliders straight from this table, so adding a
 * number here is all it takes to make it tunable while driving.
 *
 * Units are SI (meters, seconds, kilograms, newtons, watts) unless the
 * description says otherwise.
 */
type Entry = readonly [value: number, min: number, max: number, step: number, help: string];

const table = {
  car: {
    mass: [800, 500, 1200, 10, 'Weight of car and driver, kg'],
    power: [750_000, 100_000, 1_200_000, 10_000, 'Engine power, W'],
    maxDriveForce: [14_000, 4_000, 30_000, 500, 'Most push the gearing allows at low speed, N'],
    coastForce: [1_600, 0, 6_000, 100, 'Engine braking with the throttle closed, N'],
    wheelbase: [3.5, 2.5, 4, 0.05, 'Front axle to rear axle, m'],
    trackWidth: [1.6, 1.2, 2, 0.05, 'Left wheel to right wheel, m'],
    cgHeight: [0.3, 0.1, 0.8, 0.01, 'Height of the center of weight, m'],
    frontWeight: [0.46, 0.35, 0.6, 0.005, 'Share of weight on the front axle'],
    yawInertia: [1_050, 500, 2_500, 50, 'Resistance to spinning, kg m2'],
    rollFront: [0.56, 0.2, 0.8, 0.01, 'Share of cornering weight shift taken by the front axle'],
    weightShiftTime: [0.06, 0.01, 0.3, 0.005, 'How long weight takes to move between wheels, s'],
    diffLock: [90, 0, 250, 5, 'How strongly the rear wheels are tied together, Nm per rad/s'],
  },
  aero: {
    airDensity: [1.2, 0.8, 1.4, 0.01, 'kg/m3'],
    downforceArea: [4.5, 0, 8, 0.1, 'Cl x A, m2'],
    dragArea: [1.4, 0.5, 3, 0.05, 'Cd x A, m2'],
    frontShare: [0.43, 0.3, 0.6, 0.005, 'Share of downforce on the front axle'],
  },
  gearbox: {
    firstTop: [98, 50, 160, 1, 'First gear: road speed at the rev limit, km/h'],
    lastTop: [372, 250, 450, 1, 'Eighth gear: road speed at the rev limit, km/h'],
    bandFrom: [0.76, 0.5, 0.95, 0.01, 'Share of the rev limit where the engine reaches full power'],
    redline: [12_500, 6_000, 20_000, 100, 'Rev limit, rpm. Only changes the dial and the sound'],
    idle: [4_000, 1_000, 6_000, 100, 'Idle speed, rpm'],
    reverseTop: [28, 5, 60, 1, 'Top speed in reverse, km/h'],
    reverseForce: [3_500, 500, 10_000, 100, 'Push in reverse, N'],
  },
  traffic: {
    wakeLength: [36, 5, 100, 1, 'Distance behind a car where its slipstream has faded to about a third, m'],
    wakeWidth: [1.3, 0.5, 4, 0.1, 'Half width of the slipstream right behind the car, m'],
    wakeSpread: [0.03, 0, 0.15, 0.005, 'How much wider the slipstream gets per meter behind'],
    dragCut: [0.5, 0, 0.8, 0.01, 'Slipstream: share of drag lost right behind another car'],
    downforceCut: [0.2, 0, 0.8, 0.01, 'Dirty air: share of downforce lost right behind another car'],
    frontCut: [0.05, 0, 0.3, 0.01, 'Dirty air: how much more the front wing suffers, which makes the car run wide'],
    contactBounce: [0.15, 0, 0.8, 0.05, 'How much cars bounce off each other'],
    contactRub: [0.12, 0, 1, 0.02, 'Friction between touching cars'],
  },
  tire: {
    grip: [1.7, 0.5, 2.5, 0.05, 'Peak grip: force divided by weight on the tire'],
    peakAngleFront: [7.5, 3, 15, 0.25, 'Slip angle where front grip peaks, degrees'],
    peakAngleRear: [6.75, 3, 15, 0.25, 'Slip angle where rear grip peaks, degrees'],
    peakSlip: [0.1, 0.04, 0.25, 0.005, 'Wheelspin or lockup where grip peaks, 0.1 = 10%'],
    slideGrip: [0.8, 0.4, 1, 0.01, 'Grip left in a full slide, as a share of the peak'],
    falloff: [0.55, 0.1, 2, 0.05, 'How quickly grip drops once past the peak'],
    loadSensitivity: [0.04, 0, 0.3, 0.01, 'Grip lost when one side of an axle carries most of the weight'],
    radius: [0.33, 0.25, 0.4, 0.01, 'Wheel radius, m'],
    spinInertia: [1.4, 0.5, 4, 0.1, 'Resistance of one wheel to spinning up, kg m2'],
    rollingResistance: [0.01, 0, 0.04, 0.001, 'Rolling drag as a share of weight'],
  },
  compounds: {
    softGrip: [1, 0.5, 1.2, 0.005, 'Soft tire: grip compared with the tire grip above'],
    mediumGrip: [0.98, 0.5, 1.2, 0.005, 'Medium tire: grip'],
    hardGrip: [0.96, 0.5, 1.2, 0.005, 'Hard tire: grip'],
    interGrip: [0.9, 0.5, 1.2, 0.005, 'Intermediate tire: grip on a dry road'],
    wetGrip: [0.82, 0.5, 1.2, 0.005, 'Wet tire: grip on a dry road'],
    softLaps: [5, 1, 40, 1, 'Soft tire: laps it is good for'],
    mediumLaps: [8, 1, 40, 1, 'Medium tire: laps it is good for'],
    hardLaps: [12, 1, 40, 1, 'Hard tire: laps it is good for'],
    interLaps: [10, 1, 40, 1, 'Intermediate tire: laps it is good for'],
    wetLaps: [12, 1, 40, 1, 'Wet tire: laps it is good for'],
    softFrom: [64, 20, 130, 1, 'Soft tire: coolest temperature with full grip, °C'],
    mediumFrom: [70, 20, 130, 1, 'Medium tire: coolest temperature with full grip, °C'],
    hardFrom: [76, 20, 130, 1, 'Hard tire: coolest temperature with full grip, °C'],
    interFrom: [48, 20, 130, 1, 'Intermediate tire: coolest temperature with full grip, °C'],
    wetFrom: [38, 20, 130, 1, 'Wet tire: coolest temperature with full grip, °C'],
    window: [40, 5, 80, 1, 'How many degrees above that before a tire is too hot'],
  },
  rubber: {
    slideHeat: [0.1, 0, 2, 0.01, 'Heating from sliding, degrees per kilojoule'],
    rollHeat: [0.0183, 0, 0.05, 0.0005, 'Heating from rolling under load, degrees per kilojoule'],
    cooling: [0.03, 0, 0.2, 0.005, 'Cooling when standing still, per second'],
    windCooling: [0.0009, 0, 0.005, 0.0001, 'Extra cooling per m/s of speed'],
    waterCooling: [0.09, 0, 0.5, 0.01, 'Extra cooling on a flooded road, per second'],
    airHeat: [24, 0, 50, 1, 'Air and road temperature, °C'],
    blankets: [70, 20, 110, 1, 'Temperature of tires that were just fitted, °C'],
    coldLoss: [0.24, 0, 0.6, 0.01, 'Grip lost by a tire 50 degrees too cold'],
    hotLoss: [0.12, 0, 0.6, 0.01, 'Grip lost by a tire 40 degrees too hot'],
    hotWear: [1.2, 0, 4, 0.1, 'Extra wear on a tire 30 degrees too hot, as a share'],
    loadWear: [0.08, 0, 0.3, 0.01, 'Wear from rolling under load, compared with wear from sliding'],
    wear: [1, 0, 5, 0.05, 'How quickly tires wear, 1 = the laps above'],
    wearLoss: [0.03, 0, 0.2, 0.005, 'Grip lost by the time a tire has done the laps it is good for'],
    cliff: [0.16, 0, 1, 0.01, 'How quickly grip drops after that'],
    slickWater: [1.6, 0, 5, 0.1, 'How badly dry tires cope with water'],
    interWater: [0.42, 0, 2, 0.02, 'How badly intermediates cope with a lot of water'],
    wetWater: [0.12, 0, 2, 0.02, 'How badly wets cope with flooding'],
    edgeWater: [0.25, 0, 0.8, 0.01, 'Extra grip lost on wet curbs, grass and gravel'],
  },
  weather: {
    fillTime: [38, 5, 200, 1, 'How long rain takes to wet the road, s'],
    drainTime: [70, 5, 400, 5, 'How long standing water takes to drain, s'],
    dryTime: [420, 30, 2000, 10, 'How long a soaked road takes to dry with no cars, s'],
    lineDrying: [0.05, 0, 0.4, 0.005, 'Share of the water each passing car pushes off its lane'],
  },
  pits: {
    limit: [80, 40, 200, 5, 'Pit lane speed limit, km/h'],
    fastest: [2, 1, 10, 0.1, 'Quickest tire change, s'],
    slowest: [4, 1, 20, 0.1, 'Slowest tire change, s'],
  },
  rules: {
    warnings: [3, 0, 10, 1, 'Times off the track before each penalty'],
    trackLimits: [5, 0, 60, 1, 'Penalty for leaving the track too often, s'],
    falseStart: [5, 0, 60, 1, 'Penalty for moving before the lights go out, s'],
    contact: [5, 0, 60, 1, 'Penalty for hitting another car, s'],
    contactSpeed: [5, 1, 20, 0.5, 'Hit at which contact counts as unsafe, m/s'],
    pitSpeed: [5, 0, 60, 1, 'Penalty for speeding in the pit lane, s'],
    noStop: [30, 0, 120, 1, 'Penalty for not changing tires in a dry race that needs it, s'],
    stopFrom: [8, 1, 50, 1, 'Races of this many laps or more need a tire change when dry'],
  },
  surface: {
    curbGrip: [0.94, 0.5, 1, 0.01, 'Grip on curbs, as a share of road grip'],
    curbRipple: [0.16, 0, 0.6, 0.01, 'How hard curb ridges bounce the wheels'],
    grassGrip: [0.5, 0.2, 1, 0.01, 'Grip on grass, as a share of road grip'],
    grassDrag: [0.07, 0, 0.5, 0.01, 'Drag from grass, as a share of weight'],
    gravelGrip: [0.55, 0.2, 1, 0.01, 'Grip on gravel, as a share of road grip'],
    gravelDrag: [0.36, 0, 0.8, 0.01, 'Drag from gravel, as a share of weight'],
    pavingGrip: [0.88, 0.2, 1, 0.01, 'Grip on city paving beside the road, as a share of road grip'],
    sandGrip: [0.55, 0.2, 1, 0.01, 'Grip on desert sand, as a share of road grip'],
    sandDrag: [0.12, 0, 0.5, 0.01, 'Drag from desert sand, as a share of weight'],
    wallBounce: [0.2, 0, 0.8, 0.05, 'How much speed comes back off a wall'],
    wallScrape: [0.25, 0, 1, 0.05, 'Friction when sliding along a wall'],
  },
  brakes: {
    maxForce: [46_000, 10_000, 80_000, 1_000, 'Total brake force with the pedal on the floor, N'],
    frontShare: [0.57, 0.4, 0.8, 0.01, 'Share of braking done by the front wheels'],
  },
  steering: {
    maxAngle: [27, 10, 45, 1, 'Full steering lock at low speed, degrees'],
    slipReach: [1.12, 0.6, 2, 0.02, 'Full steering asks for this much of the front peak slip angle'],
    rate: [420, 60, 900, 10, 'Fastest the front wheels can turn, degrees per second'],
    slideLock: [42, 20, 60, 1, 'Furthest the front wheels can turn to catch a slide, degrees'],
    slideHelp: [0.9, 0, 1, 0.05, 'Slide help: share of a rear slide steered into for you'],
    slideHelpStart: [0.8, 0, 1.5, 0.05, 'Slide help starts at this share of the rear peak slip angle'],
    slideHold: [22, 10, 80, 1, 'Slide help: slide angle where steering further in stops working, degrees'],
  },
  help: {
    tractionLowSlip: [2.4, 1, 6, 0.1, 'Traction control LOW: wheelspin allowed, in peaks'],
    tractionHighSlip: [0.92, 0.5, 1.5, 0.02, 'Traction control HIGH: total rear slip allowed, in peaks'],
    brakeSlip: [0.92, 0.5, 1.5, 0.02, 'Brake help: total slip allowed while braking, in peaks'],
  },
  keyboard: {
    steerIn: [3.4, 0.5, 12, 0.1, 'Steering ramp toward a held key, full travel per second'],
    steerBack: [5.5, 0.5, 15, 0.1, 'Steering ramp back to center'],
    steerSpeedSoftening: [0.45, 0, 0.9, 0.05, 'How much slower the ramp gets at 300 km/h'],
    throttleUp: [3.2, 0.5, 15, 0.1, 'Throttle ramp up, full travel per second'],
    throttleDown: [8, 0.5, 20, 0.1, 'Throttle ramp down'],
    brakeUp: [5, 0.5, 20, 0.1, 'Brake ramp up'],
    brakeDown: [10, 0.5, 20, 0.1, 'Brake ramp down'],
  },
  gamepad: {
    deadzone: [0.08, 0, 0.3, 0.01, 'Stick travel ignored around center'],
    curve: [1.5, 1, 3, 0.05, '1 = linear, higher = finer near center'],
    smoothing: [9, 2, 30, 0.5, 'Fastest stick change passed to the car, full travel per second'],
    rumble: [0.8, 0, 1, 0.05, 'Rumble strength'],
  },
  camera: {
    distance: [6.4, 3, 14, 0.1, 'How far behind the car, m'],
    height: [2.1, 0.8, 6, 0.05, 'How high above the ground, m'],
    lookAhead: [5, 0, 15, 0.25, 'Aim point ahead of the car, m'],
    followSlide: [0.55, 0, 1, 0.05, '0 = stay behind the nose, 1 = look where the car is going'],
    turnTime: [0.13, 0.02, 0.6, 0.01, 'Camera swing lag, s'],
    stretch: [0.045, 0, 0.15, 0.005, 'Meters the camera drops back per m/s2 of acceleration'],
    fov: [58, 40, 90, 1, 'Field of view when stopped, degrees'],
    fovSpeed: [20, 0, 40, 1, 'Extra field of view at 300 km/h, degrees'],
    shake: [0.5, 0, 2, 0.05, 'Camera shake strength'],
  },
  graphics: {
    megapixels: [2.6, 0.5, 8, 0.1, 'Most pixels to draw, in millions. Lower is faster and softer. Applies when the window is resized'],
  },
  sound: {
    squeal: [0.5, 0, 1, 0.05, 'Tire squeal volume'],
    ground: [0.5, 0, 1, 0.05, 'Volume of curbs, gravel and wall hits'],
    squealStart: [0.8, 0.3, 2, 0.05, 'Slip where squeal begins, in peaks'],
  },
} as const satisfies Record<string, Record<string, Entry>>;

type Table = typeof table;
export type Config = { -readonly [G in keyof Table]: { -readonly [K in keyof Table[G]]: number } };

/** A fresh copy of the numbers above. Physics takes this as an argument and never reads globals. */
export function defaultConfig(): Config {
  const out: Record<string, Record<string, number>> = {};
  for (const [group, entries] of Object.entries(table)) {
    out[group] = {};
    for (const [key, entry] of Object.entries(entries)) out[group][key] = (entry as Entry)[0];
  }
  return out as Config;
}

export const configTable = table as Record<string, Record<string, Entry>>;

/** The simulation always advances in steps of exactly this length. Not tunable: replays depend on it. */
export const STEPS_PER_SECOND = 120;
export const STEP = 1 / STEPS_PER_SECOND;
/** Tire forces change faster than 120 Hz at walking pace, so each step is split into this many parts. */
export const SUBSTEPS = 4;
export const GRAVITY = 9.81;
