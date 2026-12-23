/** Keeps the game smooth by drawing fewer pixels when the computer cannot keep up. */
export class Governor {
  /** Share of the chosen resolution, along each side. */
  scale = 1;
  private slowFor = 0;
  private average = 1 / 60;
  private rest = 2;

  /** Tell it how long the last frame took, s. Returns true when the scale changed. */
  frame(dt: number): boolean {
    if (dt <= 0 || dt > 0.25) { this.slowFor = 0; return false; } // the window was hidden
    this.average += (dt - this.average) * 0.05;
    if ((this.rest -= dt) > 0) return false;
    this.slowFor = this.average > 1 / 54 ? this.slowFor + dt : 0;
    if (this.slowFor < 1.5 || this.scale <= 0.5) return false;
    this.scale = Math.max(0.5, this.scale * 0.88);
    this.slowFor = 0;
    this.rest = 1.5;
    return true;
  }

  reset(): void {
    this.scale = 1;
    this.slowFor = 0;
    this.rest = 2;
    this.average = 1 / 60;
  }
}
