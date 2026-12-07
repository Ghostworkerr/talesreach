import { MOVE_STEP_SECONDS, stepMovement, type CollisionGrid, type Predictor, type Vec2 } from "@talesreach/shared";

/** One movement step's length (the server moves us in these). */
export const STEP_MS = MOVE_STEP_SECONDS * 1000;
/** Never send more than this many steps in one frame (a long hitch shouldn't fling you). */
export const MAX_STEPS_PER_FRAME = 2;

/**
 * Fixed-rate movement input, shared by every renderer (3D upgrade, step 1). One "input" message
 * per server step while a direction is held; starts counting the moment you press, finishes a
 * mostly-done step when you let go. The predictor moves you locally at the same time.
 */
export class InputStepper {
  private accumulator = 0;
  private dir: Vec2 = { x: 0, y: 0 };

  /** Advance by `deltaMs` with `want` held; returns the inputs to send (in order). */
  step(predictor: Predictor, want: Vec2, deltaMs: number): { seq: number; x: number; y: number }[] {
    const out: { seq: number; x: number; y: number }[] = [];
    if (want.x === 0 && want.y === 0) {
      // Let go: finish a step that was mostly done, so you don't slide back.
      const wasMoving = this.dir.x !== 0 || this.dir.y !== 0;
      if (wasMoving && this.accumulator >= STEP_MS / 2) out.push(predictor.push(this.dir));
      this.accumulator = 0;
      this.dir = { x: 0, y: 0 };
      return out;
    }
    this.dir = want;
    this.accumulator = Math.min(this.accumulator + deltaMs, STEP_MS * MAX_STEPS_PER_FRAME);
    while (this.accumulator >= STEP_MS) {
      this.accumulator -= STEP_MS;
      out.push(predictor.push(want));
    }
    return out;
  }

  /** Where to draw me this frame: the predicted spot plus the part of the step in progress. */
  ahead(predictor: Predictor, grid?: CollisionGrid): Vec2 {
    return stepMovement(predictor.position, this.dir, this.accumulator / 1000, grid);
  }

  /** The direction currently held (for facing and walk animation). */
  get direction(): Vec2 {
    return this.dir;
  }

  reset() {
    this.accumulator = 0;
    this.dir = { x: 0, y: 0 };
  }
}
