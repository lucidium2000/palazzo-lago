/**
 * Walking in place (head-bob locomotion), for hand tracking without a
 * controller (XREAL Aura, Quest with hands): step on the spot and you walk
 * where you're heading; step faster (or bounce harder) and you run. Pure
 * logic, no three.js, so it can be unit-tested with synthetic head traces.
 *
 * Detection, from the headset's height in the reference space (the camera's
 * local y, never the rig's), sampled every XR frame with its timestamp:
 *
 *  1. Band-pass: what pitching your head does to your eyes' height (a 9 cm
 *     lever) is taken off first; a light low-pass (25 ms) takes the tracking jitter off; a slow
 *     baseline (EMA, 0.8 s) is subtracted, leaving the bob without the posture
 *     (standing, crouching, sitting all move the baseline, not the bob).
 *  2. Extrema with hysteresis (4 mm reversal): peaks and troughs alternate.
 *     Each half-cycle (peak to trough or back) is checked: 0.9-14 cm peak to
 *     peak, 0.13-0.46 s long (a 1.1-3.8 Hz step rate), and translation, not a
 *     nod: the head's pitch change in that half-cycle, times a 9 cm lever (eyes
 *     to the neck's pivot), must explain less than 1/1.5 of the drop.
 *  3. Starting takes a run of consistent half-cycles (2, about one full bob;
 *     5 at a table, see `strict`): each like the one before (time within 1.5x,
 *     size within 2.2x) and centred on the baseline (a dip and its recovery,
 *     a nod, sitting down are lopsided, a bob is symmetric).
 *  4. Stopping: no valid half-cycle for 1.15x the usual half-period (+50 ms,
 *     0.22-0.5 s), a bob too big (crouching, sitting down), real walking in the
 *     room (the head itself travelling over 0.22 m/s), or a tracking gap. The
 *     drive eases out over 0.12 s (in over 0.3 s): never a jolt.
 *
 * Speed: cadence (steps per second = bobs per second) sets the level: 1.2 Hz
 * a stroll, 1.8-2.1 Hz a walk, 2.5 Hz and up a run; a big bounce (over 4 cm)
 * at a brisk pace pushes toward a run. `headWalkSpeed` maps the level to m/s.
 *
 * Direction (`Course`): where your head points, with a dead band: a glance of
 * less than 25 degrees, or a longer one for less than 0.6 s, keeps your
 * course; look somewhere longer and the course turns smoothly to it. (Hands
 * as a body direction was considered, but tracked hands come and go out of a
 * narrow field of view and swing while you step: the head is always there.)
 */

export interface HeadSample {
  /** Seconds (any origin, rising). */
  t: number;
  /** Head position in the reference space (m): x, z on the floor, y up. */
  x: number;
  y: number;
  z: number;
  /** Head pitch (radians, up positive). */
  pitch: number;
}

export const HW = {
  /** Posture baseline (s): the slow part of your head height. */
  baseTau: 0.8,
  /** Jitter filter (s). */
  smoothTau: 0.025,
  /** Head travel over the floor: position filter, velocity average (s). */
  posTau: 0.05,
  velTau: 0.5,
  /** Reversal that confirms a peak or trough (m). */
  hyst: 0.004,
  /** A half-cycle's peak-to-peak, smallest and largest that are a step (m). */
  minP2P: 0.009,
  maxP2P: 0.14,
  /** A half-cycle's duration (s): 0.13 s is 3.8 steps/s, 0.46 s is 1.1. */
  minHalf: 0.13,
  maxHalf: 0.46,
  /** Consecutive half-cycles: duration within this ratio, size within this. */
  durRatio: 1.5,
  ampRatio: 2.2,
  /** To start, each half-cycle's middle within this fraction of its size from the baseline. */
  center: 0.32,
  /** Eyes to the neck's pivot (m): how much height a pitch change makes. */
  lever: 0.09,
  /** The bob must be this many times what the pitch change explains... */
  nodRatio: 1.5,
  /** ...and the pitch change under this (radians, ~17 degrees). */
  maxPitch: 0.3,
  /** Head travelling over the floor faster than this (m/s) is real walking: no walking in place. */
  maxHoriz: 0.22,
  /** ...and for this long after (s). */
  horizHold: 0.6,
  /** Consistent half-cycles to start; at a table (strict). */
  startHalves: 2,
  strictHalves: 5,
  /** Stop when no step came for gapK x the half-period + gapAdd, within [gapMin, gapMax] (s). */
  gapK: 1.15,
  gapAdd: 0.05,
  gapMin: 0.22,
  gapMax: 0.5,
  /** Drive easing in and out (s). */
  rampUp: 0.3,
  rampDown: 0.12,
  /** Speed level smoothing (s). */
  levelTau: 0.35,
  /** A frame gap (s) or head jump (m) this big restarts detection. */
  frameGap: 0.25,
  jump: 0.25,
};

