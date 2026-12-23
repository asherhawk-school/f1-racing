/** Everything you hear, mixed together: engines, tires and ground, wind, rain and the crowd. */
import type { Config } from '../config';
import { settings } from '../settings';
import { speedOf, type CarState } from '../sim/car';
import { REVERSE, gearTop, rpmOf } from '../sim/gears';
import { clamp } from '../sim/math';
import { LOOP_RPM, engineLoop } from './engineLoop';
import { GroundSounds } from './groundSounds';

export interface HeardCar { car: CarState; throttle: number }
export interface Surroundings {
  /** Where the listener is, in scene coordinates, and which way is right. */
  ear: { x: number; y: number; z: number };
  right: { x: number; z: number };
  /** How close the grandstand is, 0 to 1. */
  crowd: number;
  rain: number;
  /** Riding on the car or watching from beside the track. */
  outside: boolean;
}

/** Other engines heard at once, nearest first. */
const VOICES = 4;
const SOUND_SPEED = 343;

interface Voice { on: AudioBufferSourceNode; off: AudioBufferSourceNode | null; onGain: GainNode; offGain: GainNode | null; tone: BiquadFilterNode; gain: GainNode; pan: StereoPannerNode }

export class Sounds {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private engineBus!: GainNode;
  private aroundBus!: GainNode;
  private readonly ground = new GroundSounds();
  private mine!: Voice;
  private whine!: { tone: OscillatorNode; gain: GainNode };
  private others: Voice[] = [];
  private wind!: { filter: BiquadFilterNode; gain: GainNode };
  private rain!: GainNode;
  private crowd!: { gain: GainNode; roar: GainNode };
  private lastGear = 1;
  muted = false;

  /** Browsers only allow sound after a key press or click. */
  start(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    this.build((this.ctx = new AudioContext()));
  }

