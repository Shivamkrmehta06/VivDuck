// Picks how much to draw. Starts at the best level and steps down while
// frames are slow; below the last level the scene gives up (the page then
// keeps its drawn pond).
export const LEVELS = [
  { scale: 1.5, volumetric: true, ssrSteps: 36 },
  { scale: 1, volumetric: true, ssrSteps: 28 },
  { scale: 0.75, volumetric: true, ssrSteps: 20 },
  { scale: 0.75, volumetric: false, ssrSteps: 20 },
  { scale: 0.6, volumetric: false, ssrSteps: 0 },
];

const WINDOW = 45; // frames per decision
const WARMUP = 20; // shaders compile in the first ones
const PAUSED_MS = 400; // longer gaps are the browser holding the page back
const SLOW_MS = 24; // under about 42 frames a second

export class Quality {
  constructor(level = 0) {
    this.level = level;
    this.failed = false;
    this.reset();
  }
  get settings() {
    return LEVELS[this.level];
  }
  /** Forget measured frames (after a resize, a pause or a level change). */
  reset() {
    this.skip = WARMUP;
    this.times = [];
  }
  /** Adds one frame time in ms. Returns true when the level changed or it gave up. */
  frame(ms) {
    if (this.failed || ms > PAUSED_MS) return false;
    if (this.skip > 0) {
      this.skip--;
      return false;
    }
    this.times.push(ms);
    if (this.times.length < WINDOW) return false;
    const median = this.times.sort((a, b) => a - b)[WINDOW >> 1];
    this.reset();
    if (median <= SLOW_MS) return false;
    if (this.level === LEVELS.length - 1) this.failed = true;
    else this.level++;
    return true;
  }
}
