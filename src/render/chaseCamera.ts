import * as THREE from 'three';
import type { Config } from '../config';
import { slideAngle, speedOf, type CarState } from '../sim/car';
import { clamp, wrapAngle } from '../sim/math';

/** Follows behind the car, swinging partly toward where it is really going so slides read clearly. */
export class ChaseCamera {
  readonly camera = new THREE.PerspectiveCamera(58, 1, 0.2, 6000);
  private yaw = 0;
  private pull = 0;
  private time = 0;
  private fresh = true;

  /** Jump straight into place, for example after a reset. */
  snap(): void {
    this.fresh = true;
  }

  update(car: CarState, x: number, y: number, heading: number, slideAmount: number, dt: number, c: Config): void {
    const k = c.camera;
    const speed = speedOf(car);
    const fast = clamp(speed / (300 / 3.6), 0, 1.2);
    // Fade the slide out past 60 degrees so a spin does not whip the view around.
    const slide = slideAngle(car);
    const readable = clamp((speed - 3) / 6, 0, 1) * clamp(2 - Math.abs(slide) / (Math.PI / 3), 0, 1);
    const target = heading + slide * k.followSlide * readable;
    if (this.fresh) {
      this.yaw = target;
      this.pull = 0;
      this.fresh = false;
    }
    this.yaw += wrapAngle(target - this.yaw) * (1 - Math.exp(-dt / k.turnTime));
    this.pull += (car.accelLong * k.stretch - this.pull) * (1 - Math.exp(-dt / 0.25));

    const back = k.distance + clamp(this.pull, -1.2, 1.2);
    const cos = Math.cos(this.yaw);
    const sin = Math.sin(this.yaw);

    this.time += dt;
    const buzz = k.shake * (0.012 * fast * fast + 0.02 * slideAmount);
    const t = this.time;
    const sx = buzz * (Math.sin(t * 61) + Math.sin(t * 97 + 1.3));
    const sy = buzz * (Math.sin(t * 73 + 0.7) + Math.sin(t * 113));

    this.camera.position.set(x - cos * back - sin * sx, k.height + sy, -(y - sin * back + cos * sx));
    this.camera.lookAt(x + cos * k.lookAhead, 0.75 + sy * 0.6, -(y + sin * k.lookAhead));
    const fov = k.fov + k.fovSpeed * Math.min(1, fast * fast * 0.4 + fast * 0.6);
    if (Math.abs(fov - this.camera.fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
