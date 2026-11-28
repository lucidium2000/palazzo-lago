/**
 * The frame-time governor: in VR a dropped frame is felt, not just seen, so if
 * the headset keeps missing its frame budget the game steps its cost down one
 * notch at a time, and creeps back up only after a long stretch of smooth
 * frames.
 *
 * It watches the time between frames. In VR the frame loop is locked to the
 * display, so a smooth headset shows exactly the display's period (11 ms at
 * 90 Hz, 13.9 ms at 72 Hz) and a struggling one shows whole missed periods
 * (22, 28 ms). It works in half-second windows:
 *  - down a step when two windows in a row average over 1.2× the period
 *    (about one frame in five missed), then waits a moment for it to settle;
 *  - up a step after `upAfter` seconds without a bad window. If the step up
 *    brings the misses straight back, the wait before the next try doubles
 *    (up to two minutes), so it never flickers between two levels.
 * The display's period is the session's own frame rate when known; otherwise
 * 60 Hz at first (no headset runs slower), then the fastest window seen (the
 * frame loop can't run faster than the display).
 * Hitches (a frame over a quarter second: loading, a shader compiling) are ignored.
 *
 * Mid-session it only touches what changes without a restart (see GOV_STEPS):
 * the WebXR viewport scale (the part of the framebuffer drawn into), shadow
 * map updates, and how eagerly small far details are skipped.
 */

export interface GovStep {
  /** WebXR viewport scale (1 = the full framebuffer). */
  viewport: number;
  /** Keep re-rendering the shadow map every frame (tiers with shadows only). */
  shadows: boolean;
  /** Multiplier on the culler's tiny-detail thresholds (more = more small far things skipped). */
  detail: number;
}

/** Level 0 is the tier as built; each level costs less than the one before. */
export const GOV_STEPS: readonly GovStep[] = [
  { viewport: 1, shadows: true, detail: 1 },
  { viewport: 0.9, shadows: true, detail: 1 },
  { viewport: 0.9, shadows: false, detail: 1.4 },
  { viewport: 0.8, shadows: false, detail: 1.4 },
  { viewport: 0.8, shadows: false, detail: 1.8 },
  { viewport: 0.7, shadows: false, detail: 1.8 },
  { viewport: 0.6, shadows: false, detail: 2.2 },
];

/** Without a known frame rate: judge against 60 Hz until a faster window shows the display is faster. */
const ASSUMED_MS = 1000 / 60;

export interface GovernorOpts {
  /** The display's frame period (ms), when the session tells us its frame rate. */
  periodMs?: number;
  /** Window length (s). */
  window?: number;
  /** A window averaging over this × the period is a bad one. */
  over?: number;
  /** Bad windows in a row before stepping down. */
  badToDrop?: number;
  /** Seconds after a change during which windows are not judged. */
  settle?: number;
  /** Seconds without a bad window before trying a step up (doubles after a failed try). */
  upAfter?: number;
  /** The longest wait before trying a step up (s). */
  upMax?: number;
  /** A drop this soon (s) after a step up counts as that step up failing. */
  failWithin?: number;
  maxLevel?: number;
}

export class FrameGovernor {
  level = 0;
  readonly maxLevel: number;
  private period: number;
  private readonly known: boolean;
  private readonly o: Required<Omit<GovernorOpts, 'periodMs' | 'maxLevel'>>;
  private sum = 0;
  private n = 0;
  private elapsed = 0;
  private bad = 0;
  private good = 0;
  private settleLeft = 0;
  private upWait: number;
  /** Seconds since the last step up (Infinity: none yet). */
  private sinceUp = Infinity;

  constructor(opts: GovernorOpts = {}) {
    this.o = {
      window: opts.window ?? 0.5,
      over: opts.over ?? 1.2,
      badToDrop: opts.badToDrop ?? 2,
      settle: opts.settle ?? 1.5,
      upAfter: opts.upAfter ?? 15,
      upMax: opts.upMax ?? 120,
      failWithin: opts.failWithin ?? 10,
    };
    this.known = !!opts.periodMs;
    this.period = opts.periodMs ?? ASSUMED_MS;
    this.upWait = this.o.upAfter;
    this.maxLevel = opts.maxLevel ?? GOV_STEPS.length - 1;
  }

  get step(): GovStep {
    return GOV_STEPS[Math.min(this.level, GOV_STEPS.length - 1)];
  }

  /** The display period it's judging against (ms). */
  get periodMs() {
    return this.period;
  }

  /** The current wait before a step up (s). */
  get upWaitS() {
    return this.upWait;
  }

  /** Starts over at full quality (a new VR session). */
  reset(periodMs?: number) {
    this.level = 0;
    this.sum = this.n = this.elapsed = this.bad = this.good = 0;
    this.settleLeft = 0;
    this.upWait = this.o.upAfter;
    this.sinceUp = Infinity;
    if (periodMs) this.period = periodMs;
    else if (!this.known) this.period = ASSUMED_MS;
  }

  /**
   * One frame took `ms` (time since the previous frame). Returns the new level
   * when it changes, otherwise null.
   */
  sample(ms: number): number | null {
    if (!(ms > 0) || ms > 250) return null;
    const s = ms / 1000;
    this.sum += ms;
    this.n++;
    this.elapsed += s;
    this.sinceUp += s;
    if (this.settleLeft > 0) {
      this.settleLeft -= s;
      if (this.settleLeft <= 0) this.sum = this.n = this.elapsed = 0;
      return null;
    }
    if (this.elapsed < this.o.window) return null;
    const avg = this.sum / this.n;
    this.sum = this.n = this.elapsed = 0;
    if (!this.known) this.period = Math.min(this.period, Math.max(avg, 1000 / 144));
    const bad = avg > this.period * this.o.over;
    if (bad) {
      this.good = 0;
      if (++this.bad >= this.o.badToDrop) {
        this.bad = 0;
        if (this.level < this.maxLevel) {
          // Straight back down after trying a step up: wait twice as long before the next try.
          if (this.sinceUp < this.o.failWithin) this.upWait = Math.min(this.o.upMax, this.upWait * 2);
          this.sinceUp = Infinity;
          this.level++;
          this.settleLeft = this.o.settle;
          return this.level;
        }
      }
      return null;
    }
    this.bad = 0;
    this.good += this.o.window;
    if (this.level > 0 && this.good >= this.upWait) {
      this.good = 0;
      this.level--;
      this.sinceUp = 0;
      this.settleLeft = this.o.settle;
      return this.level;
    }
    return null;
  }
}