/** Cadence (Hz) to speed level: 0 stroll, 0.5 walk, 1 run. */
const LEVELS: [number, number][] = [
  [1.2, 0],
  [1.8, 0.5],
  [2.1, 0.5],
  [2.5, 1],
];

function interp(pts: [number, number][], x: number): number {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    if (x <= x1) {
      const [x0, y0] = pts[i - 1];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return pts[pts.length - 1][1];
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const smooth = (t: number) => t * t * (3 - 2 * t);

/** Speed level (0 stroll .. 0.5 walk .. 1 run) for a cadence (Hz) and peak-to-peak bob (m). */
export function bobLevel(cadence: number, p2p: number): number {
  let l = interp(LEVELS, cadence);
  // Bouncing hard at a brisk pace: a jog.
  if (cadence >= 1.7) l += 0.5 * clamp((p2p - 0.04) / 0.025, 0, 1);
  return clamp(l, 0, 1);
}

/** Walking speed (m/s) for a level: stroll .. walk .. run. */
export function headWalkSpeed(level: number, walk: number, run: number, stroll = 0.6): number {
  return level <= 0.5 ? stroll + (walk - stroll) * (level / 0.5) : walk + (run - walk) * ((level - 0.5) / 0.5);
}

interface Half {
  dur: number;
  p2p: number;
  /** |middle| / p2p: 0 centred on the baseline. */
  off: number;
}

type Why = '' | 'small' | 'big' | 'fast' | 'slow' | 'nod' | 'moving' | 'uneven';

export class HeadWalk {
  /** Walking in place right now (before easing). */
  walking = false;
  /** Drive 0..1, eased: multiply your speed by it. */
  drive = 0;
  /** Speed level, smoothed (0 stroll, 0.5 walk, 1 run). */
  level = 0;
  /** Latest estimates: steps per second, bob peak to peak (m). */
  cadence = 0;
  amp = 0;
  /** Why the last half-cycle didn't count (for the check readout). */
  why: Why | 'gap' | 'timeout' = '';
  /** Consistent half-cycles in a row. */
  run = 0;

  private k = 0;
  private lastT = NaN;
  private px = 0;
  private pz = 0;
  private py = 0;
  private base = 0;
  private ys = 0;
  private sx = 0;
  private sz = 0;
  private vx = 0;
  private vz = 0;
  private horizUntil = -1;
  /** Extremum tracker: 1 rising (after a trough), -1 falling, 0 not yet known. */
  private dir = 0;
  private hi = 0;
  private hiT = 0;
  private lo = 0;
  private loT = 0;
  private prev: { v: number; t: number } | null = null;
  private pHi = -Infinity;
  private pLo = Infinity;
  private halves: Half[] = [];
  private lastValid = -Infinity;
  private levelTarget = 0;

  /** Horizontal speed of the head itself (m/s, averaged): real walking in the room. */
  get horizSpeed() {
    return Math.hypot(this.vx, this.vz);
  }

  /** Forget everything (input changed, seated, a tracking gap). */
  reset() {
    this.lastT = NaN;
    this.walking = false;
    this.drive = 0;
    this.k = 0;
    this.run = 0;
    this.halves = [];
    this.prev = null;
    this.dir = 0;
    this.horizUntil = -1;
    this.vx = this.vz = 0;
  }

  private restart(s: HeadSample) {
    this.py = s.y;
    this.base = this.ys = s.y - HW.lever * Math.sin(s.pitch);
    this.sx = this.px = s.x;
    this.sz = this.pz = s.z;
    this.vx = this.vz = 0;
    this.dir = 0;
    this.hi = this.lo = 0;
    this.hiT = this.loT = s.t;
    this.prev = null;
    this.pHi = this.pLo = s.pitch;
    this.halves = [];
    this.run = 0;
    this.walking = false;
  }

  /**
   * One head sample (every XR frame). `strict`: you're playing at a table
   * (or anywhere a bounce shouldn't walk you off): more steps to start.
   */
  update(s: HeadSample, strict = false): number {
    if (!Number.isFinite(this.lastT)) {
      this.restart(s);
      this.lastT = s.t;
      return this.drive;
    }
    const dt = s.t - this.lastT;
    if (!(dt > 0)) return this.drive;
    this.lastT = s.t;
    if (dt > HW.frameGap || Math.hypot(s.x - this.px, s.y - this.py, s.z - this.pz) > HW.jump) {
      // Tracking lost or the space recentred: start over (the drive eases out).
      this.restart(s);
      this.why = 'gap';
      this.ease(dt);
      return this.drive;
    }
    this.px = s.x;
    this.py = s.y;
    this.pz = s.z;
    // Band-pass the height, less what pitching your head does to your eyes' height (a nod).
    this.ys += (s.y - HW.lever * Math.sin(s.pitch) - this.ys) * Math.min(1, dt / HW.smoothTau);
    this.base += (this.ys - this.base) * Math.min(1, dt / HW.baseTau);
    const h = this.ys - this.base;
    // The head's own travel over the floor (real walking moves the rig already).
    const ox = this.sx,
      oz = this.sz;
    this.sx += (s.x - this.sx) * Math.min(1, dt / HW.posTau);
    this.sz += (s.z - this.sz) * Math.min(1, dt / HW.posTau);
    const a = Math.min(1, dt / HW.velTau);
    this.vx += ((this.sx - ox) / dt - this.vx) * a;
    this.vz += ((this.sz - oz) / dt - this.vz) * a;
    if (this.horizSpeed > HW.maxHoriz) {
      this.horizUntil = s.t + HW.horizHold;
      if (this.walking || this.run) {
        this.walking = false;
        this.run = 0;
        this.halves = [];
        this.why = 'moving';
      }
    }
    this.pHi = Math.max(this.pHi, s.pitch);
    this.pLo = Math.min(this.pLo, s.pitch);
    this.track(h, s.t, strict);
    // No step for a while: the bob has stopped.
    if (this.walking && s.t - this.lastValid > this.gap()) {
      this.walking = false;
      this.run = 0;
      this.why = 'timeout';
    }
    this.ease(dt);
    return this.drive;
  }

  private ease(dt: number) {
    this.k = clamp(this.k + (this.walking ? dt / HW.rampUp : -dt / HW.rampDown), 0, 1);
    this.drive = smooth(this.k);
    this.level += (this.levelTarget - this.level) * Math.min(1, dt / HW.levelTau);
  }

  private gap() {
    const half = this.avg((x) => x.dur);
    return clamp(HW.gapK * half + HW.gapAdd, HW.gapMin, HW.gapMax);
  }

  private avg(f: (x: Half) => number, n = 4) {
    const hs = this.halves.slice(-n);
    if (!hs.length) return 0.3;
    return hs.reduce((s, x) => s + f(x), 0) / hs.length;
  }

  /** Peaks and troughs of the band-passed height, with hysteresis. */
  private track(h: number, t: number, strict: boolean) {
    if (this.dir >= 0 && h > this.hi) {
      this.hi = h;
      this.hiT = t;
    }
    if (this.dir <= 0 && h < this.lo) {
      this.lo = h;
      this.loT = t;
    }
    if (this.dir >= 0 && this.hi - h > HW.hyst) {
      this.extremum(this.hi, this.hiT, t, strict);
      this.dir = -1;
      this.lo = h;
      this.loT = t;
    } else if (this.dir <= 0 && h - this.lo > HW.hyst) {
      this.extremum(this.lo, this.loT, t, strict);
      this.dir = 1;
      this.hi = h;
      this.hiT = t;
    }
  }

  private extremum(v: number, at: number, now: number, strict: boolean) {
    const prev = this.prev;
    this.prev = { v, t: at };
    const pr = this.pHi - this.pLo;
    this.pHi = -Infinity;
    this.pLo = Infinity;
    if (!prev) return;
    const dur = at - prev.t;
    const p2p = Math.abs(v - prev.v);
    const half: Half = { dur, p2p, off: Math.abs(v + prev.v) / 2 / Math.max(p2p, 1e-6) };
    let why: Why = '';
    if (p2p > HW.maxP2P) why = 'big';
    else if (p2p < HW.minP2P) why = 'small';
    else if (dur < HW.minHalf) why = 'fast';
    else if (dur > HW.maxHalf) why = 'slow';
    else if (pr > HW.maxPitch || p2p < HW.nodRatio * HW.lever * pr) why = 'nod';
    else if (now < this.horizUntil) why = 'moving';
    if (why) {
      this.why = why;
      // Too big: crouching, sitting down, a jump of the head. Stop at once.
      if (why === 'big' || why === 'moving') this.walking = false;
      this.run = 0;
      this.halves = [];
      return;
    }
    const last = this.run ? this.halves[this.halves.length - 1] : null;
    if (last && (Math.max(dur, last.dur) / Math.min(dur, last.dur) > HW.durRatio || Math.max(p2p, last.p2p) / Math.min(p2p, last.p2p) > HW.ampRatio)) {
      // Out of step with the last one: this one starts a new run.
      this.why = 'uneven';
      this.run = 0;
      this.halves = [];
    }
    this.halves.push(half);
    if (this.halves.length > 8) this.halves.shift();
    this.run++;
    if (!this.walking) {
      const need = strict ? HW.strictHalves : HW.startHalves;
      if (this.run < need) return;
      if (this.halves.slice(-need).some((x) => x.off > HW.center)) return;
      this.walking = true;
    }
    this.why = '';
    this.lastValid = now;
    this.cadence = 1 / (2 * this.avg((x) => x.dur));
    this.amp = this.avg((x) => x.p2p);
    this.levelTarget = bobLevel(this.cadence, this.amp);
    // Starting: the level starts where the bob says, not from a stroll.
    if (this.drive === 0) this.level = this.levelTarget;
  }

  /** One line for the check readout. */
  describe(): string {
    const state = this.walking ? (this.level > 0.75 ? 'running' : 'walking') : this.why ? `still (${this.why})` : 'still';
    return `Walk in place: ${state} · ${this.cadence.toFixed(1)} steps/s · bob ${(this.amp * 100).toFixed(1)} cm · run ${this.run} · head ${this.horizSpeed.toFixed(2)} m/s`;
  }
}

/** Shortest signed angle a - b (radians). */
export function angleDiff(a: number, b: number): number {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export const COURSE = {
  /** Looking less than this far off your course keeps it (radians, 25 degrees)... */
  band: (25 * Math.PI) / 180,
  /** ...and further, for less than this long (s). */
  dwell: 0.6,
  /** Then the course turns to your gaze (s), until within `settle`. */
  follow: 0.3,
  settle: (1.5 * Math.PI) / 180,
  /** Inside the band, the course drifts toward where you look (s): a lasting small offset is adopted. */
  drift: 4,
};

/**
 * Where walking in place takes you: your head's heading, held through brief
 * glances (see the module comment). Yaw convention: 0 looks toward -Z.
 */
export class Course {
  yaw = NaN;
  private away = 0;
  private following = false;

  /** `moving`: walking in place now (otherwise the course simply follows your head). */
  update(dt: number, head: number, moving: boolean): number {
    if (!moving || !Number.isFinite(this.yaw)) {
      this.yaw = head;
      this.away = 0;
      this.following = false;
      return this.yaw;
    }
    const d = angleDiff(head, this.yaw);
    if (this.following) {
      this.yaw += d * Math.min(1, dt / COURSE.follow);
      if (Math.abs(d) < COURSE.settle) this.following = false;
    } else if (Math.abs(d) > COURSE.band) {
      this.away += dt;
      if (this.away >= COURSE.dwell) this.following = true;
    } else {
      this.away = 0;
      this.yaw += d * Math.min(1, dt / COURSE.drift);
    }
    this.yaw = angleDiff(this.yaw, 0);
    return this.yaw;
  }

  /** The rig turned (snap or smooth turn): your course turns with you. */
  turn(angle: number) {
    if (Number.isFinite(this.yaw)) this.yaw = angleDiff(this.yaw + angle, 0);
  }

  reset() {
    this.yaw = NaN;
    this.away = 0;
    this.following = false;
  }
}
