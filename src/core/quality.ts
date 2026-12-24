import { clamp } from './math';

export type Graphics = 'auto' | 'fast' | 'pretty';

/** Steps from lightest to richest. `pixels` caps how many pixels the 3D scene is drawn with. */
export const LEVELS = [
  { pixels: 480_000, samples: 2, shadow: 1024, flakes: 0.45 },
  { pixels: 700_000, samples: 2, shadow: 1024, flakes: 0.6 },
  { pixels: 920_000, samples: 2, shadow: 1024, flakes: 0.8 },
  { pixels: 1_300_000, samples: 4, shadow: 2048, flakes: 1 },
  { pixels: 2_100_000, samples: 4, shadow: 2048, flakes: 1 },
  { pixels: 3_700_000, samples: 4, shadow: 2048, flakes: 1 },
] as const;

/**
 * Watches the frame time and picks the richest level the machine can hold.
 * A level that proved too slow is tried again after a calm while, and each time that takes longer,
 * so the picture recovers from a passing slowdown but does not keep changing.
 */
export class QualityGovernor {
  level: number;
  private ceiling = LEVELS.length - 1;
  private times: number[] = [];
  private hold = 4;
  /** Calm batches (of 45 frames) to wait before giving a slow level another chance. */
  private patience = 24;
  private calm = 0;
  /** Typical frame time just before the last step down, to check that it helped. */
  private before = 0;
  private steps = 0;
  private slow = 0;
  private capped = false;
  private gpu: GpuTimer;

  constructor(
    gl: WebGL2RenderingContext,
    public mode: Graphics,
    startLevel: number,
    private onChange: (level: number) => void,
  ) {
    this.gpu = new GpuTimer(gl);
    // Without a way to see how busy the graphics chip is (Firefox, Safari), start a step lighter.
    this.level = this.fixedLevel() ?? Math.max(0, startLevel - (this.gpu.available ? 0 : 1));
  }

  /** Wrap the drawing of a frame, so its cost on the graphics chip can be measured. */
  measure(draw: () => void): void {
    this.gpu.measure(draw);
  }

  /** The graphics context was lost and is back. */
  recover(): void {
    this.gpu.restart();
    this.pause(2);
  }

  private fixedLevel(): number | null {
    return this.mode === 'fast' ? 1 : this.mode === 'pretty' ? 4 : null;
  }

  setMode(mode: Graphics): void {
    this.mode = mode;
    this.ceiling = LEVELS.length - 1;
    this.capped = false;
    this.before = 0;
    this.apply(this.fixedLevel() ?? 2);
  }

  /** Ignore the next moments, e.g. while something heavy loads. */
  pause(seconds: number): void {
    this.hold = Math.max(this.hold, seconds);
    this.times.length = 0;
  }

  private apply(level: number): void {
    level = clamp(level, 0, LEVELS.length - 1);
    this.pause(1.2);
    this.calm = 0;
    this.slow = 0;
    if (level === this.level) return;
    this.level = level;
    this.gpu.reset();
    this.onChange(level);
  }

  tick(rawDt: number): void {
    if (this.mode !== 'auto') return;
    if (rawDt > 0.25) return this.pause(1); // the tab was hidden
    if (this.hold > 0) {
      this.hold -= rawDt;
      return;
    }
    this.times.push(rawDt);
    if (this.times.length < 45) return;
    const sorted = this.times.sort((a, b) => a - b);
    const typical = sorted[Math.floor(sorted.length * 0.6)];
    this.times = [];
    const gpu = this.gpu.typical();
    // Browsers also slow pages down on their own (battery saver, hidden windows).
    // Drawing with fewer pixels would not help then, so check who is really to blame.
    if (this.before && typical > this.before * 0.88 && gpu === null) {
      if (this.level > 0 && this.steps < 2) {
        this.steps += 1;
        this.apply(this.level - 1);
        return;
      }
      // Two lighter levels made no difference: the limit lies elsewhere, so go back to the nicer picture.
      this.capped = true;
      this.before = 0;
      this.ceiling = this.level + this.steps;
      this.apply(this.ceiling);
      return;
    }
    if (this.before) this.ceiling = Math.min(this.ceiling, this.level);
    this.before = 0;
    const busy = gpu === null ? !this.capped : gpu > 0.0135;
    if (typical > 0.0235 && busy && this.level > 0) {
      this.slow += 1;
      if (this.slow < 2) return; // a single stutter is no reason to change the picture
      const steps = typical > 0.045 && this.level > 1 && gpu !== null ? 2 : 1;
      this.ceiling = this.level - 1;
      this.before = typical;
      this.steps = steps;
      this.apply(this.level - steps);
      return;
    }
    this.slow = 0;
    if (typical < 0.0185 && (gpu === null || gpu < typical * 0.72)) {
      this.calm += 1;
      if (this.calm >= 5 && this.level < this.ceiling) this.apply(this.level + 1);
      else if (this.calm >= this.patience && this.level < LEVELS.length - 1 && (gpu === null || gpu < 0.0115)) {
        this.patience = Math.min(this.patience * 4, 1600);
        this.ceiling = this.level + 1;
        this.apply(this.level + 1);
      }
    } else {
      this.calm = 0;
    }
  }
}

/** Reads how long the graphics chip works on a frame, where the browser allows it. */
class GpuTimer {
  private ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  private pending: WebGLQuery | null = null;
  private results: number[] = [];
  private skip = 0;

  constructor(private gl: WebGL2RenderingContext) {
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  }

  get available(): boolean {
    return this.ext !== null;
  }

  measure(draw: () => void): void {
    const { gl, ext } = this;
    if (ext && this.pending && gl.getQueryParameter(this.pending, gl.QUERY_RESULT_AVAILABLE)) {
      if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) {
        this.results.push(gl.getQueryParameter(this.pending, gl.QUERY_RESULT) / 1e9);
        if (this.results.length > 9) this.results.shift();
      }
      gl.deleteQuery(this.pending);
      this.pending = null;
      this.skip = 4;
    }
    if (!ext || this.pending || this.skip-- > 0) return draw();
    const query = gl.createQuery();
    if (!query) return draw();
    gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
    draw();
    gl.endQuery(ext.TIME_ELAPSED_EXT);
    this.pending = query;
  }

  /** Middle value of the recent frames in seconds, or null when unknown. */
  typical(): number | null {
    if (this.results.length < 5) return null;
    return [...this.results].sort((a, b) => a - b)[this.results.length >> 1];
  }
  reset(): void {
    this.results.length = 0;
  }
  restart(): void {
    this.reset();
    this.pending = null;
    this.ext = this.gl.getExtension('EXT_disjoint_timer_query_webgl2');
  }
}