  /** Separate from `start`, so a check can run the same sounds without speakers. */
  build(ctx: BaseAudioContext): void {
    this.ctx = ctx as AudioContext;
    this.master = new GainNode(ctx, { gain: 0 });
    this.master.connect(new DynamicsCompressorNode(ctx, { threshold: -12, ratio: 6, attack: 0.004, release: 0.18 })).connect(ctx.destination);
    this.engineBus = new GainNode(ctx, { gain: 1 });
    this.aroundBus = new GainNode(ctx, { gain: 1 });
    this.engineBus.connect(this.master);
    this.aroundBus.connect(this.master);

    const loop = (load: number) => {
      const samples = engineLoop(ctx.sampleRate, load);
      const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
      buffer.copyToChannel(samples, 0);
      return buffer;
    };
    const [open, closed] = [loop(1), loop(0)];
    const voice = (full: boolean): Voice => {
      const gain = new GainNode(ctx, { gain: 0 });
      const pan = new StereoPannerNode(ctx);
      const tone = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 2000, Q: 0.5 });
      const source = (buffer: AudioBuffer) => {
        const node = new AudioBufferSourceNode(ctx, { buffer, loop: true });
        const level = new GainNode(ctx, { gain: 0 });
        node.connect(level).connect(tone);
        node.start(0, Math.random() * buffer.duration);
        return [node, level] as const;
      };
      const [on, onGain] = source(open);
      const [off, offGain] = full ? source(closed) : [null, null];
      tone.connect(gain).connect(pan).connect(this.engineBus);
      return { on, off, onGain, offGain, tone, gain, pan };
    };
    this.mine = voice(true);
    this.others = Array.from({ length: VOICES }, () => voice(false));
    const tone = new OscillatorNode(ctx, { type: 'triangle', frequency: 2000 });
    this.whine = { tone, gain: new GainNode(ctx, { gain: 0 }) };
    tone.connect(this.whine.gain).connect(this.engineBus);
    tone.start();

    const buffer = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const noise = new AudioBufferSourceNode(ctx, { buffer, loop: true });
    noise.start();
    const filter = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 500, Q: 0.6 });
    this.wind = { filter, gain: new GainNode(ctx, { gain: 0 }) };
    noise.connect(filter).connect(this.wind.gain).connect(this.aroundBus);
    this.rain = new GainNode(ctx, { gain: 0 });
    noise.connect(new BiquadFilterNode(ctx, { type: 'highpass', frequency: 2600 })).connect(this.rain).connect(this.aroundBus);
    // Thousands of voices: noise shaped like vowels that swells and fades unevenly.
    this.crowd = { gain: new GainNode(ctx, { gain: 0 }), roar: new GainNode(ctx, { gain: 0.6 }) };
    const mouths = new GainNode(ctx, { gain: 1 });
    for (const [frequency, Q, gain] of [[520, 2.2, 1], [900, 3, 0.7], [1500, 3.5, 0.3]]) noise.connect(new BiquadFilterNode(ctx, { type: 'bandpass', frequency, Q })).connect(new GainNode(ctx, { gain })).connect(mouths);
    mouths.connect(this.crowd.roar).connect(this.crowd.gain).connect(this.aroundBus);
    for (const [frequency, gain] of [[0.23, 0.12], [0.61, 0.08], [3.7, 0.05]]) {
      const swell = new OscillatorNode(ctx, { frequency });
      swell.connect(new GainNode(ctx, { gain })).connect(this.crowd.roar.gain);
      swell.start();
    }
    this.ground.build(ctx, this.master, noise);
  }

  hit(speed: number, c: Config): void {
    if (this.ctx && !this.muted) this.ground.hit(speed, c, settings.volume.tires);
  }

  /** The crowd jumps up. strength 0 to 1. */
  cheer(strength: number): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const g = this.crowd.gain.gain;
    g.cancelScheduledValues(now);
    g.setTargetAtTime(0.5 * strength, now, 0.15);
    g.setTargetAtTime(0, now + 1.8, 1.2);
    this.cheering = now + 3.5;
  }
  private cheering = 0;

  update(me: HeardCar, others: readonly HeardCar[], around: Surroundings, c: Config, paused: boolean): void {
    const { ctx } = this;
    if (!ctx) return;
    const now = ctx.currentTime;
    const { volume } = settings;
    const to = (p: AudioParam, v: number, time = 0.04) => p.setTargetAtTime(v, now, time);
    to(this.master.gain, this.muted || paused ? 0 : volume.all, 0.03);
    to(this.engineBus.gain, volume.engine);
    to(this.aroundBus.gain, volume.around);
    this.ground.update(me.car, c, volume.tires);

    // --- Engines ---
    const wheelSpeed = (car: CarState) => ((car.wheels[2].spin + car.wheels[3].spin) / 2) * c.tire.radius;
    const share = (h: HeardCar) => rpmOf(h.car.gear, wheelSpeed(h.car), h.throttle, c) / c.gearbox.redline;
    const { car, throttle } = me;
    const rev = share(me);
    const far = around.outside ? Math.hypot(car.x - around.ear.x, -car.y - around.ear.z) : 0;
    const near = 1 / (1 + far / 14);
    const bend = around.outside ? this.doppler(car, around) : 1;
    for (const node of [this.mine.on, this.mine.off!]) to(node.playbackRate, ((rev * c.gearbox.redline) / LOOP_RPM) * bend, 0.012);
    to(this.mine.onGain.gain, 0.12 + 0.88 * throttle, 0.03);
    to(this.mine.offGain!.gain, 0.75 * (1 - throttle), 0.05);
    to(this.mine.tone.frequency, 900 + 8500 * rev * (0.25 + 0.75 * throttle) * (0.3 + 0.7 * near), 0.04);
    to(this.mine.gain.gain, (0.2 + 0.34 * rev) * (0.6 + 0.4 * throttle) * near, 0.03);
    to(this.mine.pan.pan, around.outside ? this.side(car, around, far) : 0);
    to(this.whine.tone.frequency, 900 + (wheelSpeed(car) / gearTop(8, c)) * 3300, 0.03);
    to(this.whine.gain.gain, around.outside ? 0 : 0.012 * clamp(speedOf(car) / 50, 0, 1) * (0.4 + 0.6 * throttle));
    if (car.gear !== this.lastGear) {
      // The engine is cut for a moment while the next gear goes in.
      if (car.gear > this.lastGear && this.lastGear !== REVERSE) {
        const g = this.mine.onGain.gain;
        g.setTargetAtTime(0.1, now, 0.004);
        g.setTargetAtTime(0.12 + 0.88 * throttle, now + 0.045, 0.01);
      }
      this.lastGear = car.gear;
    }
    const closest = others.map((h) => ({ h, away: Math.hypot(h.car.x - around.ear.x, -h.car.y - around.ear.z) })).sort((a, b) => a.away - b.away);
    this.others.forEach((v, k) => {
      const one = closest[k];
      if (!one || one.away > 260) return void to(v.gain.gain, 0);
      const r = share(one.h);
      to(v.on.playbackRate, ((r * c.gearbox.redline) / LOOP_RPM) * this.doppler(one.h.car, around), 0.03);
      to(v.onGain.gain, 0.35 + 0.65 * one.h.throttle, 0.05);
      to(v.tone.frequency, 500 + 6500 * r / (1 + one.away / 40), 0.05);
      to(v.gain.gain, (0.42 * (0.4 + 0.6 * r)) / (1 + one.away / 9) ** 1.15, 0.05);
      to(v.pan.pan, this.side(one.h.car, around, one.away));
    });

    // --- Around ---
    const speed = around.outside ? 0 : speedOf(car);
    to(this.wind.filter.frequency, 280 + speed * 11);
    to(this.wind.gain.gain, 0.34 * clamp(speed / 95, 0, 1.1) ** 2, 0.08);
    to(this.rain.gain, 0.055 * around.rain * (1 + speed / 60), 0.2);
    if (now > this.cheering) to(this.crowd.gain.gain, 0.16 * around.crowd, 0.4);
  }

  /** Engines coming closer sound higher, and going away lower. */
  private doppler(car: CarState, { ear }: Surroundings): number {
    const dx = ear.x - car.x;
    const dy = -ear.z - car.y;
    const away = Math.hypot(dx, dy) || 1;
    return clamp(SOUND_SPEED / (SOUND_SPEED - (car.vx * dx + car.vy * dy) / away), 0.75, 1.35);
  }

  private side(car: CarState, { ear, right }: Surroundings, away: number): number {
    return clamp(((car.x - ear.x) * right.x + (-car.y - ear.z) * right.z) / Math.max(6, away), -1, 1) * 0.8;
  }
}
