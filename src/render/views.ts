/** Cameras that ride on the car: the driver's eyes, inside the helmet, and above the engine. */
import * as THREE from 'three';
import type { Config } from '../config';
import { speedOf, type CarState } from '../sim/car';
import { clamp } from '../sim/math';
import { standOn, type CarPlace } from './carModel';

export type RidingView = 'cockpit' | 'helmet' | 'onboard' | 'back';

const SEATS: Record<RidingView, { at: [number, number, number]; pitch: number; fov: number }> = {
  cockpit: { at: [-0.03, 0.845, 0], pitch: -0.075, fov: 62 },
  helmet: { at: [0.02, 0.835, 0], pitch: -0.065, fov: 70 },
  onboard: { at: [-0.42, 1.2, 0], pitch: -0.13, fov: 66 },
  back: { at: [-2.75, 1.05, 0], pitch: -0.05, fov: 60 },
};

export class RidingCamera {
  private readonly body = new THREE.Matrix4();
  private readonly look = new THREE.Matrix4();
  private time = 0;
  private headTurn = 0;
  private headTilt = 0;
  private headX = 0;
  private headY = 0;
  private kick = 0;

  snap(): void {
    this.headTurn = this.headTilt = this.headX = this.headY = this.kick = 0;
  }

  update(camera: THREE.PerspectiveCamera, view: RidingView, car: CarState, at: CarPlace, roughness: number, dt: number, c: Config): void {
    const seat = SEATS[view];
    const speed = speedOf(car);
    const fast = clamp(speed / (300 / 3.6), 0, 1.2);
    const ease = (now: number, to: number, time: number) => now + (to - now) * (1 - Math.exp(-dt / time));
    this.time += dt;
    const t = this.time;
    const moving = view === 'helmet';
    // A driver looks into the corner, and the head is pushed outward and forward by the forces.
    const cornering = clamp(car.yawRate * 0.42 + car.steerAngle * 0.35, -0.34, 0.34) * clamp(speed / 14, 0, 1);
    this.headTurn = ease(this.headTurn, moving ? cornering : view === 'cockpit' ? cornering * 0.35 : 0, 0.14);
    this.headTilt = ease(this.headTilt, moving ? clamp(-car.accelSide * 0.0021, -0.09, 0.09) : 0, 0.12);
    this.headX = ease(this.headX, moving ? clamp(-car.accelLong * 0.0011, -0.03, 0.045) : 0, 0.09);
    this.headY = ease(this.headY, moving ? clamp(-car.accelSide * 0.0009, -0.03, 0.03) : 0, 0.1);
    this.kick = ease(this.kick, clamp(-car.accelLong * 0.0011, -0.02, 0.045) * (moving ? 1 : 0.35), 0.08);
    const shake = c.camera.shake * (0.0016 * fast * fast + 0.0085 * roughness) * (moving ? 1.5 : 1);
    const sx = shake * (Math.sin(t * 71) + 0.7 * Math.sin(t * 117 + 1));
    const sy = shake * (Math.sin(t * 83 + 0.4) + 0.7 * Math.sin(t * 127));

    standOn(at, this.body);
    const [x, y, z] = seat.at;
    const back = view === 'back' ? Math.PI : 0;
    // The camera looks along -z, and the car points along +x.
    this.look.makeRotationFromEuler(new THREE.Euler(seat.pitch - this.kick + sy * 0.5, -Math.PI / 2 + this.headTurn + back, this.headTilt, 'YXZ'));
    this.look.setPosition(x + this.headX, y + sy, z + this.headY * -1 + sx);
    this.body.multiply(this.look);
    this.body.decompose(camera.position, camera.quaternion, camera.scale);
    const fov = seat.fov + (view === 'back' ? 0 : 9 * fast * fast);
    if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
  }
}
