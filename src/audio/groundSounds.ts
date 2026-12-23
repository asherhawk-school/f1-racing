/** Sounds the car makes against the ground: tire squeal, curbs, gravel and walls. */
import type { Config } from '../config';
import { WHEELS, speedOf, type CarState } from '../sim/car';
import { CURB, GRASS, GRAVEL } from '../sim/ground';
import { clamp } from '../sim/math';

export class GroundSounds {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private tones: { filter: BiquadFilterNode; gain: GainNode; base: number; share: number }[] = [];
  private scrub!: GainNode;
  private curb!: { tone: OscillatorNode; gain: GainNode };
  private loose!: GainNode;
  private thump!: GainNode;
  muted = false;

  /** Browsers only allow sound after a key press or click. */
  start(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const ctx = (this.ctx = new AudioContext());
    this.master = new GainNode(ctx, { gain: 0.5 });
    this.master.connect(new DynamicsCompressorNode(ctx, { threshold: -14 })).connect(ctx.destination);
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const noise = new AudioBufferSourceNode(ctx, { buffer, loop: true });
    for (const [base, Q, share] of [[760, 22, 1], [1130, 26, 0.7], [1720, 20, 0.3]]) {
      const filter = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: base, Q });
      const gain = new GainNode(ctx, { gain: 0 });
      noise.connect(filter).connect(gain).connect(this.master);
      this.tones.push({ filter, gain, base, share });
    }
    // The dull roar of rubber dragging over stones.
    this.scrub = new GainNode(ctx, { gain: 0 });
    noise.connect(new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 420, Q: 0.4 })).connect(this.scrub).connect(this.master);
    // Curb ridges hum at the rate the wheels cross them.
    const tone = new OscillatorNode(ctx, { type: 'sawtooth', frequency: 30 });
    this.curb = { tone, gain: new GainNode(ctx, { gain: 0 }) };
    tone.connect(new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 260 })).connect(this.curb.gain).connect(this.master);
    tone.start();
    this.loose = new GainNode(ctx, { gain: 0 });
    noise.connect(new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 1500, Q: 0.5 })).connect(this.loose).connect(this.master);
    this.thump = new GainNode(ctx, { gain: 0 });
    noise.connect(new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 170, Q: 1.2 })).connect(this.thump).connect(this.master);
    noise.start();
  }

  /** A wall hit. speed is how fast the car went into it, m/s. */
  hit(speed: number, c: Config): void {
    if (!this.ctx || this.muted || speed < 1) return;
    const now = this.ctx.currentTime;
    const g = this.thump.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(clamp(speed / 12, 0.15, 1) * 5 * c.sound.ground, now);
    g.exponentialRampToValueAtTime(0.001, now + 0.35);
    g.setValueAtTime(0, now + 0.36);
  }

  update(car: CarState, c: Config, paused: boolean): void {
    if (!this.ctx) return;
    const speed = speedOf(car);
    let loud = 0;
    let slip = 0;
    let ridges = 0;
    let scatter = 0;
    for (const i of WHEELS) {
      const w = car.wheels[i];
      if (w.surface === CURB) ridges++;
      if (w.surface === GRASS) scatter += 0.4;
      if (w.surface === GRAVEL) scatter += 1;
      if (w.surface === GRASS || w.surface === GRAVEL) continue; // no squeal without tarmac
      const moving = clamp(Math.max(speed, Math.abs(w.spin) * c.tire.radius) / 8, 0, 1);
      const level = clamp((w.slip - c.sound.squealStart) / 1.2, 0, 1) * clamp(w.load / 2500, 0, 1) * moving;
      loud = Math.max(loud, level);
      slip = Math.max(slip, level * Math.min(w.slip, 6));
    }
    const volume = this.muted || paused ? 0 : c.sound.squeal;
    const now = this.ctx.currentTime;
    const pitch = 0.9 + 0.05 * slip + 0.12 * clamp(speed / 60, 0, 1);
    for (const t of this.tones) {
      t.gain.gain.setTargetAtTime(volume * t.share * loud * 5, now, 0.04);
      t.filter.frequency.setTargetAtTime(t.base * pitch, now, 0.05);
    }
    this.scrub.gain.setTargetAtTime(volume * loud * 0.5, now, 0.05);
    const ground = this.muted || paused ? 0 : c.sound.ground;
    const rolling = clamp(speed / 30, 0, 1);
    this.curb.tone.frequency.setTargetAtTime(clamp(speed / 0.9, 12, 110), now, 0.03);
    this.curb.gain.gain.setTargetAtTime(ground * rolling * Math.min(1, ridges / 2) * 0.5, now, 0.015);
    this.loose.gain.setTargetAtTime(ground * rolling * Math.min(1, scatter / 2) * 0.55, now, 0.03);
  }
}
