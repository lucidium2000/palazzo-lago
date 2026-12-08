/**
 * Your height in VR, settled once and then left alone.
 *
 * The headset reports your head over its idea of the floor. With a
 * 'local-floor' reference space that's your real eye height (on Quest it is,
 * from the guardian's floor); but some runtimes only estimate the floor (or
 * have none and emulate one at a guess), and without 'local-floor' at all the
 * origin is wherever your head was when the session began: eye height 0, the
 * camera on the carpet. And the origin moves again when you recenter.
 *
 * So for the first few seconds of a session (and again after a recenter) we
 * watch your head while you stand, take a robust standing height (a high
 * percentile, so a glance down or a quick dip doesn't count), and if it isn't
 * the rig is lifted or lowered once so your standing eyes are STAND_EYE over
 * the floor: everyone's eyes are level with most of the people in the casino,
 * whatever the headset thinks the floor is and however tall you are.
 * Crouching (your head going down from there) still lowers you as it does.
 *
 * Comfort: the correction is one offset on the rig, set once (after you've
 * stood still for SAMPLE_S) and eased in slowly (never more than EASE m/s);
 * after that it never changes this session: head bob, leaning in and real
 * crouching all move your view exactly as your head moves.
 */

export type FloorSpace = 'local-floor' | 'local';

/** The standing eye height (m) every player is set to: level with most of the casino's people (1.7–1.8 m tall). */
export const STAND_EYE = 1.65;
/** Standing eye heights (m) we believe as measured on a real floor. */
export const SANE_EYE = { lo: 1.3, hi: 2.05 };
/**
 * How long (s) you hold still standing before it settles: once, at the start of the session. Your head must stay
 * within STILL m (up/down) the whole time; any bigger move (a lean, a crouch, looking down) starts the wait again.
 */
export const SAMPLE_S = 5;
export const STILL = 0.05;
/** The fastest (m/s) the settled offset moves the rig. */
export const EASE = 0.35;
/** (Kept for reference: no re-check any more. Settled once, it's never adjusted again this session.) */
export const RECHECK = { tooTall: STAND_EYE + 0.25, secs: 6 };

export class HeightCalibrator {
  /** What's added to the rig's height now (m). */
  offset = 0;
  /** Where the offset is heading. */
  target = 0;
  space: FloorSpace | null = null;
  /** Settled: the sampling is done (until a recenter or an implausible stretch). */
  settled = false;
  /** The standing eye height we measured (m over the reference space's floor), for the curious. */
  measured = NaN;
  private samples: number[] = [];
  private watched = 0;
  private warm = 0;
  private placed = false;

  /** A session started on `space` (what the session really gave us). */
  begin(space: FloorSpace) {
    this.space = space;
    this.offset = this.target = 0;
    this.placed = false;
    this.measured = NaN;
    this.again();
  }

  /**
   * The reference space was reset (recentered). With a real floor nothing changes (your height is already
   * set). Without one the origin jumped to wherever your head is now: placed again at once and settled again.
   */
  recalibrate() {
    if (!this.space || this.space !== 'local') return;
    this.placed = false;
    this.again();
  }

  /** Out of VR. */
  end() {
    this.space = null;
    this.offset = this.target = 0;
    this.settled = false;
    this.samples.length = 0;
  }

  private again() {
    this.settled = false;
    this.samples.length = 0;
    this.watched = 0;
    this.warm = 0;
  }

  /**
   * One frame. `head`: the head's height over the reference space's floor (the
   * camera's local y), `standing`: on your feet with nothing else setting your
   * height (no stool, bench, bed, water or crouch button), `tracked`: the pose
   * is real this frame. Returns the offset to add to the rig.
   */
  update(dt: number, head: number, standing: boolean, tracked = true): number {
    if (!this.space) return 0;
    if (tracked && Number.isFinite(head)) {
      // No floor at all: the very first tracked frame puts your eyes at a standing height at once
      // (it's the start of the session or a recenter: nothing to ease from).
      if (this.space === 'local' && !this.placed) {
        this.placed = true;
        this.offset = this.target = STAND_EYE - head;
      }
      if (!this.settled) {
        // (A moment for the pose to settle: the first frames can still be the session's start-up pose.)
        this.warm += dt;
        if (this.warm > 0.3 && standing) {
          // Held still? Any move past STILL from where this stretch began starts the wait again.
          if (this.samples.length && Math.abs(head - this.samples[0]) > STILL) {
            this.samples.length = 0;
            this.watched = 0;
          }
          this.samples.push(head);
          this.watched += dt;
          if (this.watched >= SAMPLE_S && this.samples.length >= 8) this.settle();
        } else if (!standing) {
          this.samples.length = 0;
          this.watched = 0;
        }
      }
    }
    const d = this.target - this.offset;
    const step = EASE * dt;
    this.offset = Math.abs(d) <= step ? this.target : this.offset + Math.sign(d) * step;
    return this.offset;
  }

  private settle() {
    const s = this.samples.slice().sort((a, b) => a - b);
    // The middle of a still stretch.
    const h = s[Math.floor(s.length / 2)];
    this.measured = h;
    // Always level with everyone: your standing eyes at STAND_EYE (tiny differences left alone, no needless nudge).
    const t = STAND_EYE - h;
    this.target = Math.abs(t) < 0.02 ? 0 : t;
    this.settled = true;
    this.samples.length = 0;
  }
}

/**
 * A steady standing eye height (m over your feet) from a head that bobs, leans
 * and crouches: it rises with you at once (you stood up straight) and only
 * creeps down (FALL m/s, a minute for half a metre) while your head stays low, so a glance down, a
 * dance's bob or a crouch doesn't shrink you; you sitting down for real for a
 * long while eventually does. Your own body's size comes from this
 * (selfbody.ts), the knees taking the difference.
 */
export class StandingHeight {
  /** The steady height (NaN until the first sample). */
  eye = NaN;
  /** Locked: settled once (held still SAMPLE_S within STILL), then it never changes (no size changes after). */
  locked = false;
  private still = 0;
  private from = NaN;
  static readonly FALL = 0.008;
  static readonly RISE = 4;

  update(dt: number, eye: number): number {
    if (!Number.isFinite(eye)) return this.eye;
    if (this.locked) return this.eye;
    if (!Number.isFinite(this.from) || Math.abs(eye - this.from) > STILL) {
      this.from = eye;
      this.still = 0;
    } else if ((this.still += dt) >= SAMPLE_S) {
      this.eye = this.from;
      this.locked = true;
      return this.eye;
    }
    if (!Number.isFinite(this.eye)) this.eye = eye;
    else if (eye > this.eye) this.eye += (eye - this.eye) * Math.min(1, dt * StandingHeight.RISE);
    else this.eye = Math.max(eye, this.eye - StandingHeight.FALL * dt);
    return this.eye;
  }

  reset() {
    this.eye = NaN;
    this.locked = false;
    this.still = 0;
    this.from = NaN;
  }
}
