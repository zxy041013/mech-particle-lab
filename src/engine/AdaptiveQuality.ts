/**
 * Adaptive render quality.
 *
 * Turning the webcam on makes MediaPipe compete with the 200k-particle renderer for the same GPU
 * (and main thread). On laptops that can halve the frame rate, which makes every gesture feel
 * sluggish. This watches the real frame rate and steps the render resolution and particle count
 * down until interaction is smooth again, and back up when there is headroom.
 */
export interface QualityLevel {
  /** Max canvas pixel ratio (fill-rate is the dominant cost of large point sprites) */
  dprCap: number;
  /** Max active particles (buffers are shuffled, so any prefix still covers every part evenly) */
  particleCap: number;
}

export const QUALITY_LEVELS: QualityLevel[] = [
  { dprCap: 2.0, particleCap: 200000 },
  { dprCap: 1.5, particleCap: 160000 },
  { dprCap: 1.25, particleCap: 120000 },
  { dprCap: 1.0, particleCap: 90000 },
];

const LOW_FPS = 42;
const HIGH_FPS = 56;
const LOW_WINDOWS_TO_DROP = 3; // 3 consecutive 1-second windows below LOW_FPS
const HIGH_WINDOWS_TO_RAISE = 10; // 10 consecutive seconds above HIGH_FPS
const RETRY_FAILED_LEVEL_AFTER = 45; // s before trying a level that was too slow again

export class AdaptiveQuality {
  public level = 0;
  /** Frame rate measured over the last complete 1-second window */
  public lastFps = 0;

  private clock = 0;
  private windowTime = 0;
  private windowFrames = 0;
  private lowWindows = 0;
  private highWindows = 0;
  private lastChangeAt = -Infinity;
  private abandonedAt = new Map<number, number>();

  /** Feed the real interval of every rendered frame (seconds). Returns true when the level changed. */
  public update(frameSec: number): boolean {
    this.clock += frameSec;
    if (frameSec > 1) {
      // Tab switch, breakpoint, window drag: not representative, restart the window
      this.windowTime = 0;
      this.windowFrames = 0;
      return false;
    }
    this.windowTime += frameSec;
    this.windowFrames++;
    if (this.windowTime < 1) return false;

    const fps = this.windowFrames / this.windowTime;
    this.lastFps = fps;
    this.windowTime = 0;
    this.windowFrames = 0;

    if (fps < LOW_FPS) {
      this.lowWindows++;
      this.highWindows = 0;
    } else if (fps > HIGH_FPS) {
      this.highWindows++;
      this.lowWindows = 0;
    } else {
      this.lowWindows = 0;
      this.highWindows = 0;
    }

    const sinceChange = this.clock - this.lastChangeAt;
    if (this.lowWindows >= LOW_WINDOWS_TO_DROP && this.level < QUALITY_LEVELS.length - 1 && sinceChange > 3) {
      this.abandonedAt.set(this.level, this.clock);
      this.level++;
      this.lastChangeAt = this.clock;
      this.lowWindows = 0;
      return true;
    }
    if (this.highWindows >= HIGH_WINDOWS_TO_RAISE && this.level > 0 && sinceChange > 10) {
      const target = this.level - 1;
      const abandoned = this.abandonedAt.get(target);
      if (abandoned === undefined || this.clock - abandoned > RETRY_FAILED_LEVEL_AFTER) {
        this.level = target;
        this.lastChangeAt = this.clock;
        this.highWindows = 0;
        return true;
      }
    }
    return false;
  }

  public get current(): QualityLevel {
    return QUALITY_LEVELS[this.level];
  }
}
